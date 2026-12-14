import type { CommandExecutor } from './aap-demo-service';
import { readHostFile } from './host-file';
import { resolveHostCommand } from './host-command';
import * as os from 'node:os';
import * as path from 'node:path';

function pythonKeyPath(home: string, demoDir: string, xdgState: string, paths: typeof path.posix): string {
  const stateHome = xdgState.trim() ? xdgState : paths.join(home, '.local', 'state');
  const stateDir = demoDir || paths.join(stateHome, 'aap-demo');
  const root = stateDir === '~' ? home : stateDir.replace(/^~[/\\]/, () => home + paths.sep);
  return paths.join(root, 'addons', 'ao', 'llm-api-key');
}

export async function readAoOpenAiKey(
  executor: CommandExecutor,
  keyFile: string,
  pathValue: string | undefined,
  environment: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  const configuredKey = environment.AO_LLM_API_KEY?.trim()
    || environment.OPENAI_API_KEY?.trim()
    || (await readHostFile(executor, keyFile, pathValue, environment))?.trim();
  if (configuredKey) return configuredKey;

  let home = environment.HOME || os.homedir();
  let demoDir = environment.AAP_DEMO_DIR || '';
  let xdgState = environment.XDG_STATE_HOME || '';
  if (environment.FLATPAK_ID) {
    // Flatpak's XDG state directory belongs to the sandbox. Use the host CLI's environment.
    const host = resolveHostCommand('/bin/sh', pathValue, environment);
    if (!host.argsPrefix.includes('--host')) return undefined;
    const result = await executor.run(host.command, [
      ...host.argsPrefix, '-c', 'printf "%s\\0" "$HOME" "$AAP_DEMO_DIR" "$XDG_STATE_HOME"',
    ]);
    [home, demoDir, xdgState] = result.stdout.split('\0');
    if (!home || demoDir === undefined || xdgState === undefined) return undefined;
  }
  const pythonKeyFile = pythonKeyPath(home, demoDir, xdgState, environment.FLATPAK_ID ? path.posix : path);
  return (await readHostFile(executor, pythonKeyFile, pathValue, environment))?.trim();
}
