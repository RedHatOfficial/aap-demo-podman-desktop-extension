import type { CommandExecutor } from './aap-demo-service';
import { readHostFile } from './host-file';

export async function readAoOpenAiKey(
  executor: CommandExecutor,
  keyFile: string,
  pathValue: string | undefined,
  environment: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  return environment.AO_LLM_API_KEY?.trim()
    || environment.OPENAI_API_KEY?.trim()
    || (await readHostFile(executor, keyFile, pathValue, environment))?.trim();
}
