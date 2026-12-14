export interface PythonCliToolState {
  pythonManager: boolean;
  python313: boolean;
  pipx: boolean;
  aapDemo: boolean;
  launcher?: 'pymanager';
}

export type PythonCliInstallStage = 'python-manager' | 'python313' | 'pipx' | 'aap-demo';

export interface PythonCliInstallStep {
  stage: PythonCliInstallStage;
  commands: Array<{ command: string; args: string[] }>;
  requiresFreshPowerShell: boolean;
}

export type CommandProbe = (command: string, args: readonly string[]) => Promise<boolean>;

export const python313Args = ['-3.13'] as const;
export const pythonManager313Args = ['exec', '-V:3.13'] as const;

/** Read-only checks for tools used by the Windows Python/pipx installation flow. */
export async function inspectWindowsPythonCliTools(
  commandProbe: CommandProbe,
  configuredCliPath = 'aap-demo',
): Promise<PythonCliToolState> {
  const managerOnPy = await commandProbe('py', ['install', '--help']);
  const runtimeOnPy = await commandProbe('py', [...python313Args, '--version']);
  // The older launcher can occupy the py alias even after WinGet installs
  // the manager. Keep it when it already exposes the runtime we need.
  const usePyManager = !managerOnPy && !runtimeOnPy && await commandProbe('pymanager', ['install', '--help']);
  const launcher = usePyManager ? 'pymanager' : 'py';
  const args = usePyManager ? pythonManager313Args : python313Args;
  const python313 = usePyManager ? await commandProbe(launcher, [...args, '--version']) : runtimeOnPy;
  const pipx = await commandProbe(launcher, [...args, '-m', 'pipx', '--version']);
  const cli = configuredCliPath || 'aap-demo';
  const aapDemo = await commandProbe(cli, ['--version']) || await commandProbe(cli, ['version']);

  return {
    pythonManager: managerOnPy || usePyManager, python313, pipx, aapDemo,
    ...(usePyManager ? { launcher: 'pymanager' } : {}),
  };
}

/** Return the next single install stage, leaving the host to re-probe before continuing. */
export function nextWindowsPythonCliStep(state: PythonCliToolState): PythonCliInstallStep | undefined {
  if (!state.pythonManager && !state.python313) {
    return {
      stage: 'python-manager',
      commands: [{ command: 'winget', args: ['install', '9NQ7512CXL7T', '-e'] }],
      requiresFreshPowerShell: true,
    };
  }
  const launcher = state.launcher ?? 'py';
  if (!state.python313) {
    return {
      stage: 'python313',
      commands: [{ command: launcher, args: ['install', '3.13'] }],
      requiresFreshPowerShell: false,
    };
  }
  if (!state.pipx) {
    const args = launcher === 'pymanager' ? pythonManager313Args : python313Args;
    return {
      stage: 'pipx',
      commands: [
        { command: launcher, args: [...args, '-m', 'pip', 'install', '--user', 'pipx'] },
        { command: launcher, args: [...args, '-m', 'pipx', 'ensurepath'] },
      ],
      requiresFreshPowerShell: true,
    };
  }
  if (!state.aapDemo) {
    return {
      stage: 'aap-demo',
      commands: [{ command: 'pipx', args: ['install', 'aap-demo'] }],
      requiresFreshPowerShell: false,
    };
  }
  return undefined;
}

/** Manual pipx setup choices for POSIX users, with PATH refresh after each install path. */
export function pipxInstallGuidance(platform: NodeJS.Platform): string[] {
  if (platform === 'darwin') return ['brew install pipx', 'pipx ensurepath'];
  if (platform === 'linux') {
    return [
      'sudo apt install pipx',
      'pipx ensurepath',
      'sudo dnf install pipx',
      'pipx ensurepath',
      'Install pipx using your distribution package manager or the official pipx instructions.',
      'pipx ensurepath',
    ];
  }
  return [];
}
