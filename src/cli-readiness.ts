import type { CommandExecutor } from './aap-demo-service';
import { resolveExecutablePath } from './executable-path';
import { forwardHostEnvironment, resolveHostCommand } from './host-command';
import { resolveWindowsPipxAapDemoPython } from './python-cli-installer';
import { inspectWindowsPythonCliTools, pipxInstallGuidance, type CommandProbe, type PythonCliToolState } from './python-cli-setup';

export interface PythonCliReadiness {
  aapDemo: boolean;
  pipx: boolean;
  pipxManagedAapDemo: boolean;
  windows?: PythonCliToolState;
  cliCommand?: string;
  cliArgsPrefix?: string[];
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
    const cliCommand = configuredPath === 'aap-demo' && windows.pipxManagedAapDemo
      ? await resolveWindowsPipxAapDemoPython(executor, pathValue, environment)
      : configuredPath === 'aap-demo' ? undefined : windows.aapDemo ? configuredPath : undefined;
    const aapDemo = Boolean(cliCommand);
    return {
      aapDemo,
      pipx: windows.pipx,
      pipxManagedAapDemo: windows.pipxManagedAapDemo,
      windows,
      ...(cliCommand ? {
        cliCommand,
        ...(configuredPath === 'aap-demo' ? { cliArgsPrefix: ['-m', 'aap_demo'] } : {}),
      } : {}),
      installGuidance: [],
    };
  }

  const pipx = await probe('pipx', ['--version']);
  const pipxManagedAapDemo = configuredPath === 'aap-demo'
    && pipx
    && await probe('pipx', ['runpip', 'aap-demo', 'show', 'aap-demo']);
  const cliInvokable = await canInvokeCli(configuredPath, pathValue, environment, platform, executor);
  // Any invokable CLI (old install.sh, pip, pipx) is usable; the pipx check only decides
  // whether Update is offered.
  return {
    aapDemo: cliInvokable,
    pipx,
    pipxManagedAapDemo: Boolean(pipxManagedAapDemo),
    installGuidance: pipx ? [] : pipxInstallGuidance(platform),
  };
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
