import * as path from 'node:path';
import type { CommandExecutor } from './aap-demo-service';
import { resolveExecutablePath } from './executable-path';
import {
  inspectWindowsPythonCliTools,
  nextWindowsPythonCliStep,
  python313Args,
  pythonManager313Args,
  type CommandProbe,
  type PythonCliInstallStage,
  type PythonCliInstallStep,
} from './python-cli-setup';
import { systemTerminalLauncher, type RuntimeTerminalLauncher, type TerminalLaunchSpec } from './runtime-installer';

const readWindowsPath = "[Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User')";
const stageNames: Record<PythonCliInstallStage, string> = {
  'python-manager': 'the Python install manager',
  python313: 'Python 3.13',
  pipx: 'pipx',
  'aap-demo': 'the aap-demo CLI',
};

export interface PythonCliInstallResult {
  status: 'started' | 'needs-refresh' | 'complete' | 'failed';
  stage: PythonCliInstallStage;
  message: string;
}

function commandText(step: PythonCliInstallStep): string {
  return step.commands.map(({ command, args }) => [command, ...args].join(' ')).join('\n');
}

export function createPythonCliTerminalLaunchSpec(step: PythonCliInstallStep): TerminalLaunchSpec {
  // Stages come from the installer planner. Quote each native argument before
  // passing the script through Windows Terminal's command-line parser.
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const script = [
    `$env:Path = (${readWindowsPath}, $env:Path | Where-Object { $_ }) -join ';'`,
    "$env:PYTHON_MANAGER_AUTOMATIC_INSTALL = 'false'",
    '$env:PYLAUNCHER_ALLOW_INSTALL = $null',
    ...step.commands.flatMap(({ command, args }) => [
      `Write-Host ${quote([command, ...args].join(' '))}`,
      `& ${[command, ...args].map(quote).join(' ')}`,
      "if (-not $? -or $LASTEXITCODE -ne 0) { Read-Host 'Setup failed. Press Enter to close this terminal'; exit 1 }",
    ]),
    "Read-Host 'Setup command finished. Press Enter to close this terminal, then select Check again in AAP Demo'",
  ].join('\n');
  return {
    command: 'wt.exe',
    args: ['new-tab', 'powershell.exe', '-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
  };
}

/** Get an updated child PATH without modifying the environment of Podman Desktop. */
export async function refreshWindowsPythonCliPath(executor: CommandExecutor, basePath: string): Promise<string> {
  let updatedPath = basePath;
  try {
    const shell = resolveExecutablePath('powershell.exe', basePath) ?? 'powershell.exe';
    const result = await executor.run(shell, [
      '-NoProfile', '-NonInteractive', '-Command',
      `(${readWindowsPath} | Where-Object { $_ }) -join ';'`,
    ], { timeout: 5_000 });
    if (result.exitCode === 0 && result.stdout.trim()) {
      updatedPath = appendWindowsPath(result.stdout.trim(), basePath);
    }
  } catch {
    // Keep the inherited PATH available when the registry-backed read fails.
  }

  const pipx = resolveExecutablePath('pipx', updatedPath);
  const py = resolveExecutablePath('py', updatedPath) ?? 'py';
  const pymanager = resolveExecutablePath('pymanager', updatedPath) ?? 'pymanager';
  const commands = [
    ...(pipx ? [[pipx]] : []),
    [py, ...python313Args, '-m', 'pipx'],
    [pymanager, ...pythonManager313Args, '-m', 'pipx'],
  ];
  for (const [command, ...prefix] of commands) {
    try {
      const result = await executor.run(command, [...prefix, 'environment', '--value', 'PIPX_BIN_DIR'], {
        env: {
          ...process.env, PATH: updatedPath, PYTHONUTF8: '1',
          PYTHON_MANAGER_AUTOMATIC_INSTALL: 'false', PYLAUNCHER_ALLOW_INSTALL: undefined,
        },
        timeout: 5_000,
      });
      const pipxBin = result.stdout.trim();
      if (result.exitCode === 0 && path.win32.isAbsolute(pipxBin) && !/[;\r\n]/.test(pipxBin)) {
        return appendWindowsPath(pipxBin, updatedPath);
      }
    } catch {
      // Try the Python module if pipx could not be invoked directly.
    }
  }
  return updatedPath;
}

function appendWindowsPath(first: string, second: string): string {
  return [...new Set([first, second].flatMap(value => value.split(';')).filter(Boolean))].join(';');
}

export class PythonCliInstaller {
  private pending?: { step: PythonCliInstallStep; result: PythonCliInstallResult };

  constructor(
    private readonly probe: CommandProbe,
    private readonly launcher: RuntimeTerminalLauncher = systemTerminalLauncher,
    private readonly configuredCliPath = 'aap-demo',
  ) {}

  async run(checkAgain = false): Promise<PythonCliInstallResult> {
    if (this.pending && !checkAgain) return this.pending.result;

    const state = await inspectWindowsPythonCliTools(this.probe, this.configuredCliPath);
    const previousStep = this.pending?.step;
    this.pending = undefined;

    // If bootstrapping worked and only ensurepath was unfinished, repair PATH
    // without reinstalling pipx. The final install must be able to invoke pipx.
    const pipxOnPath = !state.aapDemo && state.python313 && await this.probe('pipx', ['--version']);
    const step = state.aapDemo ? undefined : nextWindowsPythonCliStep({ ...state, pipx: pipxOnPath });
    if (!step) return { status: 'complete', stage: 'aap-demo', message: 'The aap-demo CLI is ready.' };
    if (step.stage === 'pipx' && state.pipx) step.commands = step.commands.slice(1);

    if (previousStep?.stage === step.stage) {
      const restart = step.requiresFreshPowerShell ? ' Use a fresh PowerShell session before checking the result.' : '';
      const cliRecovery = step.stage === 'aap-demo'
        ? ' If pipx reported a path collision, inspect its output and set aap-demo.cliPath to the intended executable. If the installed executable is still missing, restart Podman Desktop and check the configured path.'
        : '';
      return this.failed(step, `Could not verify ${stageNames[step.stage]}.${restart}${cliRecovery}`);
    }
    if (step.stage === 'python-manager' && !await this.probe('winget', ['--version'])) {
      return this.failed(step, 'WinGet is unavailable. Install App Installer from the Microsoft Store to enable WinGet, or install Python Install Manager directly from python.org. After a direct install, open a fresh PowerShell and run pymanager install 3.13, then retry setup.');
    }

    try {
      await this.launcher.launch(createPythonCliTerminalLaunchSpec(step));
    } catch {
      return this.failed(step, 'Could not open Windows Terminal. Open PowerShell to finish this stage manually.');
    }
    const followUp = step.requiresFreshPowerShell
      ? 'Finish and close the installer, open a fresh PowerShell session to pick up PATH changes, then select Check again.'
      : 'Finish and close the terminal, then select Check again.';
    const result: PythonCliInstallResult = {
      status: step.requiresFreshPowerShell ? 'needs-refresh' : 'started',
      stage: step.stage,
      message: `PowerShell is open for ${stageNames[step.stage]}. ${followUp}`,
    };
    this.pending = { step, result };
    return result;
  }

  private failed(step: PythonCliInstallStep, reason: string): PythonCliInstallResult {
    return {
      status: 'failed',
      stage: step.stage,
      message: `${reason}\n\nRetry setup or run this stage in PowerShell:\n${commandText(step)}`,
    };
  }
}
