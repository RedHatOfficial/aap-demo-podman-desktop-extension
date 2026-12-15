import { randomUUID } from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CommandExecutor } from './aap-demo-service';
import { resolveExecutablePath } from './executable-path';
import {
  inspectWindowsPythonCliTools,
  nextWindowsPythonCliStep,
  python313Args,
  type CommandProbe,
  type PythonCliInstallStage,
  type PythonCliInstallStep,
} from './python-cli-setup';
import { systemTerminalLauncher, type RuntimeTerminalLauncher, type TerminalLaunchSpec } from './runtime-installer';

const readWindowsPath = "[Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User')";
const stageNames: Record<PythonCliInstallStage, string> = {
  python313: 'Python 3.13',
  pipx: 'pipx',
  'aap-demo': 'the aap-demo CLI',
};

export interface PythonCliInstallResult {
  status: 'started' | 'needs-refresh' | 'complete' | 'failed';
  stage: PythonCliInstallStage;
  message: string;
  completionFile?: string;
}

function commandText(step: PythonCliInstallStep): string {
  return step.commands.map(({ command, args }) => [command, ...args].join(' ')).join('\n');
}

export function createPythonCliTerminalLaunchSpec(
  step: PythonCliInstallStep,
  completionFile = path.join(os.tmpdir(), `aap-demo-python-cli-${randomUUID()}.txt`),
): TerminalLaunchSpec {
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const refreshPath = `$env:Path = (${readWindowsPath}, $env:Path | Where-Object { $_ }) -join ';'`;
  const script = [
    "$ErrorActionPreference = 'Stop'",
    refreshPath,
    '$env:PYLAUNCHER_ALLOW_INSTALL = $null',
    'try {',
    ...step.commands.flatMap(({ command, args }) => [
      `  Write-Host ${quote([command, ...args].join(' '))}`,
      `  & ${[command, ...args].map(quote).join(' ')}`,
      "  if (-not $? -or $LASTEXITCODE -ne 0) { throw \"Command failed with exit code $LASTEXITCODE\" }",
      `  ${refreshPath}`,
    ]),
    `  [System.IO.File]::WriteAllText(${quote(completionFile)}, 'complete')`,
    '} catch {',
    `  [System.IO.File]::WriteAllText(${quote(completionFile)}, ('failed:' + $_.Exception.Message))`,
    '  Write-Host ("Setup failed: " + $_.Exception.Message)',
    "  Read-Host 'Setup failed. Press Enter to close this terminal'",
    '  exit 1',
    '}',
    "Read-Host 'Python and aap-demo setup finished. Press Enter to close this terminal'",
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

  const py = resolveExecutablePath('py', updatedPath) ?? 'py';
  const commands = [
    [py, ...python313Args, '-m', 'pipx'],
  ];
  for (const [command, ...prefix] of commands) {
    try {
      const result = await executor.run(command, [...prefix, 'environment', '--value', 'PIPX_BIN_DIR'], {
        env: {
          ...process.env, PATH: updatedPath, PYTHONUTF8: '1',
          PYLAUNCHER_ALLOW_INSTALL: undefined,
        },
        timeout: 5_000,
      });
      const pipxBin = result.stdout.trim();
      if (result.exitCode === 0 && path.win32.isAbsolute(pipxBin) && !/[;\r\n]/.test(pipxBin)) {
        // Keep registered system command paths first so pipx's user bin cannot shadow them.
        return appendWindowsPath(updatedPath, pipxBin);
      }
    } catch {
      // Try the Python module if pipx could not be invoked directly.
    }
  }
  return updatedPath;
}

/** Resolve the pipx venv's signed Python executable and verify its module entry point. */
export async function resolveWindowsPipxAapDemoPython(
  executor: CommandExecutor,
  basePath: string,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  const py = resolveExecutablePath('py', basePath) ?? 'py';
  const options = {
    env: {
      ...environment,
      PATH: basePath,
      PYTHONUTF8: '1',
      PYLAUNCHER_ALLOW_INSTALL: undefined,
    },
    timeout: 10_000,
  };
  try {
    const result = await executor.run(py, [
      ...python313Args, '-m', 'pipx', 'environment', '--value', 'PIPX_LOCAL_VENVS',
    ], options);
    const venvs = result.stdout.trim();
    if (result.exitCode !== 0 || !path.win32.isAbsolute(venvs) || /[;\r\n]/.test(venvs)) return undefined;

    const pythonPath = resolveExecutablePath(
      path.win32.join(venvs, 'aap-demo', 'Scripts', 'python.exe'),
      basePath,
    );
    if (!pythonPath) return undefined;

    const version = await executor.run(pythonPath, ['-m', 'aap_demo', 'version'], options);
    return version.exitCode === 0 ? pythonPath : undefined;
  } catch {
    return undefined;
  }
}

function appendWindowsPath(first: string, second: string): string {
  return [...new Set([first, second].flatMap(value => value.split(';')).filter(Boolean))].join(';');
}

export class PythonCliInstaller {
  constructor(
    private readonly probe: CommandProbe,
    private readonly launcher: RuntimeTerminalLauncher = systemTerminalLauncher,
    private readonly configuredCliPath = 'aap-demo',
    private readonly verifyCliReady?: () => Promise<boolean>,
  ) {}

  async run(): Promise<PythonCliInstallResult> {
    const state = await inspectWindowsPythonCliTools(this.probe, this.configuredCliPath);
    const cliReady = state.aapDemo && (this.verifyCliReady ? await this.verifyCliReady() : true);
    const step = cliReady ? undefined : nextWindowsPythonCliStep({ ...state, aapDemo: false });
    if (!step) return { status: 'complete', stage: 'aap-demo', message: 'The aap-demo CLI is ready.' };

    if (step.commands.some(({ command }) => command === 'winget') && !await this.probe('winget', ['--version'])) {
      return this.failed(step, 'WinGet is unavailable. Install App Installer from the Microsoft Store, or install Python 3.13 from python.org. Then retry setup.');
    }

    const completionFile = path.join(os.tmpdir(), `aap-demo-python-cli-${randomUUID()}.txt`);
    try {
      await this.launcher.launch(createPythonCliTerminalLaunchSpec(step, completionFile));
    } catch {
      return this.failed(step, 'Could not open Windows Terminal. Open PowerShell to finish the commands below manually.');
    }

    return {
      status: 'started',
      stage: step.stage,
      completionFile,
      message: `PowerShell is installing ${stageNames[step.stage]} and any remaining setup components. Leave it open while setup runs; this dashboard will refresh when it finishes.`,
    };
  }

  private failed(step: PythonCliInstallStep, reason: string): PythonCliInstallResult {
    return {
      status: 'failed',
      stage: step.stage,
      message: `${reason}\n\nRun these commands in PowerShell:\n${commandText(step)}`,
    };
  }
}
