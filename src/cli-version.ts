import * as path from 'node:path';
import type { CommandExecutor } from './aap-demo-service';
import { forwardHostEnvironment, resolveHostCommand } from './host-command';

const cliVersionPattern = /\bv?(\d+\.\d+\.\d+(?:(?:a|b|rc)\d+|-[0-9A-Za-z.-]+)?)\b/;

export function parseCliVersion(output: string): string {
  return output.match(cliVersionPattern)?.[1] ?? 'unknown';
}

export async function detectCliVersion(
  executor: CommandExecutor,
  cliPath: string,
  pathValue = process.env.PATH ?? '',
  environment: NodeJS.ProcessEnv = process.env,
  cliArgsPrefix: readonly string[] = [],
): Promise<string> {
  const command = environment.FLATPAK_ID
    ? resolveHostCommand(cliPath, pathValue, environment)
    : { command: cliPath, argsPrefix: [] };
  const hostArgsPrefix = environment.FLATPAK_ID && !path.isAbsolute(cliPath)
    ? forwardHostEnvironment(command.argsPrefix, { PATH: pathValue }, ['PATH'])
    : command.argsPrefix;
  const argsPrefix = [...hostArgsPrefix, ...cliArgsPrefix];
  for (const arg of ['--version', 'version']) {
    try {
      const result = await executor.run(command.command, [...argsPrefix, arg]);
      if (result.exitCode !== 0) continue;
      const version = parseCliVersion(`${result.stdout}\n${result.stderr}`);
      if (version !== 'unknown') return version;
    } catch {
      // Older shims and the packaged CLI may support different version commands.
    }
  }
  return 'unknown';
}
