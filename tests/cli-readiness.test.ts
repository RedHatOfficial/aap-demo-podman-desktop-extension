import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CommandExecutor } from '../src/aap-demo-service';
import type { CommandResult, CommandRunnerOptions } from '../src/command-runner';
import { canInvokeCli, inspectPythonCliReadiness, missingCliMessage, shouldAutomaticallyInstallCli } from '../src/cli-readiness';

const temporaryRoots: string[] = [];
const linuxIt = process.platform === 'linux' ? it : it.skip;

function createExecutable(name: string): { directory: string; executable: string } {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-cli-readiness-'));
  const executable = path.join(directory, name);
  writeFileSync(executable, '#!/bin/sh\n');
  chmodSync(executable, 0o755);
  temporaryRoots.push(directory);
  return { directory, executable };
}

class RecordingExecutor implements CommandExecutor {
  public readonly calls: Array<{ command: string; args: readonly string[] }> = [];

  constructor(private readonly fail = false) {}

  async run(
    command: string,
    args: readonly string[] = [],
    _options?: CommandRunnerOptions,
  ): Promise<CommandResult> {
    this.calls.push({ command, args });
    if (this.fail) throw new Error('host command not found');
    return { exitCode: 0, stdout: '', stderr: '' };
  }
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('missingCliMessage', () => {
  it('explains how to install the default CLI', () => {
    const message = missingCliMessage('aap-demo');

    expect(message).toContain('aap-demo');
    expect(message).toContain('Install aap-demo');
    expect(message).toContain('aap-demo.cliPath');
  });

  it('preserves a custom configured path for troubleshooting', () => {
    expect(missingCliMessage('/custom/aap-demo')).toContain('/custom/aap-demo');
  });
});

describe('canInvokeCli', () => {
  linuxIt('checks that the configured CLI exists on the host through Flatpak', async () => {
    const { directory, executable } = createExecutable('flatpak-spawn');
    const executor = new RecordingExecutor();

    await expect(canInvokeCli(
      'aap-demo',
      directory,
      { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' },
      'linux',
      executor,
    )).resolves.toBe(true);

    expect(executor.calls).toEqual([{
      command: executable,
      args: [
        `--env=PATH=${directory}`,
        '--host',
        'sh',
        '-c',
        'command -v "$1" >/dev/null 2>&1',
        'aap-demo-cli-check',
        'aap-demo',
      ],
    }]);
  });

  linuxIt('treats a missing host CLI as unavailable when the Flatpak bridge is present', async () => {
    const { directory } = createExecutable('flatpak-spawn');
    const executor = new RecordingExecutor(true);

    await expect(canInvokeCli(
      'aap-demo',
      directory,
      { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' },
      'linux',
      executor,
    )).resolves.toBe(false);
  });

  it('checks non-Flatpak executables locally without probing the host', async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-cli-readiness-'));
    temporaryRoots.push(directory);
    const executor = new RecordingExecutor();

    await expect(canInvokeCli(
      path.join(directory, 'missing-aap-demo'),
      directory,
      {},
      'linux',
      executor,
    )).resolves.toBe(false);
    expect(executor.calls).toEqual([]);
  });
});

describe('shouldAutomaticallyInstallCli', () => {
  it('allows the default CLI package repair in Flatpak only with host pipx', () => {
    expect(shouldAutomaticallyInstallCli({
      action: 'status',
      configuredPath: 'aap-demo',
      flatpakId: 'io.podman_desktop.PodmanDesktop',
      pipxAvailable: true,
      repairAlreadyAttempted: false,
    })).toBe(true);
  });

  it('does not auto-run the installer for custom paths or repeated attempts', () => {
    const options = {
      action: 'status' as const,
      configuredPath: 'aap-demo',
      flatpakId: 'io.podman_desktop.PodmanDesktop',
      pipxAvailable: true,
      repairAlreadyAttempted: false,
    };

    expect(shouldAutomaticallyInstallCli({ ...options, configuredPath: '/custom/aap-demo' })).toBe(false);
    expect(shouldAutomaticallyInstallCli({ ...options, repairAlreadyAttempted: true })).toBe(false);
    expect(shouldAutomaticallyInstallCli({ ...options, pipxAvailable: false })).toBe(false);
    expect(shouldAutomaticallyInstallCli({ ...options, flatpakId: undefined })).toBe(false);
    expect(shouldAutomaticallyInstallCli({ ...options, action: 'start' })).toBe(false);
  });
});

describe('inspectPythonCliReadiness', () => {
  it('accepts an invokable default command that is not pipx-managed, without offering an update', async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-cli-readiness-'));
    temporaryRoots.push(directory);
    for (const name of ['aap-demo', 'pipx']) {
      const executable = path.join(directory, name);
      writeFileSync(executable, '#!/bin/sh\n');
      chmodSync(executable, 0o755);
    }
    const executor: CommandExecutor = {
      async run(command, args = []) {
        if (path.basename(command) === 'pipx' && args[0] === 'runpip') {
          return { exitCode: 1, stdout: '', stderr: 'No pipx environment named aap-demo' };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
    };

    await expect(inspectPythonCliReadiness('aap-demo', directory, {}, 'linux', executor))
      .resolves.toMatchObject({
        aapDemo: true,
        pipx: true,
        pipxManagedAapDemo: false,
      });
  });

  it('accepts an invokable CLI when pipx is not installed at all', async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-cli-readiness-'));
    temporaryRoots.push(directory);
    const executable = path.join(directory, 'aap-demo');
    writeFileSync(executable, '#!/bin/sh\n');
    chmodSync(executable, 0o755);
    const executor: CommandExecutor = {
      async run() {
        throw new Error('pipx: command not found');
      },
    };

    await expect(inspectPythonCliReadiness('aap-demo', directory, {}, 'linux', executor))
      .resolves.toMatchObject({ aapDemo: true, pipx: false, pipxManagedAapDemo: false });
  });

  it('reports Windows Python and pipx separately from a working configured CLI', async () => {
    const { directory, executable } = createExecutable('py.exe');
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const executor: CommandExecutor = {
      async run(command, args = []) {
        calls.push({ command, args });
        if (command !== configuredPath) throw new Error('Python setup is missing');
        return { exitCode: 0, stdout: '', stderr: '' };
      },
    };
    const configuredPath = path.join(directory, 'custom-cli.exe');

    await expect(inspectPythonCliReadiness(configuredPath, directory, {}, 'win32', executor))
      .resolves.toEqual({
        aapDemo: true,
        pipx: false,
        pipxManagedAapDemo: false,
        cliCommand: configuredPath,
        windows: {
          python313: false, pipx: false, pipxManagedAapDemo: false, aapDemo: true,
        },
        installGuidance: [],
      });
    expect(calls).toEqual([
      { command: executable, args: ['-3.13', '--version'] },
      { command: configuredPath, args: ['--version'] },
    ]);
  });

  it('probes pipx on the Flatpak host without bootstrapping Python or pipx', async () => {
    const { directory, executable } = createExecutable('flatpak-spawn');
    const executor = new RecordingExecutor();

    await expect(inspectPythonCliReadiness('aap-demo', directory,
      { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' }, 'linux', executor))
      .resolves.toMatchObject({ aapDemo: true, pipx: true });
    expect(executor.calls).toEqual([
      {
        command: executable,
        args: [`--env=PATH=${directory}`, '--host', '/bin/sh', '-c', 'exec "$@"',
          'aap-demo-host-command', 'pipx', '--version'],
      },
      {
        command: executable,
        args: [`--env=PATH=${directory}`, '--host', '/bin/sh', '-c', 'exec "$@"',
          'aap-demo-host-command', 'pipx', 'runpip', 'aap-demo', 'show', 'aap-demo'],
      },
      {
        command: executable,
        args: [`--env=PATH=${directory}`, '--host', 'sh', '-c',
          'command -v "$1" >/dev/null 2>&1', 'aap-demo-cli-check', 'aap-demo'],
      },
    ]);
  });

  it('offers manual pipx setup when the macOS probe fails', async () => {
    const { directory } = createExecutable('unrelated-tool');
    const executor = new RecordingExecutor(true);

    await expect(inspectPythonCliReadiness(path.join(directory, 'missing-cli'), directory,
      {}, 'darwin', executor)).resolves.toEqual({
      aapDemo: false,
      pipx: false,
      pipxManagedAapDemo: false,
      installGuidance: ['brew install pipx', 'pipx ensurepath'],
    });
  });
});
