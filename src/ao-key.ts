import type { CommandExecutor } from './aap-demo-service';
import { resolvePythonAddonStateDirectory } from './aap-demo-state';
import { readHostFile } from './host-file';
import * as path from 'node:path';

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

  const addonDir = await resolvePythonAddonStateDirectory(executor, pathValue, environment, 'ao');
  if (!addonDir) return undefined;
  const paths = environment.FLATPAK_ID ? path.posix : path;
  const pythonKeyFile = paths.join(addonDir, 'llm-api-key');
  return (await readHostFile(executor, pythonKeyFile, pathValue, environment))?.trim();
}
