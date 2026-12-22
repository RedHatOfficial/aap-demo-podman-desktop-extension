import type {
  CommandResult,
  CommandRunnerOptions,
} from './command-runner';
import { augmentWindowsGitBashPath } from './executable-path';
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
  /** Path of a valid pull secret discovered by the extension; used when pullSecretPath is not configured. */
  resolvedPullSecretPath?: string;
  skipCache?: boolean;
  memory?: number;
  pathValue?: string;
  cliArgsPrefix?: string[];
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

  async supportsAutoAttachSubscription(): Promise<boolean> {
    try {
      const options = this.withSettings({ timeout: 10_000 });
      const host = this.resolveCliCommand(options.env);
      const result = await this.executor.run(
        host.command,
        [...host.argsPrefix, 'deploy', '--help'],
        options,
      );
      const help = cleanTerminalOutput(`${result.stdout}\n${result.stderr}`).replace(/\r\n/g, '\n');
      return result.exitCode === 0 && /(?:^|\s)--auto-attach-subscription(?:\s|$)/m.test(help);
    } catch {
      return false;
    }
  }

  async runDeployWithAutoAttachSubscription(options?: CommandRunnerOptions): Promise<CommandResult> {
    // Keep aap-demo's configured trust.install_ca setting on Windows deploys so
    // it refreshes the ingress CA file before the extension attaches a license.
    const optionsWithSettings = this.withSettings(options, !this.isWindowsHost(), true);
    const host = this.resolveCliCommand(optionsWithSettings.env);
    return this.executor.run(
      host.command,
      [...host.argsPrefix, 'deploy', '--auto-attach-subscription'],
      optionsWithSettings,
    );
  }

  async saveRedHatSubscriptionLogin(
    username: string,
    password: string,
    options?: CommandRunnerOptions,
  ): Promise<CommandResult> {
    const optionsWithSettings = this.withSettings({
      ...options,
      input: JSON.stringify({
        subscriptions_username: username.trim(),
        subscriptions_password: password,
      }),
    });
    const host = this.resolveCliCommand(optionsWithSettings.env);
    return this.executor.run(
      host.command,
      [...host.argsPrefix, 'config', 'secrets', 'set', 'redhat-subscription-login'],
      optionsWithSettings,
    );
  }

  async hasSavedRedHatSubscriptionLogin(): Promise<boolean> {
    try {
      const options = this.withSettings({ timeout: 10_000 });
      const host = this.resolveCliCommand(options.env);
      const result = await this.executor.run(
        host.command,
        [...host.argsPrefix, '--output', 'json', 'config', 'secrets', 'list'],
        options,
      );
      if (result.exitCode !== 0) return false;
      const entries: unknown = JSON.parse(result.stdout);
      return Array.isArray(entries) && entries.some(entry => (
        entry && typeof entry === 'object' && 'name' in entry && entry.name === 'redhat-subscription-login'
      ));
    } catch {
      return false;
    }
  }

  async run(
    action: AapDemoAction,
    idleState?: boolean,
    options?: CommandRunnerOptions,
    forceFresh = false,
  ): Promise<CommandResult> {
    const args = action === 'idle'
      ? ['idle', String(idleState ?? true)]
      : [action];
    const windowsDeploy = this.isWindowsHost() && action === 'deploy';
    const optionsWithSettings = this.withSettings(
      options,
      !windowsDeploy && action !== 'trust-ca' && action !== 'repair',
      forceFresh || CACHE_BYPASS_ACTIONS.has(action),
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
    if (this.isWindowsHost() && optionsWithSettings.env) {
      optionsWithSettings.env.PATH = augmentWindowsGitBashPath(optionsWithSettings.env.PATH ?? '');
    }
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

  async listAvailableAddons(options?: CommandRunnerOptions): Promise<CommandResult> {
    const optionsWithSettings = this.withSettings(options);
    const command = this.resolveCliCommand(optionsWithSettings.env);
    return this.executor.run(
      command.command,
      [...command.argsPrefix, 'enable', '--output', 'json'],
      optionsWithSettings,
    );
  }

  async listEnabledAddons(options?: CommandRunnerOptions): Promise<CommandResult> {
    const optionsWithSettings = this.withSettings(options);
    const command = this.resolveCliCommand(optionsWithSettings.env);
    return this.executor.run(
      command.command,
      [...command.argsPrefix, '--output', 'json', 'config', 'get', 'addons.enabled'],
      optionsWithSettings,
    );
  }

  private resolveCliCommand(env?: NodeJS.ProcessEnv): ReturnType<typeof resolveHostCommand> {
    const cliPath = this.cliPathResolver();
    const environment = this.settings.environment ?? process.env;
    if (!environment.FLATPAK_ID) {
      return { command: cliPath, argsPrefix: this.settings.cliArgsPrefix ?? [] };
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

  private isWindowsHost(): boolean {
    const environment = this.settings.environment ?? process.env;
    return process.platform === 'win32' && !environment.FLATPAK_ID;
  }

  private withFlatpakHostEnvironment(
    argsPrefix: string[],
    env: NodeJS.ProcessEnv = {},
  ): string[] {
    const hostEnvironmentKeys = [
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
    };
    for (const key of Object.keys(configuredEnvironment)) {
      const normalizedKey = key.toUpperCase();
      if (normalizedKey === 'PULL_SECRET_PATH' || normalizedKey === 'QUIET') {
        delete configuredEnvironment[key];
      }
    }
    configuredEnvironment.QUIET = undefined;
    configuredEnvironment.PULL_SECRET_PATH = undefined;
    if (skipInteractiveTrustSetup) {
      configuredEnvironment.AAP_DEMO_TRUST_CA = 'false';
    }
    const pullSecret = this.settings.pullSecretPath?.trim() || this.settings.resolvedPullSecretPath;
    if (pullSecret) {
      configuredEnvironment.AAP_DEMO_PULL_SECRET = pullSecret;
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
