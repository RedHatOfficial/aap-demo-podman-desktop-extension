import { spawnSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { createPythonCliTerminalLaunchSpec, PythonCliInstaller } from '../src/python-cli-installer';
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
  it('runs each missing stage in a visible PowerShell and advances only on Check again', async () => {
    const { installer, launch, available } = fixture();
    const run = async (stage: string, status: string, commands: string[], checkAgain = false) => {
      expect(await installer.run(checkAgain)).toMatchObject({ stage, status });
      const spec = launch.mock.lastCall![0];
      expect(spec.command).toBe('wt.exe');
      expect(spec.args.slice(0, 2)).toEqual(['new-tab', 'powershell.exe']);
      const script = scriptOf(spec);
      let previousIndex = -1;
      for (const command of commands) {
        const index = script.indexOf(command);
        expect(index).toBeGreaterThan(previousIndex);
        previousIndex = index;
      }
      expect(script).not.toMatch(/RunAs|--silent|Node\.js/i);
    };

    await run('python-manager', 'needs-refresh', ['winget install 9NQ7512CXL7T -e']);
    available.add('py install --help');
    await installer.run();
    expect(launch).toHaveBeenCalledTimes(1);
    await run('python313', 'started', ['py install 3.13'], true);
    available.add('py -3.13 --version');
    await run('pipx', 'needs-refresh', [
      'py -3.13 -m pip install --user pipx',
      'py -3.13 -m pipx ensurepath',
    ], true);
    available.add('py -3.13 -m pipx --version');
    available.add('pipx --version');
    await run('aap-demo', 'started', ['pipx install aap-demo'], true);
    available.add('aap-demo version');
    expect(await installer.run(true)).toMatchObject({ stage: 'aap-demo', status: 'complete' });
    expect(launch).toHaveBeenCalledTimes(4);
  });

  it('uses the current machine and user PATH and stops the pipx stage if bootstrap fails', () => {
    const script = scriptOf(createPythonCliTerminalLaunchSpec({
      stage: 'pipx',
      commands: [
        { command: 'py', args: ['-3.13', '-m', 'pip', 'install', '--user', 'pipx'] },
        { command: 'py', args: ['-3.13', '-m', 'pipx', 'ensurepath'] },
      ],
      requiresFreshPowerShell: true,
    }));
    expect(script).toContain("GetEnvironmentVariable('Path', 'Machine')");
    expect(script).toContain("GetEnvironmentVariable('Path', 'User')");
    expect(script).toMatch(/pip install --user pipx[\s\S]*\$LASTEXITCODE[\s\S]*pipx ensurepath/);
  });

  it.skipIf(process.platform !== 'win32')('runs the generated PowerShell and skips the follow-up command after a nonzero exit', () => {
    const spec = createPythonCliTerminalLaunchSpec({
      stage: 'pipx',
      commands: [
        { command: 'cmd.exe', args: ['/d', '/c', 'exit 7'] },
        { command: 'cmd.exe', args: ['/d', '/c', 'echo FOLLOW_UP_RAN'] },
      ],
      requiresFreshPowerShell: true,
    });
    const result = spawnSync('powershell.exe', ['-NonInteractive', ...spec.args.slice(2)], { encoding: 'utf8', timeout: 10_000 });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('cmd.exe /d /c exit 7');
    expect(result.stdout).not.toContain('FOLLOW_UP_RAN');
  });

  it('reports an unconfirmed stage and offers the same command on retry', async () => {
    const { installer, launch } = fixture();
    expect(await installer.run()).toMatchObject({ status: 'needs-refresh' });
    expect(await installer.run(true)).toMatchObject({
      status: 'failed', stage: 'python-manager', message: expect.stringContaining('winget install 9NQ7512CXL7T -e'),
    });
    expect(launch).toHaveBeenCalledTimes(1);
    expect(await installer.run()).toMatchObject({ status: 'needs-refresh', stage: 'python-manager' });
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('offers the exact manager command and manual fallback when WinGet is unavailable', async () => {
    const { installer, launch, available } = fixture();
    available.delete('winget --version');
    expect(await installer.run()).toMatchObject({
      status: 'failed', stage: 'python-manager',
      message: expect.stringMatching(/pymanager install 3\.13[\s\S]*winget install 9NQ7512CXL7T -e/),
    });
    expect(launch).not.toHaveBeenCalled();
  });

  it('allows a retry when the visible terminal launch fails', async () => {
    const { installer, launch } = fixture();
    launch.mockRejectedValueOnce(new Error('Windows Terminal unavailable'));
    expect(await installer.run()).toMatchObject({
      status: 'failed', stage: 'python-manager',
      message: expect.stringContaining('winget install 9NQ7512CXL7T -e'),
    });
    expect(await installer.run()).toMatchObject({ status: 'needs-refresh', stage: 'python-manager' });
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it('repairs the PATH when the pipx module is present but its executable is not', async () => {
    const { installer, launch, available } = fixture();
    available.add('py install --help');
    available.add('py -3.13 --version');
    available.add('py -3.13 -m pipx --version');
    expect(await installer.run()).toMatchObject({ stage: 'pipx', status: 'needs-refresh' });
    const script = scriptOf(launch.mock.lastCall![0]);
    expect(script).toContain('py -3.13 -m pipx ensurepath');
    expect(script).not.toContain('pip install --user pipx');
  });

  it('uses pipx already on PATH even when installed outside Python 3.13', async () => {
    const { installer, launch, available } = fixture();
    available.add('py install --help');
    available.add('py -3.13 --version');
    available.add('pipx --version');
    expect(await installer.run()).toMatchObject({ stage: 'aap-demo', status: 'started' });
    expect(scriptOf(launch.mock.lastCall![0])).toContain('pipx install aap-demo');
  });

  it('keeps an available legacy Python 3.13 and skips the manager bootstrap', async () => {
    const { installer, launch, available } = fixture();
    available.add('py -3.13 --version');
    available.add('py -3.13 -m pipx --version');
    available.add('pipx --version');
    expect(await installer.run()).toMatchObject({ stage: 'aap-demo', status: 'started' });
    expect(scriptOf(launch.mock.lastCall![0])).toContain('pipx install aap-demo');
  });

  it('uses pymanager to install and run 3.13 when the legacy py command shadows it', async () => {
    const { installer, launch, available } = fixture();
    available.add('pymanager install --help');
    expect(await installer.run()).toMatchObject({ stage: 'python313', status: 'started' });
    expect(scriptOf(launch.mock.lastCall![0])).toContain('pymanager install 3.13');
    available.add('pymanager exec -V:3.13 --version');
    expect(await installer.run(true)).toMatchObject({ stage: 'pipx', status: 'needs-refresh' });
    const script = scriptOf(launch.mock.lastCall![0]);
    expect(script).toContain('pymanager exec -V:3.13 -m pip install --user pipx');
    expect(script).toContain('pymanager exec -V:3.13 -m pipx ensurepath');
    available.add('pymanager exec -V:3.13 -m pipx --version');
    available.add('pipx --version');
    expect(await installer.run(true)).toMatchObject({ stage: 'aap-demo', status: 'started' });
  });

  it('does not reinstall anything for an already usable configured CLI', async () => {
    const { installer, launch, available } = fixture();
    available.add('aap-demo --version');
    expect(await installer.run()).toMatchObject({ stage: 'aap-demo', status: 'complete' });
    expect(launch).not.toHaveBeenCalled();
  });
});
