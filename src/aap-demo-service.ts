import type {
  CommandResult,
  CommandRunnerOptions,
} from './command-runner';
import { forwardHostEnvironment, resolveHostCommand } from './host-command';
import { cleanTerminalOutput } from './terminal-output';

export type AapDemoAction = 'create' | 'start' | 'deploy' | 'stop' | 'destroy' | 'status' | 'idle' | 'diagnose' | 'repair' | 'trust-ca' | 'update';
export type AddonAction = 'enable' | 'disable';

const CACHE_BYPASS_ACTIONS = new Set<AapDemoAction>([
  'create',
  'start',
  'deploy',
  'stop',
  'destroy',
  'idle',
]);

export interface AapDemoSettings {
  cpus?: number;
  environment?: NodeJS.ProcessEnv;
  pullSecretPath?: string;
  skipCache?: boolean;
  memory?: number;
  pathValue?: string;
}

export interface CommandExecutor {
  run(
    command: string,
    args?: readonly string[],
    options?: CommandRunnerOptions,
  ): Promise<CommandResult>;
}

export type CliPathResolver = string | (() => string);

function helpListsTrustCa(help: string): boolean {
  // argparse prints subcommand choices after the program name and optional flags.
  const usage = help.match(/^usage:[^\n]*(?:\n[ \t]+[^\n]*)*/im)?.[0];
  const positionalUsage = usage?.replace(/\[[^\]]*\]/g, '');
  const commands = positionalUsage?.match(/^usage:\s+\S+\s+\{([\w,-]+)\}/i)?.[1];
  if (commands?.split(',').includes('trust-ca')) return true;

  let inCommandList = false;
  for (const line of help.split('\n')) {
    if (/^\S/.test(line)) {
      inCommandList = /^(?:cluster|(?:available )?(?:sub)?commands|positional arguments):?$/i.test(line.trim());
    } else if (inCommandList) {
      if (/^[ \t]+trust-ca(?:$|\t+\S| {2,}\S)/.test(line)) return true;
      const choices = line.match(/^[ \t]+\{([\w,-]+)\}(?:\s|$)/)?.[1];
      if (choices?.split(',').includes('trust-ca')) return true;
    }
  }
  return false;
}

export class AapDemoService {
  private readonly cliPathResolver: () => string;

  constructor(
    private readonly executor: CommandExecutor,
    cliPath: CliPathResolver = 'aap-demo',
    private readonly settings: AapDemoSettings = {},
  ) {
    this.cliPathResolver = typeof cliPath === 'function'
      ? () => cliPath().trim() || 'aap-demo'
      : () => cliPath.trim() || 'aap-demo';
  }

  async supportsTrustCa(): Promise<boolean> {
    try {
      const options = this.withSettings({ timeout: 10_000 });
      const host = this.resolveCliCommand(options.env);
      const result = await this.executor.run(host.command, [...host.argsPrefix, '--help'], options);
      const help = cleanTerminalOutput(`${result.stdout}\n${result.stderr}`.replace(/\r\n/g, '\n'));
      return result.exitCode === 0 && helpListsTrustCa(help);
    } catch {
      return false;
    }
  }

  async run(
    action: AapDemoAction,
    idleState?: boolean,
    options?: CommandRunnerOptions,
  ): Promise<CommandResult> {
    const args = action === 'idle'
      ? ['idle', String(idleState ?? true)]
      : [action];
    const optionsWithSettings = this.withSettings(
      options,
      action !== 'trust-ca' && action !== 'repair',
      CACHE_BYPASS_ACTIONS.has(action),
    );
    const command = this.resolveCliCommand(optionsWithSettings?.env);

    return this.executor.run(
      command.command,
      [...command.argsPrefix, ...args],
      optionsWithSettings,
    );
  }

  async runAddon(
    action: AddonAction,
    addon: string,
    options?: CommandRunnerOptions,
  ): Promise<CommandResult> {
    const optionsWithSettings = this.withSettings(options, true, true);
    const command = this.resolveCliCommand(optionsWithSettings?.env);
    const addonArgs = [action, addon];
    if (command.argsPrefix.includes('--host') && optionsWithSettings?.env?.AO_LLM_API_KEY) {
      const { AO_LLM_API_KEY, ...environment } = optionsWithSettings.env;
      const hostIndex = command.argsPrefix.indexOf('--host');
      return this.executor.run(
        command.command,
        [
          ...command.argsPrefix.slice(0, hostIndex),
          '--host',
          '/bin/sh',
          '-c',
          'IFS= read -r AO_LLM_API_KEY && export AO_LLM_API_KEY && exec "$@"',
          'aap-demo-openai-key',
          ...command.argsPrefix.slice(hostIndex + 1),
          ...addonArgs,
        ],
        { ...optionsWithSettings, env: environment, input: `${AO_LLM_API_KEY}\n` },
      );
    }
    return this.executor.run(
      command.command,
      [...command.argsPrefix, ...addonArgs],
      optionsWithSettings,
    );
  }

  private resolveCliCommand(env?: NodeJS.ProcessEnv): ReturnType<typeof resolveHostCommand> {
    const cliPath = this.cliPathResolver();
    const environment = this.settings.environment ?? process.env;
    if (!environment.FLATPAK_ID) {
      return { command: cliPath, argsPrefix: [] };
    }

    const command = resolveHostCommand(
      cliPath,
      this.settings.pathValue,
      environment,
    );
    if (!command.argsPrefix.includes('--host')) {
      throw new Error('Cannot run aap-demo on the host. Install or restore flatpak-spawn and try again.');
    }
    return {
      command: command.command,
      argsPrefix: this.withFlatpakHostEnvironment(command.argsPrefix, env),
    };
  }

  private withFlatpakHostEnvironment(
    argsPrefix: string[],
    env: NodeJS.ProcessEnv = {},
  ): string[] {
    const hostEnvironmentKeys = [
      'QUIET',
      'AAP_DEMO_TRUST_CA',
      'PYTHONIOENCODING',
      'PYTHONUTF8',
      'AAP_DEMO_PULL_SECRET',
      'CRC_CPUS',
      'CRC_MEMORY',
      'AAP_DEMO_SKIP_CACHE',
      'PATH',
      'AO_LLM_PROVIDER',
      'AO_LLM_MODEL',
      'AO_LLM_BASE_URL',
      'AO_LLM_API_KEY_FILE',
      'GALAXY_TOKEN_FILE',
    ];
    return forwardHostEnvironment(argsPrefix, env, hostEnvironmentKeys);
  }

  private withSettings(
    options?: CommandRunnerOptions,
    skipInteractiveTrustSetup = true,
    skipCache = false,
  ): CommandRunnerOptions {
    const configuredEnvironment: NodeJS.ProcessEnv = {
      ...(options?.env ?? process.env),
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
      QUIET: 'true',
    };
    // An explicit unset also survives the Windows shim's parent-environment merge.
    for (const key of Object.keys(configuredEnvironment)) {
      if (key.toUpperCase() === 'PULL_SECRET_PATH') delete configuredEnvironment[key];
    }
    configuredEnvironment.PULL_SECRET_PATH = undefined;
    if (skipInteractiveTrustSetup) {
      configuredEnvironment.AAP_DEMO_TRUST_CA = 'false';
    }
    if (this.settings.pullSecretPath) {
      configuredEnvironment.AAP_DEMO_PULL_SECRET = this.settings.pullSecretPath;
    }
    if (this.settings.cpus) {
      configuredEnvironment.CRC_CPUS = String(this.settings.cpus);
    }
    if (this.settings.memory) {
      configuredEnvironment.CRC_MEMORY = String(this.settings.memory);
    }
    if (this.settings.skipCache && skipCache) {
      configuredEnvironment.AAP_DEMO_SKIP_CACHE = 'true';
    }
    if (this.settings.pathValue) {
      configuredEnvironment.PATH = this.settings.pathValue;
    }

    return {
      ...options,
      env: configuredEnvironment,
    };
  }
}
