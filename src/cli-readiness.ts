import type { CommandExecutor } from './aap-demo-service';
import { resolveExecutablePath } from './executable-path';
import { forwardHostEnvironment, resolveHostCommand } from './host-command';
import { inspectWindowsPythonCliTools, pipxInstallGuidance, type CommandProbe, type PythonCliToolState } from './python-cli-setup';

export interface PythonCliReadiness {
  aapDemo: boolean;
  pipx: boolean;
  windows?: PythonCliToolState;
  installGuidance: string[];
}

export function createPythonCliCommandProbe(
  pathValue: string,
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  executor: CommandExecutor,
): CommandProbe {
  const probeEnv: NodeJS.ProcessEnv = { ...environment, PATH: pathValue, PYTHONUTF8: '1' };
  if (platform === 'win32') {
    probeEnv.PYTHON_MANAGER_AUTOMATIC_INSTALL = 'false';
    probeEnv.PYLAUNCHER_ALLOW_INSTALL = undefined;
  }
  return async (command, args) => {
    if (environment.FLATPAK_ID && !resolveExecutablePath('flatpak-spawn', pathValue, { platform })) {
      return false;
    }
    const host = resolveHostCommand(command, pathValue, environment, platform);
    try {
      const result = await executor.run(host.command, [
        ...forwardHostEnvironment(host.argsPrefix, { PATH: pathValue }, ['PATH']),
        ...args,
      ], { env: probeEnv, timeout: 10_000 });
      return result.exitCode === 0;
    } catch {
      return false;
    }
  };
}

/** Read-only tool probes; installers belong to explicit maintenance actions. */
export async function inspectPythonCliReadiness(
  configuredPath: string,
  pathValue: string,
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  executor: CommandExecutor,
): Promise<PythonCliReadiness> {
  const probe = createPythonCliCommandProbe(pathValue, environment, platform, executor);
  if (platform === 'win32') {
    const windows = await inspectWindowsPythonCliTools(probe, configuredPath);
    return { aapDemo: windows.aapDemo, pipx: windows.pipx, windows, installGuidance: [] };
  }

  const pipx = await probe('pipx', ['--version']);
  const aapDemo = await canInvokeCli(configuredPath, pathValue, environment, platform, executor);
  return { aapDemo, pipx, installGuidance: pipx ? [] : pipxInstallGuidance(platform) };
}

export function shouldAutomaticallyInstallCli(options: {
  action: string;
  configuredPath: string;
  flatpakId?: string;
  pipxAvailable: boolean;
  repairAlreadyAttempted: boolean;
}): boolean {
  return options.action === 'status'
    && options.configuredPath === 'aap-demo'
    && Boolean(options.flatpakId)
    && options.pipxAvailable
    && !options.repairAlreadyAttempted;
}

export function missingCliMessage(configuredPath: string): string {
  return [
    `The aap-demo CLI could not be found at "${configuredPath}".`,
    'Open the AAP Demo dashboard and select Install aap-demo, or set aap-demo.cliPath to the installed executable.',
  ].join(' ');
}

export async function canInvokeCli(
  configuredPath: string,
  pathValue = process.env.PATH ?? '',
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  executor?: CommandExecutor,
): Promise<boolean> {
  if (platform !== 'win32' && environment.FLATPAK_ID) {
    const flatpakSpawn = resolveExecutablePath('flatpak-spawn', pathValue, { platform });
    if (!flatpakSpawn || !executor) return false;

    try {
      const hostArguments = forwardHostEnvironment(['--host'], { PATH: pathValue }, ['PATH']);
      await executor.run(flatpakSpawn, [
        ...hostArguments,
        'sh',
        '-c',
        'command -v "$1" >/dev/null 2>&1',
        'aap-demo-cli-check',
        configuredPath,
      ]);
      return true;
    } catch {
      return false;
    }
  }

  return Boolean(resolveExecutablePath(configuredPath, pathValue, { platform }));
}
