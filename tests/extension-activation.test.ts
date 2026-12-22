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

const subscriptionAttach = vi.hoisted(() => ({
  getControllerSubscriptionStatus: vi.fn(async (): Promise<{ licensed: boolean; subscriptionName?: string }> => ({
    licensed: false,
  })),
  attachRedHatSubscription: vi.fn(async () => ({
    status: 'already-attached' as const,
    subscriptionName: 'Existing subscription',
  })),
}));

vi.mock('../src/subscription-attach', async importOriginal => ({
  ...await importOriginal<typeof import('../src/subscription-attach')>(),
  ...subscriptionAttach,
}));

const temporaryRoots: string[] = [];
const originalSubscriptionCredentialsFile = process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE;
const pythonPipxUpgradeArgs = [
  '-3.13', '-m', 'pipx', 'upgrade', '--index-url', 'https://pypi.org/simple',
  '--pip-args=--only-binary=:all:', 'aap-demo==2.0.0rc5',
].join(' ');

const missingSubscriptionDeployOutput = [
  'No valid subscription found - attempting automatic attachment...',
  'Skipping Red Hat subscription configuration',
  '(set REDHAT_SUBSCRIPTION_USERNAME and REDHAT_SUBSCRIPTION_PASSWORD to enable)',
  'Deployment completed.',
  '',
].join('\n');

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
  it('updates the default aap-demo through pipx instead of the executable update command', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-pipx-update-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const pipx = path.join(root, process.platform === 'win32' ? 'pipx.cmd' : 'pipx');
    writeFileSync(pipx, process.platform === 'win32' ? '@echo off\r\n' : '#!/bin/sh\n');
    chmodSync(pipx, 0o755);
    vi.stubEnv('PATH', root);
    mockPodmanDesktopState.configuration = { openDashboardOnStartup: false };
    const run = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (command, args = []) => {
      const executableName = path.parse(command).name.toLowerCase();
      if (executableName === 'powershell' || executableName === 'powershell.exe') {
        return { exitCode: 0, stdout: root, stderr: '' };
      }
      if (executableName === 'pipx') {
        return { exitCode: 0, stdout: args[0] === 'environment' ? root : 'pipx output', stderr: '' };
      }
      if (executableName.startsWith('aap-demo') && args[0] === 'status') {
        return { exitCode: 0, stdout: 'Cluster: stopped', stderr: '' };
      }
      return { exitCode: 0, stdout: 'aap-demo 2.0.0rc4', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.updateCli')?.();

      const packageUpgrade = process.platform === 'win32'
        ? run.mock.calls.some(([command, args]) => path.parse(command).name.toLowerCase() === 'py'
          && args?.join(' ') === pythonPipxUpgradeArgs)
        : run.mock.calls.some(([command, args]) => path.parse(command).name.toLowerCase() === 'pipx'
          && args?.[0] === 'upgrade' && args?.includes('aap-demo==2.0.0rc5'));
      expect(packageUpgrade).toBe(true);
      expect(run.mock.calls.some(([command, args]) => path.parse(command).name.toLowerCase().startsWith('aap-demo')
        && args?.[0] === 'update')).toBe(false);
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it.skipIf(process.platform !== 'win32')('updates through Python when the pipx command shim is missing', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-python-pipx-update-'));
    temporaryRoots.push(root);
    createCliExecutable(root);
    vi.stubEnv('PATH', root);
    mockPodmanDesktopState.configuration = { openDashboardOnStartup: false };
    const run = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (command, args = []) => {
      const executableName = path.parse(command).name.toLowerCase();
      if (executableName === 'powershell' || executableName === 'powershell.exe') {
        return { exitCode: 0, stdout: root, stderr: '' };
      }
      if (executableName === 'pipx') throw new Error('pipx command shim unavailable');
      if (executableName === 'py') {
        return { exitCode: 0, stdout: args.includes('environment') ? root : 'pipx output', stderr: '' };
      }
      if (executableName.startsWith('aap-demo') && args[0] === 'status') {
        return { exitCode: 0, stdout: 'Cluster: stopped', stderr: '' };
      }
      return { exitCode: 0, stdout: 'aap-demo 2.0.0rc4', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.updateCli')?.();

      expect(run.mock.calls.some(([command, args]) => path.parse(command).name.toLowerCase() === 'py'
        && args?.join(' ') === pythonPipxUpgradeArgs)).toBe(true);
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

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

  it.skipIf(process.platform !== 'linux')('installs and upgrades pipx packages on the Flatpak host using the augmented PATH', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-flatpak-install-'));
    temporaryRoots.push(root);
    createCliExecutable(root);
    const bridge = path.join(root, 'flatpak-spawn');
    writeFileSync(bridge, '');
    chmodSync(bridge, 0o755);
    vi.stubEnv('FLATPAK_ID', 'io.podman_desktop.PodmanDesktop');
    vi.stubEnv('PATH', root);
    mockPodmanDesktopState.configuration = { openDashboardOnStartup: false };
    let packageInstalled = false;
    const run = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = []) => {
      if (args.includes('runpip') && !packageInstalled) {
        return { exitCode: 1, stdout: '', stderr: 'No pipx environment named aap-demo' };
      }
      if (args.includes('install') && args.some(arg => arg.startsWith('aap-demo'))) packageInstalled = true;
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];
    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.installCli')?.();
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.updateCli')?.();
      const install = run.mock.calls.find(([, args]) => args?.includes('install'));
      expect(install).toEqual([bridge, [
        expect.stringContaining('--env=PATH=' + root), '--host', '/bin/sh', '-c', 'exec "$@"',
        'aap-demo-host-command', 'pipx', 'install', '--index-url', 'https://pypi.org/simple',
        '--pip-args=--only-binary=:all:', 'aap-demo==2.0.0rc5',
      ], expect.anything()]);
      const upgrade = run.mock.calls.find(([, args]) => args?.includes('upgrade'));
      expect(upgrade).toEqual([bridge, [
        expect.stringContaining('--env=PATH=' + root), '--host', '/bin/sh', '-c', 'exec "$@"',
        'aap-demo-host-command', 'pipx', 'upgrade', '--index-url', 'https://pypi.org/simple',
        '--pip-args=--only-binary=:all:', 'aap-demo==2.0.0rc5',
      ], expect.anything()]);
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('preserves a custom CLI and checkout without invoking its update command', async () => {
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
          .toContainEqual(['pipx', [
            'install', '--index-url', 'https://pypi.org/simple',
        '--pip-args=--only-binary=:all:', 'aap-demo==2.0.0rc5',
          ]]);
      }
      expect(run).not.toHaveBeenCalledWith(executable, ['update'], expect.anything());
      expect(mockPodmanDesktopState.warningMessages).toContain(
        'aap-demo update failed: The pipx updater is unavailable for a custom aap-demo.cliPath. Update that executable with its package manager.',
      );
      expect(run.mock.calls.some(([command, args]) =>
        path.parse(command).name === 'git' || args?.some(arg => arg.includes(checkout)))).toBe(false);
      expect(readFileSync(marker, 'utf8')).toBe('user changes');
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it.skipIf(process.platform !== 'win32')('starts complete Windows Python and aap-demo setup from the dashboard', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-windows-install-'));
    temporaryRoots.push(root);
    mkdirSync(path.join(root, 'media'));
    writeFileSync(path.join(root, 'media', 'index.html'), '<html></html>');
    mockPodmanDesktopState.configuration = { openDashboardOnStartup: false, crcPath: path.join(root, 'missing-crc') };
    vi.stubEnv('PATH', root);
    vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async command => {
      const executableName = path.parse(command).name;
      if (executableName === 'powershell') return { exitCode: 0, stdout: root, stderr: '' };
      if (executableName === 'py') throw new Error('Python 3.13 is not installed');
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const terminal = vi.spyOn(runtimeInstaller.systemTerminalLauncher, 'launch').mockImplementation(async spec => {
      const encoded = spec.args[spec.args.indexOf('-EncodedCommand') + 1];
      const script = Buffer.from(encoded, 'base64').toString('utf16le');
      const completionFile = script.match(/WriteAllText\('([^']+)', 'complete'\)/)?.[1];
      if (!completionFile) throw new Error('Installer completion marker was not configured');
      writeFileSync(completionFile, 'failed:simulated install for test');
    });
    const postMessage = vi.fn(async (message: { type?: string; action?: string }) => {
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
      expect(terminal).toHaveBeenCalledTimes(1);
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'python-cli-install-progress', stage: 'python313' }));
      const spec = terminal.mock.calls[0][0];
      const script = Buffer.from(spec.args[spec.args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
      expect(script).toContain('winget install --id Python.Python.3.13 --exact --source winget --interactive');
      expect(script).toContain('py -3.13 -m pip install --user --index-url https://pypi.org/simple --only-binary=:all: pipx==1.21.3');
      expect(script).toContain('py -3.13 -m pipx install --index-url https://pypi.org/simple --pip-args=--only-binary=:all: aap-demo==2.0.0rc5');
      expect(script).not.toMatch(/pymanager|pipx\.exe|--silent/i);
      await vi.waitFor(() => expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'python-cli-install-failed', stage: 'python313' }),
      ));
      expect(process.env.PATH).toBe(root);
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('lists available add-ons from the no-argument enable command and merges their status', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-addon-list-'));
    temporaryRoots.push(root);
    vi.stubEnv('AAP_DEMO_DIR', root);
    const { executable } = createCliExecutable(root);
    const keycloakState = path.join(root, 'addons', 'keycloak');
    mkdirSync(keycloakState, { recursive: true });
    writeFileSync(path.join(keycloakState, 'admin-password'), 'console-password');
    writeFileSync(path.join(keycloakState, 'aap-oidc-admin-password'), 'admin-login-password');
    writeFileSync(path.join(keycloakState, 'aap-oidc-operator-password'), 'operator-login-password');
    writeFileSync(path.join(keycloakState, 'aap-oidc-auditor-password'), 'auditor-login-password');
    writeFileSync(path.join(keycloakState, 'aap-oidc-developer-password'), 'developer-login-password');
    writeFileSync(path.join(keycloakState, 'aap-client-secret'), 'must-not-be-shown');
    mkdirSync(path.join(root, 'media'));
    writeFileSync(path.join(root, 'media', 'index.html'), '<html></html>');
    mockPodmanDesktopState.configuration = { cliPath: executable, openDashboardOnStartup: false };
    const run = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (command, args = []) => {
      if (command !== executable) throw new Error('Python launcher is unavailable');
      if (args[0] === 'enable') {
        return { exitCode: 0, stdout: '["ao","eda-playground","fleet","keycloak","monitoring","product-demos"]', stderr: '' };
      }
      if (args.join(' ') === '--output json config get addons.enabled') {
        return { exitCode: 0, stdout: '["fleet","keycloak"]', stderr: '' };
      }
      if (args[0] === 'status') {
        return {
          exitCode: 0,
          stdout: 'Cluster: stopped\nAddons:\n-------\n  ao enabled\n  monitoring disabled',
          stderr: '',
        };
      }
      if (args[0] === '--version') return { exitCode: 0, stdout: 'aap-demo 1.0.0', stderr: '' };
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const postedMessages: Array<{
      type?: string;
      status?: {
        addons: Array<{ name: string; state: string }>;
        credentials?: Array<{ namespace: string; username: string; password: string }>;
      };
    }> = [];
    const panel = {
      webview: {
        postMessage: vi.fn(async (message: typeof postedMessages[number]) => {
          postedMessages.push(message);
          return true;
        }),
        onDidReceiveMessage: vi.fn(() => ({ dispose() {} })),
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

      expect(postedMessages.find(message => message.type === 'status')?.status?.addons).toEqual([
        { name: 'ao', state: 'enabled' },
        ...(process.platform === 'win32' ? [] : [{ name: 'eda-playground', state: 'disabled' }]),
        { name: 'fleet', state: 'enabled' },
        { name: 'keycloak', state: 'enabled' },
        { name: 'monitoring', state: 'disabled' },
        ...(process.platform === 'win32' ? [] : [{ name: 'product-demos', state: 'disabled' }]),
      ]);
      expect(postedMessages.find(message => message.type === 'status')?.status?.credentials).toEqual([
        { namespace: 'Keycloak (aap-lab)', username: 'admin', password: 'console-password' },
        {
          namespace: 'Keycloak (aap-lab)',
          username: 'aap-oidc-admin',
          password: 'admin-login-password',
        },
        {
          namespace: 'Keycloak (aap-lab)',
          username: 'aap-oidc-operator',
          password: 'operator-login-password',
        },
        {
          namespace: 'Keycloak (aap-lab)',
          username: 'aap-oidc-auditor',
          password: 'auditor-login-password',
        },
        {
          namespace: 'Keycloak (aap-lab)',
          username: 'aap-oidc-developer',
          password: 'developer-login-password',
        },
      ]);
      expect(run.mock.calls.some(([, args]) => (
        args?.join(' ') === '--output json config get addons.enabled'
      ))).toBe(true);
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it.skipIf(process.platform !== 'win32')('blocks Windows Bash-only add-on enable requests with their upstream port issues', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-windows-eda-playground-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    mkdirSync(path.join(root, 'media'));
    writeFileSync(path.join(root, 'media', 'index.html'), '<html></html>');
    mockPodmanDesktopState.configuration = { cliPath: executable, openDashboardOnStartup: false };
    const run = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (command, args = []) => {
      if (command !== executable) throw new Error('Configured CLI is unavailable');
      if (args[0] === 'status') return { exitCode: 0, stdout: 'Cluster: stopped', stderr: '' };
      if (args[0] === 'enable' && args[1] === '--output') {
        return { exitCode: 0, stdout: '["eda-playground","product-demos"]', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const postedMessages: Array<{ type?: string; action?: string; addon?: string; message?: string }> = [];
    let dispatch: ((message: unknown) => Promise<void>) | undefined;
    const panel = {
      webview: {
        postMessage: vi.fn(async (message: typeof postedMessages[number]) => {
          postedMessages.push(message);
          return true;
        }),
        onDidReceiveMessage: vi.fn((handler: (message: unknown) => Promise<void>) => {
          dispatch = handler;
          return { dispose() {} };
        }),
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
      expect(dispatch).toBeDefined();

      for (const [addon, issueNumber] of [
        ['eda-playground', '443'],
        ['product-demos', '442'],
      ]) {
        await dispatch!({ type: 'addon', action: 'enable', addon });
        expect(run.mock.calls.some(([, args]) => args?.[0] === 'enable' && args?.[1] === addon))
          .toBe(false);
        expect(postedMessages).toContainEqual(expect.objectContaining({
          type: 'command-error',
          action: 'enable',
          addon,
          message: expect.stringContaining(`https://github.com/RedHatOfficial/aap-demo/issues/${issueNumber}`),
        }));
      }
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it.each([
    { addons: ['fleet', 'portal'], attempts: ['fleet', 'portal'], failed: [] },
    { addons: ['ao', 'fleet', 'product-demos'], attempts: ['product-demos', 'ao', 'fleet'], failed: [] },
    { addons: ['ao', 'fleet', 'product-demos'], attempts: ['product-demos', 'fleet'], failed: ['product-demos', 'ao'] },
    { addons: ['fleet', 'product-demos', 'ao'], attempts: ['fleet', 'product-demos', 'ao'], failed: [] },
    { addons: ['ao'], attempts: ['ao'], failed: [] },
  ])('deploys $addons in sequence with failures $failed and rejects batches on Windows', async ({ addons, attempts, failed }) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-deploy-all-addons-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    mkdirSync(path.join(root, 'media'));
    writeFileSync(path.join(root, 'media', 'index.html'), '<html></html>');
    mockPodmanDesktopState.configuration = { cliPath: executable, openDashboardOnStartup: false };
    const attempted: string[] = [];
    const run = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (command, args = []) => {
      if (command !== executable) throw new Error('Configured CLI is unavailable');
      if (args[0] === 'status') return { exitCode: 0, stdout: 'Cluster: stopped', stderr: '' };
      if (args[0] === 'enable' && args[1] === '--output') {
        return { exitCode: 0, stdout: JSON.stringify(addons), stderr: '' };
      }
      if (args.join(' ') === '--output json config get addons.enabled') {
        return { exitCode: 0, stdout: '[]', stderr: '' };
      }
      if (args[0] === 'enable' && args[1]) {
        attempted.push(args[1]);
        if (failed.length && args[1] === 'product-demos') throw new Error('Product Demos failed');
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const postedMessages: Array<{
      type?: string;
      supportsDeployAllAddons?: boolean;
      succeeded?: string[];
      failed?: string[];
      message?: string;
    }> = [];
    let dispatch: ((message: unknown) => Promise<void>) | undefined;
    let disposePanel: () => void = () => undefined;
    const panel = {
      webview: {
        postMessage: vi.fn(async (message: typeof postedMessages[number]) => {
          postedMessages.push(message);
          return true;
        }),
        onDidReceiveMessage: vi.fn((handler: (message: unknown) => Promise<void>) => {
          dispatch = handler;
          return { dispose() {} };
        }),
      },
      onDidDispose: vi.fn((listener: () => void) => {
        disposePanel = listener;
        return { dispose() {} };
      }),
      reveal: vi.fn(),
      dispose: vi.fn(),
    };
    vi.mocked(window.createWebviewPanel).mockReturnValue(panel as never);
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.openDashboard')?.();
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.status')?.();
      expect(postedMessages.find(message => message.type === 'status')?.supportsDeployAllAddons)
        .toBe(process.platform !== 'win32');
      expect(dispatch).toBeDefined();

      await dispatch!({ type: 'deploy-all-addons', addons, aoLlmProvider: addons.includes('ao') ? 'none' : undefined });
      if (process.platform === 'win32') {
        expect(attempted).toEqual([]);
        expect(postedMessages).toContainEqual(expect.objectContaining({
          type: 'addon-batch-result',
          message: expect.stringContaining('not available on Windows'),
        }));
      } else {
        expect(attempted).toEqual(attempts);
        expect(postedMessages).toContainEqual(expect.objectContaining({
          type: 'addon-batch-result',
          succeeded: attempts.filter(name => !failed.includes(name)),
          failed,
        }));
      }
      const aoCalls = run.mock.calls.filter(([, args]) => args?.[0] === 'enable' && args[1] === 'ao');
      expect(aoCalls.map(([, , options]) => options?.env?.AO_LLM_PROVIDER))
        .toEqual(process.platform !== 'win32' && attempts.includes('ao') ? ['none'] : []);
    } finally {
      disposePanel();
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
    // Keep prerequisite probes independent of the runner's Python and pipx installations.
    const run = vi.spyOn(CommandRunner.prototype, 'run').mockRejectedValue(new Error('Command not found'));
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
    expect(run.mock.calls.some(([, args]) => args?.includes('create'))).toBe(false);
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
  }, 15_000);

  it('continues deploying and prompts after checking AAP when credentials are not saved', async () => {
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
        return {
          exitCode: 0,
          stdout: [
            'Cluster: running',
            'AAP Deployments:',
            '  https://aap.apps.example.test',
            'Credentials:',
            '  aap-operator: admin / controller-password',
          ].join('\n'),
          stderr: '',
        };
      }
      if (args.includes('deploy')) {
        return { exitCode: 0, stdout: missingSubscriptionDeployOutput, stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    await activate({
      extensionUri: { fsPath: root },
      subscriptions,
    } as never);

    await mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy')?.();

    expect(runSpy.mock.calls.some(([, args = []]) => args.includes('deploy'))).toBe(true);
    expect(window.showInputBox).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Red Hat subscription credentials',
    }));
    expect(mockPodmanDesktopState.warningMessages).toEqual(expect.arrayContaining([
      expect.stringContaining('Red Hat credentials'),
    ]));
    expect(subscriptionAttach.getControllerSubscriptionStatus).toHaveBeenCalled();
    expect(subscriptionAttach.attachRedHatSubscription).not.toHaveBeenCalled();
  });

  it('skips the credential prompt when AAP already has a valid subscription', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-existing-license-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const pullSecretPath = path.join(root, 'pull-secret.txt');
    const subscriptionCredentialsFile = path.join(root, 'redhat-subscription-credentials');
    const caFile = path.join(root, 'crc-ingress-ca.crt');
    const ca = '-----BEGIN CERTIFICATE-----\nlocal CRC ingress CA\n-----END CERTIFICATE-----\n';
    writeFileSync(pullSecretPath, JSON.stringify({ auths: { 'registry.redhat.io': { auth: 'token' } } }));
    writeFileSync(caFile, ca);
    process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE = subscriptionCredentialsFile;
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      pullSecretPath,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
    };
    const statusOutput = [
      'Cluster: running',
      'TLS:',
      `Ingress CA file: ${caFile}`,
      'System trust: trusted',
      'AAP Deployments:',
      '  https://aap.apps.example.test',
      'Credentials:',
      '  aap-operator: admin / controller-password',
    ].join('\n');
    subscriptionAttach.getControllerSubscriptionStatus.mockResolvedValueOnce({
      licensed: true,
      subscriptionName: 'Existing subscription',
    });
    const runSpy = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = []) => {
      if (args.includes('--version')) return { exitCode: 0, stdout: 'aap-demo 1.0.48\n', stderr: '' };
      if (args.includes('deploy') && args.includes('--help')) {
        return { exitCode: 0, stdout: '  --auto-attach-subscription  Use the saved OS keyring login', stderr: '' };
      }
      if (args.includes('status')) return { exitCode: 0, stdout: statusOutput, stderr: '' };
      if (args.includes('deploy')) return { exitCode: 0, stdout: missingSubscriptionDeployOutput, stderr: '' };
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy')?.();

      expect(runSpy.mock.calls.some(([, args]) => args?.includes('deploy'))).toBe(true);
      expect(runSpy.mock.calls.some(([, args]) => (
        args?.includes('deploy') && args.includes('--auto-attach-subscription')
      ))).toBe(true);
      expect(window.showInputBox).not.toHaveBeenCalled();
      expect(subscriptionAttach.getControllerSubscriptionStatus).toHaveBeenCalledWith(expect.objectContaining({
        url: 'https://aap.apps.example.test',
        username: 'admin',
        password: 'controller-password',
        ca: expect.arrayContaining([ca]),
      }), expect.any(Function));
      expect(subscriptionAttach.attachRedHatSubscription).not.toHaveBeenCalled();
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('does not prompt again when aap-demo already has the Red Hat login saved', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-keyring-login-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const pullSecretPath = path.join(root, 'pull-secret.txt');
    const subscriptionCredentialsFile = path.join(root, 'redhat-subscription-credentials');
    writeFileSync(pullSecretPath, JSON.stringify({ auths: { 'registry.redhat.io': { auth: 'token' } } }));
    process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE = subscriptionCredentialsFile;
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      pullSecretPath,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
    };
    const statusOutput = [
      'Cluster: running',
      'AAP Deployments:',
      '  https://aap.apps.example.test',
      'Credentials:',
      '  aap-operator: admin / controller-password',
    ].join('\n');
    const runSpy = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = []) => {
      if (args.includes('--version')) return { exitCode: 0, stdout: 'aap-demo 1.0.48\n', stderr: '' };
      if (args.includes('deploy') && args.includes('--help')) {
        return { exitCode: 0, stdout: '--auto-attach-subscription', stderr: '' };
      }
      if (args.includes('config') && args.includes('secrets') && args.includes('list')) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([{ name: 'redhat-subscription-login', backend: 'WindowsVaultKeyring' }]),
          stderr: '',
        };
      }
      if (args.includes('status')) return { exitCode: 0, stdout: statusOutput, stderr: '' };
      if (args.includes('deploy')) return { exitCode: 0, stdout: missingSubscriptionDeployOutput, stderr: '' };
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy')?.();

      expect(runSpy.mock.calls.some(([, args]) => (
        args?.join(' ') === '--output json config secrets list'
      ))).toBe(true);
      expect(window.showInputBox).not.toHaveBeenCalled();
      expect(subscriptionAttach.attachRedHatSubscription).not.toHaveBeenCalled();
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('uses the saved ingress CA when attaching a subscription', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-subscription-ca-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const pullSecretPath = path.join(root, 'pull-secret.txt');
    const subscriptionCredentialsFile = path.join(root, 'redhat-subscription-credentials');
    const caFile = path.join(root, 'crc-ingress-ca.crt');
    const ca = '-----BEGIN CERTIFICATE-----\nlocal CRC ingress CA\n-----END CERTIFICATE-----\n';
    writeFileSync(pullSecretPath, JSON.stringify({ auths: { 'registry.redhat.io': { auth: 'token' } } }));
    writeFileSync(subscriptionCredentialsFile, "username: 'user@example.com'\npassword: 'redhat-password'\n");
    writeFileSync(caFile, ca);
    process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE = subscriptionCredentialsFile;
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      pullSecretPath,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
    };
    const statusOutput = [
      'Cluster: running',
      'TLS:',
      `Ingress CA file: ${caFile}`,
      'System trust: trusted',
      'AAP Deployments:',
      '  https://aap.apps.example.test',
      'Credentials:',
      '  aap-operator: admin / controller-password',
    ].join('\n');
    vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = []) => {
      if (args.includes('--version')) return { exitCode: 0, stdout: 'aap-demo 1.0.48\n', stderr: '' };
      if (args.includes('status')) return { exitCode: 0, stdout: statusOutput, stderr: '' };
      if (args.includes('deploy')) return { exitCode: 0, stdout: missingSubscriptionDeployOutput, stderr: '' };
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy')?.();

      expect(subscriptionAttach.attachRedHatSubscription).toHaveBeenCalledWith(expect.objectContaining({
        controller: expect.objectContaining({
          url: 'https://aap.apps.example.test',
          username: 'admin',
          password: 'controller-password',
          ca: expect.arrayContaining([ca]),
        }),
      }));
      expect(window.showInputBox).not.toHaveBeenCalled();
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('waits for and stores missing credentials after checking the current license', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-subscription-prompt-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const pullSecretPath = path.join(root, 'pull-secret.txt');
    const subscriptionCredentialsFile = path.join(root, 'redhat-subscription-credentials');
    writeFileSync(pullSecretPath, JSON.stringify({ auths: { 'registry.redhat.io': { auth: 'token' } } }));
    process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE = subscriptionCredentialsFile;
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      pullSecretPath,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
    };
    const statusOutput = [
      'Cluster: running',
      'TLS:',
      'System trust: trusted',
      'AAP Deployments:',
      '  https://aap.apps.example.test',
      'Credentials:',
      '  aap-operator: admin / controller-password',
    ].join('\n');
    let resolveUsername: (username: string | undefined) => void = () => undefined;
    const usernamePrompt = new Promise<string | undefined>(resolve => {
      resolveUsername = resolve;
    });
    window.showInputBox.mockImplementationOnce(() => usernamePrompt);
    mockPodmanDesktopState.inputBoxResponses.push('new-password');
    const runSpy = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = [], options = {}) => {
      if (args.includes('--version')) return { exitCode: 0, stdout: 'aap-demo 1.0.48\n', stderr: '' };
      if (args.includes('deploy') && args.includes('--help')) {
        return { exitCode: 0, stdout: '  --auto-attach-subscription  Use the saved OS keyring login', stderr: '' };
      }
      if (args.includes('status')) return { exitCode: 0, stdout: statusOutput, stderr: '' };
      if (args.includes('deploy')) {
        options.onStdout?.([
          'No valid subscription found - attempting automatic attachment...',
          'Skipping Red Hat subscription configuration',
          '(set REDHAT_SUBSCRIPTION_USERNAME and REDHAT_SUBSCRIPTION_PASSWORD to enable)',
        ].join('\n'));
        return { exitCode: 0, stdout: missingSubscriptionDeployOutput, stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      const deploy = mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy');
      const deployment = deploy?.();
      await vi.waitFor(() => expect(window.showInputBox).toHaveBeenCalled());
      const attachedBeforeCredentialEntry = subscriptionAttach.attachRedHatSubscription.mock.calls.length > 0;
      resolveUsername('new-user@example.com');
      await deployment;

      expect(attachedBeforeCredentialEntry).toBe(false);
      expect(subscriptionAttach.attachRedHatSubscription).toHaveBeenCalledWith(expect.objectContaining({
        subscription: { username: 'new-user@example.com', password: 'new-password' },
      }));
      expect(runSpy.mock.calls.some(([command, args, options]) => (
        command === executable
        && args?.join(' ') === 'config secrets set redhat-subscription-login'
        && options?.input === JSON.stringify({
          subscriptions_username: 'new-user@example.com',
          subscriptions_password: 'new-password',
        })
      ))).toBe(true);
    } finally {
      resolveUsername(undefined);
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  describe('subscription credentials dashboard dialog', () => {
    const setup = async () => {
      const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-credentials-dialog-'));
      temporaryRoots.push(root);
      const { executable } = createCliExecutable(root);
      const pullSecretPath = path.join(root, 'pull-secret.txt');
      writeFileSync(pullSecretPath, JSON.stringify({ auths: { 'registry.redhat.io': { auth: 'token' } } }));
      process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE = path.join(root, 'redhat-subscription-credentials');
      mkdirSync(path.join(root, 'media'));
      writeFileSync(path.join(root, 'media', 'index.html'), '<html></html>');
      mockPodmanDesktopState.configuration = {
        cliPath: executable,
        pullSecretPath,
        crcPath: path.join(root, 'missing-crc'),
        openDashboardOnStartup: false,
      };
      const statusOutput = [
        'Cluster: running',
        'AAP Deployments:',
        '  https://aap.apps.example.test',
        'Credentials:',
        '  aap-operator: admin / controller-password',
      ].join('\n');
      const logged: string[] = [];
      vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = [], options = {}) => {
        if (args.includes('--version')) return { exitCode: 0, stdout: 'aap-demo 1.0.48\n', stderr: '' };
        if (args.includes('status')) return { exitCode: 0, stdout: statusOutput, stderr: '' };
        if (args.includes('deploy')) {
          options.onStdout?.('No valid subscription found - attempting automatic attachment...');
          return { exitCode: 0, stdout: missingSubscriptionDeployOutput, stderr: '' };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      });
      const postMessage = vi.fn(async (message: unknown) => {
        logged.push(JSON.stringify(message));
        return true;
      });
      const receive = vi.fn((_handler: (message: unknown) => Promise<void>) => ({ dispose() {} }));
      vi.mocked(window.createWebviewPanel).mockReturnValue({
        webview: { postMessage, onDidReceiveMessage: receive },
        onDidDispose: (callback: () => void) => ({ dispose: callback }),
      } as never);
      const subscriptions: Array<{ dispose?: () => void }> = [];
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.openDashboard')?.();
      const dispatch = receive.mock.calls[0][0];
      const request = async () => {
        await vi.waitFor(() => expect(postMessage).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'subscription-credentials-request' }),
        ));
        const calls = postMessage.mock.calls
          .map(([message]) => message as { type: string; requestId?: string })
          .filter(message => message.type === 'subscription-credentials-request');
        return calls[calls.length - 1].requestId as string;
      };
      return { root, dispatch, request, subscriptions, logged };
    };

    it('collects credentials from the dashboard dialog and saves them', async () => {
      const { root, dispatch, request, subscriptions, logged } = await setup();
      try {
        const deployment = mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy')?.();
        const requestId = await request();
        await dispatch({
          type: 'subscription-credentials-response',
          requestId: 'stale-request',
          username: 'wrong@example.com',
          password: 'wrong',
        });
        await dispatch({
          type: 'subscription-credentials-response',
          requestId,
          username: 'dialog-user@example.com',
          password: 'dialog-password',
        });
        await deployment;

        expect(window.showInputBox).not.toHaveBeenCalled();
        expect(subscriptionAttach.attachRedHatSubscription).toHaveBeenCalledWith(expect.objectContaining({
          subscription: { username: 'dialog-user@example.com', password: 'dialog-password' },
        }));
        expect(readFileSync(path.join(root, 'redhat-subscription-credentials'), 'utf8')).toContain('dialog-user@example.com');
        expect(logged.join('\n')).not.toContain('dialog-password');
      } finally {
        for (const subscription of subscriptions) subscription.dispose?.();
      }
    });

    it('does not save anything when the dashboard dialog is cancelled', async () => {
      const { root, dispatch, request, subscriptions } = await setup();
      try {
        const deployment = mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy')?.();
        const requestId = await request();
        await dispatch({ type: 'subscription-credentials-response', requestId });
        await deployment;

        expect(subscriptionAttach.attachRedHatSubscription).not.toHaveBeenCalled();
        expect(() => readFileSync(path.join(root, 'redhat-subscription-credentials'), 'utf8')).toThrow();
      } finally {
        for (const subscription of subscriptions) subscription.dispose?.();
      }
    });
  });

  it('offers to replace saved credentials after an attachment error, but only prompts when confirmed', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-subscription-attach-error-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const pullSecretPath = path.join(root, 'pull-secret.txt');
    const subscriptionCredentialsFile = path.join(root, 'redhat-subscription-credentials');
    writeFileSync(pullSecretPath, JSON.stringify({ auths: { 'registry.redhat.io': { auth: 'token' } } }));
    writeFileSync(subscriptionCredentialsFile, "username: 'user@example.com'\npassword: 'password'\n");
    process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE = subscriptionCredentialsFile;
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      pullSecretPath,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
    };
    subscriptionAttach.attachRedHatSubscription.mockRejectedValueOnce(
      new Error('self signed certificate in certificate chain'),
    );
    const statusOutput = [
      'Cluster: running',
      'AAP Deployments:',
      '  https://aap.apps.example.test',
      'Credentials:',
      '  aap-operator: admin / controller-password',
    ].join('\n');
    vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = [], options = {}) => {
      if (args.includes('--version')) return { exitCode: 0, stdout: 'aap-demo 1.0.48\n', stderr: '' };
      if (args.includes('status')) return { exitCode: 0, stdout: statusOutput, stderr: '' };
      if (args.includes('deploy')) {
        options.onStdout?.([
          'No valid subscription found - attempting automatic attachment...',
          'Skipping Red Hat subscription configuration',
          '(set REDHAT_SUBSCRIPTION_USERNAME and REDHAT_SUBSCRIPTION_PASSWORD to enable)',
        ].join('\n'));
        return { exitCode: 0, stdout: missingSubscriptionDeployOutput, stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy')?.();

      expect(subscriptionAttach.attachRedHatSubscription).toHaveBeenCalledTimes(1);
      expect(window.showWarningMessage).toHaveBeenCalledWith(
        expect.stringContaining('saved credentials failed'),
        'Replace credentials',
        'Cancel',
      );
      expect(window.showInputBox).not.toHaveBeenCalled();
      expect(mockPodmanDesktopState.warningMessages).toContainEqual(
        expect.stringContaining('Red Hat subscription attachment failed: Podman Desktop could not verify'),
      );
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('retries the attachment with replacement credentials when the user confirms', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-subscription-replace-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const pullSecretPath = path.join(root, 'pull-secret.txt');
    const subscriptionCredentialsFile = path.join(root, 'redhat-subscription-credentials');
    writeFileSync(pullSecretPath, JSON.stringify({ auths: { 'registry.redhat.io': { auth: 'token' } } }));
    writeFileSync(subscriptionCredentialsFile, "username: 'user@example.com'\npassword: 'old-password'\n");
    process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE = subscriptionCredentialsFile;
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      pullSecretPath,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
    };
    subscriptionAttach.attachRedHatSubscription.mockRejectedValueOnce(new Error('401 invalid credentials'));
    mockPodmanDesktopState.warningResponses.push('Replace credentials');
    mockPodmanDesktopState.inputBoxResponses.push('new-user@example.com', 'new-password');
    const statusOutput = [
      'Cluster: running',
      'AAP Deployments:',
      '  https://aap.apps.example.test',
      'Credentials:',
      '  aap-operator: admin / controller-password',
    ].join('\n');
    vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = []) => {
      if (args.includes('--version')) return { exitCode: 0, stdout: 'aap-demo 1.0.48\n', stderr: '' };
      if (args.includes('status')) return { exitCode: 0, stdout: statusOutput, stderr: '' };
      if (args.includes('deploy')) return { exitCode: 0, stdout: missingSubscriptionDeployOutput, stderr: '' };
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy')?.();

      expect(subscriptionAttach.attachRedHatSubscription).toHaveBeenCalledTimes(2);
      expect(subscriptionAttach.attachRedHatSubscription).toHaveBeenLastCalledWith(expect.objectContaining({
        subscription: { username: 'new-user@example.com', password: 'new-password' },
      }));
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('does not contact the controller or prompt after a deploy that did not report a missing subscription', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-deploy-quiet-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const pullSecretPath = path.join(root, 'pull-secret.txt');
    writeFileSync(pullSecretPath, JSON.stringify({ auths: { 'registry.redhat.io': { auth: 'token' } } }));
    process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE = path.join(root, 'redhat-subscription-credentials');
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      pullSecretPath,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
    };
    vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = []) => {
      if (args.includes('--version')) return { exitCode: 0, stdout: 'aap-demo 1.0.48\n', stderr: '' };
      if (args.includes('status')) return { exitCode: 0, stdout: 'Cluster: running', stderr: '' };
      if (args.includes('deploy')) return { exitCode: 0, stdout: 'Deployment completed.\n', stderr: '' };
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy')?.();

      expect(subscriptionAttach.getControllerSubscriptionStatus).not.toHaveBeenCalled();
      expect(subscriptionAttach.attachRedHatSubscription).not.toHaveBeenCalled();
      expect(window.showInputBox).not.toHaveBeenCalled();
      expect(mockPodmanDesktopState.warningMessages).toEqual([]);
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('releases the lifecycle lock and posts action-finished even when the failure toast never resolves', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-stuck-toast-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const pullSecretPath = path.join(root, 'pull-secret.txt');
    writeFileSync(pullSecretPath, JSON.stringify({ auths: { 'registry.redhat.io': { auth: 'token' } } }));
    mkdirSync(path.join(root, 'media'));
    writeFileSync(path.join(root, 'media', 'index.html'), '<html></html>');
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      pullSecretPath,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
    };
    let deployFails = true;
    vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = []) => {
      if (args.includes('--version')) return { exitCode: 0, stdout: 'aap-demo 1.0.48\n', stderr: '' };
      if (args.includes('status')) return { exitCode: 0, stdout: 'Cluster: running', stderr: '' };
      if (args.includes('deploy')) {
        if (deployFails) throw new Error('Could not create the PVCs ... AlreadyExists');
        return { exitCode: 0, stdout: 'Deployment completed.\n', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    // Podman Desktop keeps these pending until the toast is dismissed.
    window.showWarningMessage.mockImplementation((() => new Promise(() => {})) as never);
    window.showInformationMessage.mockImplementation((() => new Promise(() => {})) as never);
    const postMessage = vi.fn(async (_message: unknown) => true);
    const receive = vi.fn((_handler: (message: unknown) => Promise<void>) => ({ dispose() {} }));
    vi.mocked(window.createWebviewPanel).mockReturnValue({
      webview: { postMessage, onDidReceiveMessage: receive },
      onDidDispose: (callback: () => void) => ({ dispose: callback }),
    } as never);
    const types = (): string[] => postMessage.mock.calls.map(([m]) => (m as { type: string }).type);
    const subscriptions: Array<{ dispose?: () => void }> = [];
    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.openDashboard')?.();
      const dispatch = receive.mock.calls[0][0];

      await dispatch({ type: 'run', action: 'deploy' });
      expect(types()).toContain('command-error');
      expect(types()).toContain('action-finished');
      expect(window.showWarningMessage).toHaveBeenCalled();

      // Lock is free: a second deploy runs instead of being rejected as already running.
      deployFails = false;
      postMessage.mockClear();
      await dispatch({ type: 'run', action: 'deploy' });
      expect(types()).toContain('command-result');
      expect(types()).not.toContain('command-error');
      expect(types()).toContain('action-finished');

      // Status messages carry the authoritative busy state.
      await vi.waitFor(() => {
        const statuses = postMessage.mock.calls.map(([m]) => m as { type: string; busy?: unknown })
          .filter(m => m.type === 'status');
        expect(statuses.length).toBeGreaterThan(0);
        expect(statuses.at(-1)?.busy).toEqual({ lifecycleAction: undefined, addons: [], batchActive: false });
      });
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });

  it('passes a pull secret found at the legacy location to the CLI when no path is configured', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-legacy-secret-'));
    temporaryRoots.push(root);
    const { executable } = createCliExecutable(root);
    const legacy = path.join(root, '.aap-demo', 'pull-secret.txt');
    mkdirSync(path.dirname(legacy), { recursive: true });
    writeFileSync(legacy, JSON.stringify({ auths: { 'registry.redhat.io': { auth: 'token' } } }));
    vi.stubEnv('HOME', root);
    vi.stubEnv('USERPROFILE', root);
    mockPodmanDesktopState.configuration = {
      cliPath: executable,
      crcPath: path.join(root, 'missing-crc'),
      openDashboardOnStartup: false,
    };
    const runSpy = vi.spyOn(CommandRunner.prototype, 'run').mockImplementation(async (_command, args = []) => {
      if (args.includes('--version')) return { exitCode: 0, stdout: 'aap-demo 1.0.48\n', stderr: '' };
      if (args.includes('status')) return { exitCode: 0, stdout: 'Cluster: stopped', stderr: '' };
      return { exitCode: 0, stdout: '', stderr: '' };
    });
    const subscriptions: Array<{ dispose?: () => void }> = [];

    try {
      await activate({ extensionUri: { fsPath: root }, subscriptions } as never);
      await mockPodmanDesktopState.commandHandlers.get('aap-demo.deploy')?.();

      const deployCall = runSpy.mock.calls.find(([, args]) => args?.includes('deploy') && !args.includes('--help'));
      expect(deployCall?.[2]?.env?.AAP_DEMO_PULL_SECRET).toBe(legacy);
    } finally {
      for (const subscription of subscriptions) subscription.dispose?.();
    }
  });
});
