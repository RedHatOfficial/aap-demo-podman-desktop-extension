import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CommandRunner } from '../src/command-runner';
import { activate } from '../src/extension';
import * as runtimeInstaller from '../src/runtime-installer';
import * as trustTerminal from '../src/trust-ca-terminal';
import {
  mockPodmanDesktopState,
  resetMockPodmanDesktopApi,
  window,
} from './fixtures/podman-desktop-api';

const temporaryRoots: string[] = [];
const originalSubscriptionCredentialsFile = process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE;

function createCliExecutable(root: string): { executable: string; logFile: string } {
  const logFile = path.join(root, 'cli-calls.log');
  const executable = path.join(root, process.platform === 'win32' ? 'aap-demo.cmd' : 'aap-demo');
  const script = process.platform === 'win32'
    ? [
      '@echo off',
      `echo %1>>"${logFile}"`,
      'if "%1"=="status" echo Cluster: stopped',
      'exit /b 0',
      '',
    ].join('\r\n')
    : [
      '#!/bin/sh',
      `printf '%s\\n' "$1" >> '${logFile}'`,
      'if [ "$1" = "status" ]; then printf "%s\\n" "Cluster: stopped"; fi',
      '',
    ].join('\n');
  writeFileSync(executable, script);
  chmodSync(executable, 0o755);
  return { executable, logFile };
}

beforeEach(() => {
  resetMockPodmanDesktopApi();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (originalSubscriptionCredentialsFile === undefined) {
    delete process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE;
  } else {
    process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE = originalSubscriptionCredentialsFile;
  }
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('extension activation', () => {
  it('checks public CLI help before offering or executing Fix SSL', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-trust-gate-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    mkdirSync(path.join(root, 'media'));
    writeFileSync(path.join(root, 'media', 'index.html'), '<html></html>');
    mockPodmanDesktopState.configuration = { cliPath: executable, openDashboardOnStartup: false };
    let help = 'Commands:\n  status    Print TLS information';
    const run = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (command, args = []) => ({
      exitCode: 0, stderr: '',
      stdout: command === executable && args.includes('--help') ? help : 'Cluster: running\nTLS:\nSystem trust: not trusted',
    }));
    const terminal = vi.spyOn(trustTerminal, 'launchTrustCaInTerminal').mockResolvedValue(undefined);
    const postMessage = vi.fn(async () => true);
    const onDidReceiveMessage = vi.fn((_handler: (message: unknown) => Promise<void>) => ({ dispose() {} }));
    vi.mocked(window.createWebviewPanel).mockReturnValue({
      webview: { postMessage, onDidReceiveMessage },
      onDidDispose: (callback: () => void) => ({ dispose: callback }),
    } as never);
    const subscriptions: Array<{ dispose?: () => void }> = [];
    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.openDashboard')?.();
      const dispatch = onDidReceiveMessage.mock.calls[0][0];
      await dispatch({ type: 'run', action: 'status' });
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'status', supportsTrustCa: false }));
      await dispatch({ type: 'run', action: 'trust-ca' });
      expect(run.mock.calls.some(([, args]) => args?.includes('trust-ca'))).toBe(false);
      expect(terminal).not.toHaveBeenCalled();
      help += '\n  trust-ca    Repair ingress trust';
      await dispatch({ type: 'run', action: 'status' });
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'status', supportsTrustCa: true }));
      await dispatch({ type: 'run', action: 'trust-ca' });
      if (process.platform === 'darwin') expect(terminal).toHaveBeenCalledWith(executable, expect.any(String));
      else expect(run).toHaveBeenCalledWith(executable, ['trust-ca'], expect.anything());
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it.skipIf(process.platform === 'win32')('installs pipx packages on the Flatpak host using the augmented PATH', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-flatpak-install-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const bridge = path.join(root, 'flatpak-spawn');
    writeFileSync(bridge, '');
    chmodSync(bridge, 0o755);
    vi.stubEnv('FLATPAK_ID', 'io.podman_desktop.PodmanDesktop');
    vi.stubEnv('PATH', root);
    mockPodmanDesktopState.configuration = { cliPath: executable, openDashboardOnStartup: false };
    const run = vi.spyOn(CommandRunner.prototype, 'run').mockResolvedValue({
      exitCode: 0, stdout: '', stderr: '',
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];
    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.installCli')?.();
      const install = run.mock.calls.find(([, args]) => args?.includes('install'));
      expect(install).toEqual([bridge, [
        expect.stringContaining('--env=PATH=' + root), '--host', '/bin/sh', '-c', 'exec "$@"',
        'aap-demo-host-command', 'pipx', 'install', 'aap-demo',
      ], expect.anything()]);
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('installs via pipx and updates the configured executable while preserving an unrelated checkout', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-maintenance-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const checkout = path.join(root, 'unrelated-checkout');
    mkdirSync(path.join(checkout, '.git'), { recursive: true });
    const marker = path.join(checkout, 'user-file.txt');
    writeFileSync(marker, 'user changes');
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      installLocation: checkout,
      openDashboardOnStartup: false,
    };
    const run = vi.spyOn(CommandRunner.prototype, 'run').mockResolvedValue({
      exitCode: 0, stdout: '', stderr: '',
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];
    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      if (process.platform !== 'win32') await mockPodmanDesktopState.commandHandlers.get('aap-demo.installCli')?.();
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.updateCli')?.();

      if (process.platform !== 'win32') {
        expect(run.mock.calls.map(([command, args]) => [path.parse(command).name, args]))
          .toContainEqual(['pipx', ['install', 'aap-demo']]);
      }
      expect(run).toHaveBeenCalledWith(executable, ['update'], expect.anything());
      expect(run.mock.calls.some(([command, args]) =>
        path.parse(command).name === 'git' || args?.some(arg => arg.includes(checkout)))).toBe(false);
      expect(readFileSync(marker, 'utf8')).toBe('user changes');
      run.mockImplementation(async (_command, args) => {
        if (args?.includes('update')) throw new Error('This CLI requires a pipx installation.');
        return { exitCode: 0, stdout: '', stderr: '' };
      });
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.updateCli')?.();
      expect(mockPodmanDesktopState.warningMessages).toContain(
        'aap-demo update failed: This CLI requires a pipx installation.',
      );
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it.skipIf(process.platform !== 'win32')('checks staged Windows setup through the dashboard and uses the discovered pipx path for later commands', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-windows-install-'));
    temporaryRoots.push(root);
    const bin = path.join(root, 'pipx-bin');
    mkdirSync(bin);
    mkdirSync(path.join(root, 'media'));
    writeFileSync(path.join(root, 'media', 'index.html'), '<html></html>');
    mockPodmanDesktopState.configuration = { openDashboardOnStartup: false, crcPath: path.join(root, 'missing-crc') };
    const originalPath = process.env.PATH;
    let stage = 0;
    const events: string[] = [];
    const run = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (command, args = []) => {
      const invocation = args.join(' ');
      const executableName = path.parse(command).name;
      let stdout = '';
      if (executableName === 'powershell') stdout = root;
      else if (executableName === 'pymanager') throw new Error('Standalone manager alias unavailable');
      else if (executableName === 'py') {
        if (stage === 0) throw new Error('Python manager unavailable');
        if (invocation.includes('-m pipx') && stage < 2) throw new Error('pipx unavailable');
        if (invocation.includes('PIPX_BIN_DIR')) stdout = bin;
      } else if (executableName === 'pipx' && stage < 2) throw new Error('pipx unavailable');
      else if (executableName === 'aap-demo') {
        if (path.dirname(command) !== bin) throw new Error('CLI unavailable');
        if (args[0] === 'status') {
          events.push('status');
          throw new Error('CRC is unavailable');
        }
        stdout = 'Cluster: stopped';
      }
      return { exitCode: 0, stdout, stderr: '' };
    });
    const terminal = vi.spyOn(runtimeInstaller.systemTerminalLauncher, 'launch').mockResolvedValue(undefined);
    const postMessage = vi.fn(async (message: { type?: string; action?: string }) => {
      if (message.type === 'python-cli-install-complete') events.push('complete');
      if (message.type === 'command-error' && message.action === 'status' && events.includes('status')) events.push('status-error');
      return true;
    });
    const receive = vi.fn((_handler: (message: unknown) => Promise<void>) => ({ dispose() {} }));
    vi.mocked(window.createWebviewPanel).mockReturnValue({
      webview: { postMessage, onDidReceiveMessage: receive },
      onDidDispose: (callback: () => void) => ({ dispose: callback }),
    } as never);
    const subscriptions: Array<{ dispose?: () => void }> = [];
    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.openDashboard')?.();
      const dispatch = receive.mock.calls[0][0];
      await dispatch({ type: 'install-cli' });
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'python-cli-install-needs-refresh', stage: 'python-manager' }));
      stage = 1;
      await dispatch({ type: 'install-cli' });
      expect(terminal).toHaveBeenCalledTimes(1);
      expect(run.mock.calls.some(([, , options]) => options?.env?.PYTHON_MANAGER_AUTOMATIC_INSTALL === 'false')).toBe(true);
      await dispatch({ type: 'check-python-cli' });
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'python-cli-install-needs-refresh', stage: 'pipx' }));
      stage = 2;
      await dispatch({ type: 'check-python-cli' });
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'python-cli-install-progress', stage: 'aap-demo' }));
      const { executable } = createCliExecutable(bin);
      await dispatch({ type: 'check-python-cli' });
      expect(terminal).toHaveBeenCalledTimes(3);
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'python-cli-install-complete', stage: 'aap-demo' }));
      expect(events).toEqual(['complete', 'status', 'status-error']);
      const statusCall = run.mock.calls.find(([command, args]) => command === executable && args?.[0] === 'status');
      expect(statusCall?.[2]?.env?.PATH?.split(path.delimiter)[0]).toBe(bin);
      expect(process.env.PATH).toBe(originalPath);
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it.skipIf(process.platform === 'win32')('publishes POSIX CLI availability even if cluster status fails after installation', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-posix-setup-'));
    temporaryRoots.push(root);
    const configuredCliPath = path.join(root, 'aap-demo');
    mkdirSync(path.join(root, 'media'));
    writeFileSync(path.join(root, 'media', 'index.html'), '<html></html>');
    mockPodmanDesktopState.configuration = { cliPath: configuredCliPath, openDashboardOnStartup: false };
    const events: string[] = [];
    vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (command, args = []) => {
      if (path.basename(command) === 'pipx' && args[0] === 'install') createCliExecutable(root);
      if (command === configuredCliPath && args[0] === 'status') throw new Error('CRC is unavailable');
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const postMessage = vi.fn(async (message: { type?: string; action?: string; prerequisites?: { cli: { available: boolean } } }) => {
      if (message.type === 'command-result' && message.action === 'install-cli') events.push('installed');
      if (message.type === 'prerequisites' && message.prerequisites?.cli.available) events.push('available');
      if (message.type === 'command-error' && message.action === 'status') events.push('status-error');
      return true;
    });
    const receive = vi.fn((_handler: (message: unknown) => Promise<void>) => ({ dispose() {} }));
    vi.mocked(window.createWebviewPanel).mockReturnValue({
      webview: { postMessage, onDidReceiveMessage: receive },
      onDidDispose: (callback: () => void) => ({ dispose: callback }),
    } as never);
    const subscriptions: Array<{ dispose?: () => void }> = [];
    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.openDashboard')?.();
      const dispatch = receive.mock.calls[0][0];
      await dispatch({ type: 'install-cli' });
      expect(events).toEqual(['installed', 'available', 'status-error']);
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('combines async Python readiness with CRC eligibility without requiring Python for an installed CLI', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-extension-readiness-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const pullSecret = path.join(root, 'pull-secret.json');
    writeFileSync(pullSecret, '{"auths":{}}');
    mkdirSync(path.join(root, 'media'));
    writeFileSync(path.join(root, 'media', 'index.html'), '<html></html>');
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      crcPath: executable,
      pullSecretPath: pullSecret,
      installLocation: path.join(root, 'no-source-checkout'),
      openDashboardOnStartup: false,
    };
    vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (command, args = []) => {
      if (command !== executable) throw new Error('Python and pipx are unavailable');
      return { exitCode: 0, stdout: args.includes('--version') ? 'aap-demo 1.0.48' : 'Cluster: stopped', stderr: '' };
    });
    const postedMessages: Array<{ type?: string; prerequisites?: unknown }> = [];
    const panel = {
      webview: {
        postMessage: vi.fn(async (message: { type?: string }) => { postedMessages.push(message); return true; }),
        onDidReceiveMessage: vi.fn(() => ({ dispose() {} })),
        asWebviewUri: vi.fn(),
      },
      onDidDispose: vi.fn((listener: () => void) => ({ dispose: listener })),
      reveal: vi.fn(),
      dispose: vi.fn(),
    };
    vi.mocked(window.createWebviewPanel).mockReturnValue(panel as never);
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.openDashboard')?.();
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.status')?.();

      expect(postedMessages.find(message => message.type === 'prerequisites')?.prerequisites)
        .toMatchObject({
          cli: { available: true, path: executable },
          crc: { available: true, path: executable },
          ready: true,
          pythonCli: { aapDemo: true, pipx: false },
        });
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('reports a missing CLI through the registered command and status item', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-extension-activation-'));
    temporaryRoots.push(root);
    const configuredCliPath = path.join(root, 'missing-aap-demo');
    mockPodmanDesktopState.configuration = {
      cliPath: configuredCliPath,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
    };
    const subscriptions: Array<{ dispose?: () => void }> = [];

    await activate({
      extensionUri: { fsPath: root },
      subscriptions,
    } as never);

    await mockPodmanDesktopState.commandHandlers.get('aap-demo.create')?.();

    expect(mockPodmanDesktopState.statusBar.text).toBe('AAP Demo: CLI missing');
    expect(mockPodmanDesktopState.statusBar.tooltip).toContain(configuredCliPath);
    expect(mockPodmanDesktopState.warningMessages).toEqual([
      expect.stringContaining('Install aap-demo'),
    ]);
  });

  it('prompts for a missing pull secret before starting the VM', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-extension-activation-'));
    temporaryRoots.push(root);
    const { executable, logFile } = createCliExecutable(root);
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
      pullSecretPath: path.join(root, 'missing-pull-secret.txt'),
    };
    const subscriptions: Array<{ dispose?: () => void }> = [];

    await activate({
      extensionUri: { fsPath: root },
      subscriptions,
    } as never);

    await mockPodmanDesktopState.commandHandlers.get('aap-demo.start')?.();

    expect(window.showInputBox).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Red Hat pull secret',
    }));
    expect(readFileSync(logFile, 'utf8')).not.toContain('start');
  });

  it.runIf(process.platform === 'win32')('cancels Windows deploy when subscription credentials are not saved', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-extension-activation-'));
    temporaryRoots.push(root);
    const configuredCliPath = path.join(root, 'aap-demo.cmd');
    const pullSecretPath = path.join(root, 'pull-secret.txt');
    const subscriptionCredentialsFile = path.join(root, 'redhat-subscription-credentials');
    writeFileSync(configuredCliPath, '@echo off\r\n');
    chmodSync(configuredCliPath, 0o755);
    writeFileSync(pullSecretPath, JSON.stringify({
      auths: {
        'registry.redhat.io': { auth: 'token' },
      },
    }));
    process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE = subscriptionCredentialsFile;
    mockPodmanDesktopState.configuration = {
      cliPath: configuredCliPath,
      pullSecretPath,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
    };
    mockPodmanDesktopState.inputBoxResponses = [undefined];
    const runSpy = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = []) => {
      if (args.includes('--version')) {
        return { exitCode: 0, stdout: 'aap-demo 1.0.48\n', stderr: '' };
      }
      if (args.includes('status')) {
        return { exitCode: 0, stdout: 'Cluster: running\n', stderr: '' };
      }
      if (args.includes('deploy')) {
        return { exitCode: 0, stdout: 'deploy should not run\n', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    await activate({
      extensionUri: { fsPath: root },
      subscriptions,
    } as never);

    await mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy')?.();

    expect(runSpy.mock.calls.some(([, args = []]) => args.includes('deploy'))).toBe(false);
    expect(mockPodmanDesktopState.warningMessages).toEqual(expect.arrayContaining([
      expect.stringContaining('Deployment canceled because Red Hat subscription credentials were not saved.'),
    ]));
  });
});
