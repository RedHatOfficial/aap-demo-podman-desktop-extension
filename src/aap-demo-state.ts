import type { CommandExecutor } from './aap-demo-service';
import { resolveHostCommand } from './host-command';
import * as os from 'node:os';
import * as path from 'node:path';

/** Resolve the Python CLI's host-side add-on state directory. */
export async function resolvePythonAddonStateDirectory(
  executor: CommandExecutor,
  pathValue: string | undefined,
  environment: NodeJS.ProcessEnv,
  addon: string,
): Promise<string | undefined> {
  let home = environment.HOME || os.homedir();
  let demoDir = environment.AAP_DEMO_DIR || '';
  let xdgState = environment.XDG_STATE_HOME || '';
  if (environment.FLATPAK_ID) {
    const host = resolveHostCommand('/bin/sh', pathValue, environment);
    if (!host.argsPrefix.includes('--host')) return undefined;
    try {
      const result = await executor.run(host.command, [
        ...host.argsPrefix,
        '-c',
        'printf "%s\\0" "$HOME" "$AAP_DEMO_DIR" "$XDG_STATE_HOME"',
      ]);
      if (result.exitCode !== 0) return undefined;
      [home, demoDir, xdgState] = result.stdout.split('\0');
    } catch {
      return undefined;
    }
    if (!home || demoDir === undefined || xdgState === undefined) return undefined;
  }

  const paths = environment.FLATPAK_ID ? path.posix : path;
  const stateHome = xdgState.trim()
    ? expandHome(xdgState, home, paths)
    : paths.join(home, '.local', 'state');
  const stateDir = demoDir || paths.join(stateHome, 'aap-demo');
  const root = expandHome(stateDir, home, paths);
  return paths.join(root, 'addons', addon);
}

function expandHome(value: string, home: string, paths: typeof path.posix): string {
  if (value === '~') return home;
  return value.replace(/^~[/\\]/, () => home + paths.sep);
}
