import { afterEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CommandResult, CommandRunnerOptions } from '../src/command-runner';
import { AapDemoService, type CommandExecutor } from '../src/aap-demo-service';

const temporaryRoots: string[] = [];

function createExecutable(name: string): { directory: string; executable: string } {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-service-'));
  const executable = path.join(directory, name);
  writeFileSync(executable, '#!/bin/sh\n');
  chmodSync(executable, 0o755);
  temporaryRoots.push(directory);
  return { directory, executable };
}

class RecordingExecutor implements CommandExecutor {
  public readonly calls: Array<{
    command: string;
    args: readonly string[];
    options?: CommandRunnerOptions;
  }> = [];

  async run(
    command: string,
    args: readonly string[],
    options?: CommandRunnerOptions,
  ): Promise<CommandResult> {
    this.calls.push({ command, args, ...(options ? { options } : {}) });
    return { exitCode: 0, stdout: '', stderr: '' };
  }
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('AapDemoService', () => {
  it('refuses to update in the Flatpak sandbox when the host bridge is missing', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, 'aap-demo', {
      pathValue: '', environment: { FLATPAK_ID: 'PodmanDesktop' },
    });
    // Stub lookup so this also exercises the missing bridge on real Flatpak systems.
    const paths = await import('../src/executable-path');
    const lookup = vi.spyOn(paths, 'resolveExecutablePath').mockReturnValue(undefined);
    try {
      await expect(service.run('update')).rejects.toThrow(/flatpak-spawn/);
      expect(executor.calls).toEqual([]);
    } finally {
      lookup.mockRestore();
    }
  });

  it('recognizes the public recovery command from the configured CLI help on the host', async () => {
    const { directory, executable } = createExecutable('flatpak-spawn');
    const run = vi.fn().mockResolvedValueOnce({
      exitCode: 0, stdout: 'Commands:\n  trust-ca     Repair ingress CA', stderr: '',
    }).mockResolvedValueOnce({
      exitCode: 0, stdout: 'Commands:\n  status       Show trust-ca information', stderr: '',
    }).mockRejectedValueOnce(new Error('CLI unavailable'));
    const service = new AapDemoService({ run }, '/custom/aap-demo', {
      pathValue: directory, environment: { FLATPAK_ID: 'PodmanDesktop' },
    });
    await expect(service.supportsTrustCa()).resolves.toBe(true);
    expect(run).toHaveBeenCalledWith(executable, expect.arrayContaining([
      '--env=PATH=' + directory, '--host', '/custom/aap-demo', '--help',
    ]), expect.anything());
    await expect(service.supportsTrustCa()).resolves.toBe(false);
    await expect(service.supportsTrustCa()).resolves.toBe(false);
  });

  it('detects the Python CLI auto-attach option from deploy help', async () => {
    const run = vi.fn().mockResolvedValue({
      exitCode: 0,
      stdout: 'options:\n  --auto-attach-subscription  Use the saved OS keyring login',
      stderr: '',
    });
    const service = new AapDemoService({ run }, '/custom/bin/aap-demo');

    await expect(service.supportsAutoAttachSubscription()).resolves.toBe(true);
    expect(run).toHaveBeenCalledWith(
      '/custom/bin/aap-demo',
      ['deploy', '--help'],
      expect.objectContaining({ env: expect.objectContaining({ QUIET: undefined }) }),
    );
  });

  it('does not assume the auto-attach option exists in older CLI versions', async () => {
    const run = vi.fn().mockResolvedValue({
      exitCode: 0, stdout: 'usage: aap-demo deploy [--pull-secret PATH]', stderr: '',
    });
    await expect(new AapDemoService({ run }).supportsAutoAttachSubscription()).resolves.toBe(false);
  });

  it('runs deployment with the CLI keyring auto-attach option', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, '/custom/bin/aap-demo');

    await service.runDeployWithAutoAttachSubscription({ onStdout: vi.fn() });

    expect(executor.calls[0]).toMatchObject({
      command: '/custom/bin/aap-demo',
      args: ['deploy', '--auto-attach-subscription'],
      options: { env: { QUIET: undefined } },
    });
    expect(executor.calls[0]?.options?.onStdout).toBeTypeOf('function');
  });

  it.runIf(process.platform === 'win32')('preserves configured CA trust during Windows deployment', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, '/custom/bin/aap-demo');
    const environment = { AAP_DEMO_TRUST_CA: 'true' };

    await service.run('deploy', undefined, { env: environment });
    await service.runDeployWithAutoAttachSubscription({ env: environment });

    expect(executor.calls.map(call => call.options?.env?.AAP_DEMO_TRUST_CA)).toEqual(['true', 'true']);
  });

  it('stores the developer login in aap-demo config secrets through stdin', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, '/custom/bin/aap-demo');

    await service.saveRedHatSubscriptionLogin('user@example.com', 'redhat-password');

    expect(executor.calls[0]).toMatchObject({
      command: '/custom/bin/aap-demo',
      args: ['config', 'secrets', 'set', 'redhat-subscription-login'],
      options: { input: JSON.stringify({
        subscriptions_username: 'user@example.com',
        subscriptions_password: 'redhat-password',
      }) },
    });
    expect(executor.calls[0]?.args.join(' ')).not.toContain('redhat-password');
  });

  it('checks the config secret index for a saved Red Hat login without reading its value', async () => {
    const run = vi.fn().mockResolvedValue({
      exitCode: 0,
      stdout: JSON.stringify([{ name: 'redhat-subscription-login', backend: 'WindowsVaultKeyring' }]),
      stderr: '',
    });
    const service = new AapDemoService({ run }, '/custom/bin/aap-demo');

    await expect(service.hasSavedRedHatSubscriptionLogin()).resolves.toBe(true);
    expect(run).toHaveBeenCalledWith(
      '/custom/bin/aap-demo',
      ['--output', 'json', 'config', 'secrets', 'list'],
      expect.objectContaining({ env: expect.objectContaining({ QUIET: undefined }) }),
    );
  });

  it('reports no saved Red Hat login when config secrets contains another credential', async () => {
    const run = vi.fn().mockResolvedValue({
      exitCode: 0,
      stdout: JSON.stringify([{ name: 'galaxy-token', backend: 'WindowsVaultKeyring' }]),
      stderr: '',
    });

    await expect(new AapDemoService({ run }).hasSavedRedHatSubscriptionLogin()).resolves.toBe(false);
  });

  it.each([
    ['bare prose', 'trust-ca is unavailable in this release.', false],
    ['indented prose', 'Commands:\n  status     Show status\n  trust-ca is unavailable in this release.', false],
    ['notes', 'Notes:\n  trust-ca        is unavailable', false],
    ['option choices', 'usage: aap-demo [--topic {status,trust-ca}]\noptions:\n  --topic {status,trust-ca}', false],
    ['legacy Bash list', 'Cluster\n  repair            Repair the cluster\n  trust-ca          Repair ingress certificate trust only', true],
    ['argparse usage', 'usage: aap-demo [-h] {status,trust-ca} ...', true],
    ['argparse positional choices', 'positional arguments:\n  {status,trust-ca}\n', true],
    ['other command', 'usage: aap-demo {status,trust-ca-test} ...', false],
  ])('detects trust-ca from %s', async (_label, help, expected) => {
    const run = vi.fn().mockResolvedValue({ exitCode: 0, stdout: help, stderr: '' });
    await expect(new AapDemoService({ run }).supportsTrustCa()).resolves.toBe(expected);
  });
  it.each([
    ['create', ['create']],
    ['start', ['start']],
    ['deploy', ['deploy']],
    ['stop', ['stop']],
    ['destroy', ['destroy']],
    ['status', ['status']],
    ['diagnose', ['diagnose']],
    ['update', ['update']],
    ['trust-ca', ['trust-ca']],
  ] as const)('runs the %s action through the configured CLI', async (action, args) => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, '/custom/bin/aap-demo');

    await service.run(action);

    expect(executor.calls[0]).toMatchObject({
      command: '/custom/bin/aap-demo',
      args,
      options: { env: { PYTHONUTF8: '1' } },
    });
    expect(executor.calls[0]?.options?.env?.QUIET).toBeUndefined();
  });

  it('passes the desired idle state to the CLI', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor);

    await service.run('idle', false);

    expect(executor.calls[0]).toMatchObject({
      command: 'aap-demo',
      args: ['idle', 'false'],
    });
    expect(executor.calls[0]?.options?.env?.QUIET).toBeUndefined();
  });

  it('allows repair to use interactive CA trust setup', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor);

    await service.run('repair');

    expect(executor.calls[0]).toMatchObject({
      command: 'aap-demo',
      args: ['repair'],
    });
    expect(executor.calls[0].options?.env?.AAP_DEMO_TRUST_CA).not.toBe('false');
  });

  it('falls back to aap-demo when the configured CLI path is empty', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, '');

    await service.run('status');

    expect(executor.calls[0]).toMatchObject({
      command: 'aap-demo',
      args: ['status'],
    });
    expect(executor.calls[0]?.options?.env?.QUIET).toBeUndefined();
  });

  it('resolves the CLI path for each command so a newly installed shim is used', async () => {
    const executor = new RecordingExecutor();
    let cliPath = '/old/profile/bin/aap-demo.cmd';
    const service = new AapDemoService(executor, () => cliPath);

    await service.run('status');
    cliPath = '/current/profile/bin/aap-demo.cmd';
    await service.run('status');

    expect(executor.calls.map(call => call.command)).toEqual([
      '/old/profile/bin/aap-demo.cmd',
      '/current/profile/bin/aap-demo.cmd',
    ]);
  });

  it('does not set QUIET for status, lifecycle, or add-on commands', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor);

    await service.run('status');
    await service.run('deploy');
    await service.runAddon('enable', 'keycloak');

    for (const call of executor.calls) {
      expect(call.options?.env?.QUIET).toBeUndefined();
    }
  });

  it('removes inherited quiet environment keys before launching the CLI', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor);

    await service.run('deploy', undefined, {
      env: { QUIET: 'true', quiet: 'true' },
    });

    expect(executor.calls[0]?.options?.env?.QUIET).toBeUndefined();
    expect(executor.calls[0]?.options?.env?.quiet).toBeUndefined();
  });

  it('skips interactive CA trust setup for standard actions but not Repair or Fix SSL', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor);

    await service.run('deploy');
    await service.run('repair');
    await service.run('trust-ca');

    expect(executor.calls[0]?.options?.env?.AAP_DEMO_TRUST_CA)
      .toBe(process.platform === 'win32' ? undefined : 'false');
    expect(executor.calls[1]?.options?.env?.AAP_DEMO_TRUST_CA).toBeUndefined();
    expect(executor.calls[2]?.options?.env?.AAP_DEMO_TRUST_CA).toBeUndefined();
  });

  it('forces Python UTF-8 output for Windows provisioning helpers', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor);

    await service.runAddon('enable', 'ao');

    expect(executor.calls[0]?.options?.env).toMatchObject({
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
    });
  });

  it('runs add-on enable and disable actions with the selected add-on', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor);

    await service.runAddon('enable', 'mcp-server');
    await service.runAddon('disable', 'mcp-server');

    expect(executor.calls[0]).toMatchObject({
      command: 'aap-demo',
      args: ['enable', 'mcp-server'],
    });
    expect(executor.calls[0]?.options?.env?.QUIET).toBeUndefined();
    expect(executor.calls[1]).toMatchObject({
      command: 'aap-demo',
      args: ['disable', 'mcp-server'],
    });
    expect(executor.calls[1]?.options?.env?.QUIET).toBeUndefined();
  });

  it('lists available add-ons using the CLI structured enable list', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor);

    await service.listAvailableAddons();

    expect(executor.calls[0]).toMatchObject({
      command: 'aap-demo',
      args: ['enable', '--output', 'json'],
    });
    expect(executor.calls[0]?.options?.env?.QUIET).toBeUndefined();
  });

  it('lists enabled add-ons from Python CLI configuration as JSON', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor);

    await service.listEnabledAddons();

    expect(executor.calls[0]).toMatchObject({
      command: 'aap-demo',
      args: ['--output', 'json', 'config', 'get', 'addons.enabled'],
    });
  });

  it('passes configured pull secret, CPU, and memory settings to the CLI', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, 'aap-demo', {
      pullSecretPath: '/tmp/pull-secret.txt',
      cpus: 8,
      memory: 24576,
    });

    await service.run('create', undefined, {
      env: { PULL_SECRET_PATH: '/tmp/old-location' },
    });

    expect(executor.calls[0]?.options?.env).toMatchObject({
      AAP_DEMO_PULL_SECRET: '/tmp/pull-secret.txt',
      CRC_CPUS: '8',
      CRC_MEMORY: '24576',
      AAP_DEMO_TRUST_CA: 'false',
    });
    expect(executor.calls[0]?.options?.env?.PULL_SECRET_PATH).toBeUndefined();
  });

  it('passes the discovered pull secret when no path is configured, and prefers the setting', async () => {
    const executor = new RecordingExecutor();
    const discovered = new AapDemoService(executor, 'aap-demo', {
      resolvedPullSecretPath: '/home/test/.aap-demo/pull-secret.txt',
    });
    await discovered.run('deploy');
    expect(executor.calls[0]?.options?.env?.AAP_DEMO_PULL_SECRET).toBe('/home/test/.aap-demo/pull-secret.txt');

    const configured = new AapDemoService(executor, 'aap-demo', {
      pullSecretPath: '/custom/secret.txt',
      resolvedPullSecretPath: '/home/test/.aap-demo/pull-secret.txt',
    });
    await configured.run('deploy');
    expect(executor.calls[1]?.options?.env?.AAP_DEMO_PULL_SECRET).toBe('/custom/secret.txt');
  });

  it('passes the external model API key in the native CLI environment', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor);

    await service.runAddon('enable', 'ao', { env: { AO_LLM_API_KEY: 'example-key' } });
    expect(executor.calls[0]?.options?.env?.AO_LLM_API_KEY).toBe('example-key');
    expect(executor.calls[0]?.args).toEqual(['enable', 'ao']);
  });

  it('skips the local image cache when requested by the host integration', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, 'aap-demo', { skipCache: true });

    await service.run('deploy');

    expect(executor.calls[0]?.options?.env?.AAP_DEMO_SKIP_CACHE).toBe('true');
  });

  it('does not apply the image-cache bypass to read-only status checks', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, 'aap-demo', { skipCache: true });

    await service.run('status');

    expect(executor.calls[0]?.options?.env?.AAP_DEMO_SKIP_CACHE).toBeUndefined();
  });

  it('passes the augmented executable search path to the CLI', async () => {
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, 'aap-demo', {
      pathValue: '/usr/bin:/bin:/usr/local/bin',
    });

    await service.run('status');

    expect(executor.calls[0]?.options?.env?.PATH).toBe('/usr/bin:/bin:/usr/local/bin');
  });

  it('forwards the configured pull secret to the Flatpak host', async () => {
    const { directory, executable } = createExecutable('flatpak-spawn');
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, '/home/test/.local/bin/aap-demo', {
      pathValue: directory,
      pullSecretPath: '/home/test/pull-secret.json',
      environment: { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' },
    });

    await service.run('deploy');

    expect(executor.calls[0]).toMatchObject({
      command: executable,
      args: [
        '--env=AAP_DEMO_TRUST_CA=false',
        '--env=PYTHONIOENCODING=utf-8',
        '--env=PYTHONUTF8=1',
        '--env=AAP_DEMO_PULL_SECRET=/home/test/pull-secret.json',
        '--env=PATH=' + directory,
        '--host',
        '/home/test/.local/bin/aap-demo',
        'deploy',
      ],
    });
    expect(executor.calls[0]?.options?.env?.QUIET).toBeUndefined();
  });

  it('resolves a bare CLI name through the host shell in Flatpak', async () => {
    const { directory, executable } = createExecutable('flatpak-spawn');
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, 'aap-demo', {
      pathValue: directory,
      environment: { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' },
    });

    await service.run('status');

    expect(executor.calls[0]).toMatchObject({
      command: executable,
      args: [
        '--env=AAP_DEMO_TRUST_CA=false',
        '--env=PYTHONIOENCODING=utf-8',
        '--env=PYTHONUTF8=1',
        '--env=PATH=' + directory,
        '--host',
        '/bin/sh',
        '-c',
        'exec "$@"',
        'aap-demo-host-command',
        'aap-demo',
        'status',
      ],
    });
  });

  it('forwards the selected AO provider through the Flatpak host bridge', async () => {
    const { directory, executable } = createExecutable('flatpak-spawn');
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, '/home/test/.local/bin/aap-demo', {
      pathValue: directory,
      environment: { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' },
    });

    await service.runAddon('enable', 'ao', {
      env: {
        AO_LLM_PROVIDER: 'external',
        AO_LLM_MODEL: 'gpt-5.6-luna',
        AO_LLM_BASE_URL: 'https://api.openai.com/v1',
        AO_LLM_API_KEY_FILE: '/home/test/.aap-demo/ao/llm-api-key',
      },
    });

    expect(executor.calls[0]).toMatchObject({
      command: executable,
      args: expect.arrayContaining([
        '--env=AO_LLM_PROVIDER=external',
        '--env=AO_LLM_MODEL=gpt-5.6-luna',
        '--env=AO_LLM_BASE_URL=https://api.openai.com/v1',
        '--env=AO_LLM_API_KEY_FILE=/home/test/.aap-demo/ao/llm-api-key',
      ]),
    });
  });

  it('passes the AO API key through standard input and invokes the configured CLI on the host', async () => {
    const { directory, executable } = createExecutable('flatpak-spawn');
    const executor = new RecordingExecutor();
    const service = new AapDemoService(executor, '/home/test/.local/bin/aap-demo', {
      pathValue: directory,
      environment: { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' },
    });

    await service.runAddon('enable', 'ao', {
      env: {
        AO_LLM_API_KEY: 'secret-api-key',
      },
    });

    expect(executor.calls[0]).toMatchObject({
      command: executable,
      args: [
        '--env=AAP_DEMO_TRUST_CA=false',
        '--env=PYTHONIOENCODING=utf-8',
        '--env=PYTHONUTF8=1',
        '--env=PATH=' + directory,
        '--host',
        '/bin/sh',
        '-c',
        'IFS= read -r AO_LLM_API_KEY && export AO_LLM_API_KEY && exec "$@"',
        'aap-demo-openai-key',
        '/home/test/.local/bin/aap-demo',
        'enable',
        'ao',
      ],
      options: {
        input: 'secret-api-key\n',
        env: expect.not.objectContaining({ AO_LLM_API_KEY: expect.anything() }),
      },
    });
    expect(executor.calls[0]?.args.join(' ')).not.toContain('secret-api-key');
  });
});
