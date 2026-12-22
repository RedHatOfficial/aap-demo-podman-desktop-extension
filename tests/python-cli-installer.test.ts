import { spawnSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import {
  createPythonCliTerminalLaunchSpec,
  PythonCliInstaller,
  refreshWindowsPythonCliPath,
} from '../src/python-cli-installer';
import type { TerminalLaunchSpec } from '../src/runtime-installer';

function scriptOf(spec: TerminalLaunchSpec): string {
  return Buffer.from(spec.args[spec.args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
}

function fixture() {
  const available = new Set(['winget --version']);
  const probe = vi.fn(async (command: string, args: readonly string[]) =>
    available.has([command, ...args].join(' ')));
  const launch = vi.fn<(spec: TerminalLaunchSpec) => Promise<void>>().mockResolvedValue(undefined);
  const installer = new PythonCliInstaller(probe, { launch });
  return { available, probe, launch, installer };
}

describe('PythonCliInstaller', () => {
  it('keeps existing system command paths ahead of the pipx user bin directory', async () => {
    const basePath = 'C:\\Program Files\\Red Hat OpenShift Local;C:\\Windows\\System32';
    const pipxBin = 'C:\\Users\\adler\\.local\\bin';
    const responses = [
      { exitCode: 0, stdout: basePath, stderr: '' },
      { exitCode: 0, stdout: pipxBin, stderr: '' },
    ];
    const executor = {
      run: vi.fn(async () => responses.shift()!),
    };

    const refreshedPath = await refreshWindowsPythonCliPath(executor, basePath);

    expect(refreshedPath).toBe(`${basePath};${pipxBin}`);
  });

  it('runs Python, pipx, and aap-demo setup in one visible PowerShell session', async () => {
    const { installer, launch } = fixture();
    const result = await installer.run();

    expect(result).toMatchObject({ status: 'started', stage: 'python313' });
    expect(result.completionFile).toBeTruthy();
    expect(launch).toHaveBeenCalledTimes(1);
    const spec = launch.mock.lastCall![0];
    expect(spec.command).toBe('wt.exe');
    expect(spec.args.slice(0, 2)).toEqual(['new-tab', 'powershell.exe']);
    const script = scriptOf(spec);
    const commands = [
      'winget install --id Python.Python.3.13 --exact --source winget --interactive',
      'py -3.13 --version',
      'py -3.13 -m pip install --user --index-url https://pypi.org/simple --only-binary=:all: pipx==1.21.3',
      'py -3.13 -m pipx ensurepath',
      'py -3.13 -m pipx install --index-url https://pypi.org/simple --pip-args=--only-binary=:all: aap-demo==2.0.0rc5',
    ];
    let previousIndex = -1;
    for (const command of commands) {
      const index = script.indexOf(command);
      expect(index).toBeGreaterThan(previousIndex);
      previousIndex = index;
    }
    expect(script).toContain('Python and aap-demo setup finished');
    expect(script).not.toMatch(/pymanager|pipx\.exe|--silent|RunAs/i);
  });

  it('refreshes registry PATH and stops when a setup command fails', () => {
    const script = scriptOf(createPythonCliTerminalLaunchSpec({
      stage: 'pipx',
      commands: [
        { command: 'py', args: ['-3.13', '-m', 'pip', 'install', '--user', 'pipx'] },
        { command: 'py', args: ['-3.13', '-m', 'pipx', 'ensurepath'] },
      ],
    }));
    expect(script).toContain("GetEnvironmentVariable('Path', 'Machine')");
    expect(script).toContain("GetEnvironmentVariable('Path', 'User')");
    expect(script).toMatch(/pip install --user pipx[\s\S]*\$LASTEXITCODE[\s\S]*pipx ensurepath/);
  });

  it.skipIf(process.platform !== 'win32')('runs the generated PowerShell and skips follow-up commands after a failure', () => {
    const spec = createPythonCliTerminalLaunchSpec({
      stage: 'pipx',
      commands: [
        { command: 'cmd.exe', args: ['/d', '/c', 'exit 7'] },
        { command: 'cmd.exe', args: ['/d', '/c', 'echo FOLLOW_UP_RAN'] },
      ],
    });
    const result = spawnSync('powershell.exe', ['-NonInteractive', ...spec.args.slice(2)], { encoding: 'utf8', timeout: 10_000 });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('cmd.exe /d /c exit 7');
    expect(result.stdout).not.toContain('FOLLOW_UP_RAN');
  }, 15_000);

  it('reports a useful error when WinGet is unavailable', async () => {
    const { installer, launch, available } = fixture();
    available.delete('winget --version');

    expect(await installer.run()).toMatchObject({
      status: 'failed',
      stage: 'python313',
      message: expect.stringMatching(/WinGet is unavailable[\s\S]*winget install --id Python\.Python\.3\.13/),
    });
    expect(launch).not.toHaveBeenCalled();
  });

  it('allows retry when opening the visible terminal fails', async () => {
    const { installer, launch } = fixture();
    launch.mockRejectedValueOnce(new Error('Windows Terminal unavailable'));

    expect(await installer.run()).toMatchObject({
      status: 'failed',
      stage: 'python313',
      message: expect.stringContaining('winget install --id Python.Python.3.13'),
    });
    expect(await installer.run()).toMatchObject({ status: 'started', stage: 'python313' });
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('does not bootstrap Python for an already usable custom CLI', async () => {
    const { launch, available, probe } = fixture();
    const customCliPath = 'C:\\Tools\\aap-demo.exe';
    available.add(`${customCliPath} --version`);
    const installer = new PythonCliInstaller(probe, { launch }, customCliPath);

    expect(await installer.run()).toMatchObject({ status: 'complete', stage: 'aap-demo' });
    expect(launch).not.toHaveBeenCalled();
  });
});
