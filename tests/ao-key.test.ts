import { describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CommandResult } from '../src/command-runner';
import { readAoOpenAiKey } from '../src/ao-key';

describe('readAoOpenAiKey', () => {
  it.each(['default', 'xdg', 'override'])('reuses the Python-managed AO key with %s state', async mode => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-ao-state-'));
    const env: NodeJS.ProcessEnv = { HOME: home };
    if (mode === 'xdg') env.XDG_STATE_HOME = path.join(home, 'xdg');
    if (mode === 'override') env.AAP_DEMO_DIR = '~/override';
    const state = mode === 'override' ? path.join(home, 'override')
      : path.join(env.XDG_STATE_HOME || path.join(home, '.local', 'state'), 'aap-demo');
    const ao = path.join(state, 'addons', 'ao');
    try {
      mkdirSync(ao, { recursive: true });
      writeFileSync(path.join(ao, 'llm-api-key'), 'python-saved\n');
      const executor = { run: async () => { throw new Error('Unexpected native process'); } };
      await expect(readAoOpenAiKey(executor, path.join(home, 'missing'), '', env)).resolves.toBe('python-saved');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it.each(['/host/state', '/host/state '])('uses the literal Python state directory "%s" from the Flatpak host', async state => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-ao-host-'));
    const bridge = path.join(directory, 'flatpak-spawn');
    writeFileSync(bridge, '');
    chmodSync(bridge, 0o755);
    const calls: string[][] = [];
    const executor = { run: async (command: string, args: readonly string[] = []) => {
      expect(command).toBe(bridge);
      calls.push([...args]);
      const stdout = args.includes(state + '/aap-demo/addons/ao/llm-api-key') ? 'saved-key'
        : args.some(arg => arg.includes('XDG_STATE_HOME')) ? '/home/test\0\0' + state + '\0' : '';
      return { exitCode: 0, stdout, stderr: '' };
    } };
    try {
      await expect(readAoOpenAiKey(executor, '/missing', directory, {
        FLATPAK_ID: 'PodmanDesktop', XDG_STATE_HOME: '/sandbox/state',
      })).resolves.toBe('saved-key');
      expect(calls.every(args => args.includes('--host') && !args.join(' ').includes('saved-key'))).toBe(true);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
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
