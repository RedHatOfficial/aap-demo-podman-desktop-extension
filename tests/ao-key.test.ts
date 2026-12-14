import { describe, expect, it } from 'vitest';
import { chmodSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CommandResult } from '../src/command-runner';
import { readAoOpenAiKey } from '../src/ao-key';

describe('readAoOpenAiKey', () => {
  it('reads the configured key file on the Flatpak host without passing the key in argv', async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-ao-key-'));
    const flatpakSpawn = path.join(directory, 'flatpak-spawn');
    writeFileSync(flatpakSpawn, '#!/bin/sh\n');
    chmodSync(flatpakSpawn, 0o755);
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const executor = {
      async run(command: string, args: readonly string[]): Promise<CommandResult> {
        calls.push({ command, args });
        return { exitCode: 0, stdout: 'fixture-value\n', stderr: '' };
      },
    };

    await expect(readAoOpenAiKey(
      executor,
      '/home/test/.aap-demo/ao/llm-api-key',
      directory,
      { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' },
    )).resolves.toBe('fixture-value');

    expect(calls[0]).toEqual({
      command: flatpakSpawn,
      args: expect.arrayContaining(['--host', '/bin/sh', '/home/test/.aap-demo/ao/llm-api-key']),
    });
    rmSync(directory, { recursive: true, force: true });
  });

  it('accepts the Python API key or the existing OpenAI environment variable', async () => {
    const executor = { run: async () => { throw new Error('Unexpected file read'); } };
    await expect(readAoOpenAiKey(executor, '', '', { AO_LLM_API_KEY: 'python', OPENAI_API_KEY: 'legacy' }))
      .resolves.toBe('python');
    await expect(readAoOpenAiKey(executor, '', '', { OPENAI_API_KEY: 'legacy' })).resolves.toBe('legacy');
  });
});
