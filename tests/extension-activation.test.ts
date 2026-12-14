import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CommandRunner } from '../src/command-runner';
import { activate } from '../src/extension';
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
