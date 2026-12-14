export interface PythonCliToolState {
  pythonManager: boolean;
  python313: boolean;
  pipx: boolean;
  aapDemo: boolean;
}

export type PythonCliInstallStage = 'python-manager' | 'python313' | 'pipx' | 'aap-demo';

export interface PythonCliInstallStep {
  stage: PythonCliInstallStage;
  commands: Array<{ command: string; args: string[] }>;
  requiresFreshPowerShell: boolean;
}

export type CommandProbe = (command: string, args: readonly string[]) => Promise<boolean>;

/** Read-only checks for tools used by the Windows Python/pipx installation flow. */
export async function inspectWindowsPythonCliTools(
  commandProbe: CommandProbe,
  configuredCliPath = 'aap-demo',
): Promise<PythonCliToolState> {
  const pythonManager = await commandProbe('py', ['install', '--help']);
  const python313 = await commandProbe('py', ['-3.13', '--version']);
  const pipx = await commandProbe('py', ['-3.13', '-m', 'pipx', '--version']);
  const cli = configuredCliPath || 'aap-demo';
  const aapDemo = await commandProbe(cli, ['--version']) || await commandProbe(cli, ['version']);

  return { pythonManager, python313, pipx, aapDemo };
}

/** Return the next single install stage, leaving the host to re-probe before continuing. */
export function nextWindowsPythonCliStep(state: PythonCliToolState): PythonCliInstallStep | undefined {
  if (!state.pythonManager) {
    return {
      stage: 'python-manager',
      commands: [{ command: 'winget', args: ['install', '9NQ7512CXL7T', '-e'] }],
      requiresFreshPowerShell: true,
    };
  }
  if (!state.python313) {
    return {
      stage: 'python313',
      commands: [{ command: 'py', args: ['install', '3.13'] }],
      requiresFreshPowerShell: false,
    };
  }
  if (!state.pipx) {
    return {
      stage: 'pipx',
      commands: [
        { command: 'py', args: ['-3.13', '-m', 'pip', 'install', '--user', 'pipx'] },
        { command: 'py', args: ['-3.13', '-m', 'pipx', 'ensurepath'] },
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
