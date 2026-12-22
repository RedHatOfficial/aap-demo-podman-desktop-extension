export interface PythonCliToolState {
  python313: boolean;
  pipx: boolean;
  pipxManagedAapDemo: boolean;
  aapDemo: boolean;
}

export type PythonCliInstallStage = 'python313' | 'pipx' | 'aap-demo';

export interface PythonCliInstallStep {
  stage: PythonCliInstallStage;
  commands: Array<{ command: string; args: string[] }>;
}

export type CommandProbe = (command: string, args: readonly string[]) => Promise<boolean>;

export const python313Args = ['-3.13'] as const;
const pypiIndexArgs = ['--index-url', 'https://pypi.org/simple'] as const;
const wheelOnlyPipArgs = ['--only-binary=:all:'] as const;
const pipxPackage = 'pipx==1.21.3';
const aapDemoPackage = 'aap-demo==2.0.0rc5';

export function pipxActionArgs(action: 'install' | 'reinstall' | 'upgrade'): string[] {
  // pipx reinstall reuses the original package source and version.
  const command = action === 'reinstall' ? ['install', '--force'] : [action];
  return [...command, ...pypiIndexArgs, `--pip-args=${wheelOnlyPipArgs.join(' ')}`, aapDemoPackage];
}

/** Run pipx through Python so Windows never invokes its generated exe shim. */
export function pipxActionCommand(
  _state: PythonCliToolState,
  action: 'install' | 'reinstall' | 'upgrade',
): { command: string; args: string[] } {
  return { command: 'py', args: [...python313Args, '-m', 'pipx', ...pipxActionArgs(action)] };
}

/** Read-only checks for tools used by the Windows Python/pipx installation flow. */
export async function inspectWindowsPythonCliTools(
  commandProbe: CommandProbe,
  configuredCliPath = 'aap-demo',
): Promise<PythonCliToolState> {
  const python313 = await commandProbe('py', [...python313Args, '--version']);
  const pipx = python313 && await commandProbe('py', [...python313Args, '-m', 'pipx', '--version']);
  const cli = configuredCliPath || 'aap-demo';
  // The default pipx console-script exe is unsigned on Windows and can be
  // blocked by Smart App Control. pipx metadata is the safe install check;
  // the caller verifies the package through its signed venv Python instead.
  const pipxManagedAapDemo = cli === 'aap-demo' && pipx
    ? await commandProbe('py', [...python313Args, '-m', 'pipx', 'runpip', 'aap-demo', 'show', 'aap-demo'])
    : false;
  const cliInvokable = cli === 'aap-demo'
    ? pipxManagedAapDemo
    : await commandProbe(cli, ['--version']) || await commandProbe(cli, ['version']);

  return { python313, pipx, pipxManagedAapDemo, aapDemo: cliInvokable };
}

/** Plan every missing Windows setup command so one visible terminal completes setup. */
export function nextWindowsPythonCliStep(state: PythonCliToolState): PythonCliInstallStep | undefined {
  const commands: PythonCliInstallStep['commands'] = [];
  let stage: PythonCliInstallStage | undefined;
  const addStage = (next: PythonCliInstallStage) => { stage ??= next; };

  if (!state.python313) {
    addStage('python313');
    commands.push(
      { command: 'winget', args: ['install', '--id', 'Python.Python.3.13', '--exact', '--source', 'winget', '--interactive'] },
      { command: 'py', args: [...python313Args, '--version'] },
    );
  }

  if (!state.pipx) {
    addStage('pipx');
    commands.push(
      { command: 'py', args: [...python313Args, '-m', 'pip', 'install', '--user', ...pypiIndexArgs, ...wheelOnlyPipArgs, pipxPackage] },
      { command: 'py', args: [...python313Args, '-m', 'pipx', 'ensurepath'] },
    );
  }

  if (!state.aapDemo) {
    addStage('aap-demo');
    commands.push(pipxActionCommand(state, state.pipxManagedAapDemo ? 'reinstall' : 'install'));
  }

  return stage ? { stage, commands } : undefined;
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
