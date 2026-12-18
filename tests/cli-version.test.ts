import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { CommandResult, CommandRunnerOptions } from '../src/command-runner';
import { detectCliVersion, parseCliVersion } from '../src/cli-version';
import type { CommandExecutor } from '../src/aap-demo-service';

const temporaryRoots: string[] = [];
const linuxIt = process.platform === 'linux' ? it : it.skip;

function createExecutable(name: string): { directory: string; executable: string } {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-version-'));
  const executable = path.join(directory, name);
  writeFileSync(executable, '#!/bin/sh\n');
  chmodSync(executable, 0o755);
  temporaryRoots.push(directory);
  return { directory, executable };
}

class VersionExecutor implements CommandExecutor {
  public readonly calls: Array<{
    command: string;
    args: readonly string[];
    options?: CommandRunnerOptions;
  }> = [];

  constructor(private readonly result: CommandResult | Error | ((args: readonly string[]) => CommandResult)) {}

  async run(
    command: string,
    args: readonly string[] = [],
    options?: CommandRunnerOptions,
  ): Promise<CommandResult> {
    this.calls.push({ command, args, ...(options ? { options } : {}) });
    if (this.result instanceof Error) throw this.result;
    return typeof this.result === 'function' ? this.result(args) : this.result;
  }
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('parseCliVersion', () => {
  it('extracts a semantic version from the CLI banner', () => {
    expect(parseCliVersion('aap-demo 1.0.48\n  built: 2026-10-01')).toBe('1.0.48');
  });

  it('removes a leading v from a version string', () => {
    expect(parseCliVersion('aap-demo v1.2.3')).toBe('1.2.3');
  });

  it('preserves the PEP 440 prerelease suffix in the published CLI banner', () => {
    expect(parseCliVersion('aap-demo 2.0.0rc4')).toBe('2.0.0rc4');
  });

  it('returns unknown when no semantic version is reported', () => {
    expect(parseCliVersion('aap-demo development build')).toBe('unknown');
  });
});

describe('detectCliVersion', () => {
  it('runs the configured CLI with --version', async () => {
    const executor = new VersionExecutor({
      exitCode: 0,
      stdout: 'aap-demo 1.0.48\n',
      stderr: '',
    });

    await expect(detectCliVersion(executor, '/custom/aap-demo')).resolves.toBe('1.0.48');
    expect(executor.calls).toEqual([{ command: '/custom/aap-demo', args: ['--version'] }]);
  });

  it('does not prevent extension activation when version detection fails', async () => {
    const executor = new VersionExecutor(new Error('not found'));

    await expect(detectCliVersion(executor, 'aap-demo')).resolves.toBe('unknown');
  });

  it('falls back to the published version subcommand on the same configured executable', async () => {
    const executor = new VersionExecutor(args => args.at(-1) === '--version'
      ? { exitCode: 2, stdout: '', stderr: 'invalid --version' }
      : { exitCode: 0, stdout: 'aap-demo 2.0.0rc4', stderr: '' });
    await expect(detectCliVersion(executor, '/custom/aap-demo')).resolves.toBe('2.0.0rc4');
    expect(executor.calls).toEqual([
      { command: '/custom/aap-demo', args: ['--version'] },
      { command: '/custom/aap-demo', args: ['version'] },
    ]);
  });

  it('does not interpret version-like diagnostics from a failed command as the installed version', async () => {
    const executor = new VersionExecutor({ exitCode: 2, stdout: '', stderr: 'Try CLI version 2.0.0' });
    await expect(detectCliVersion(executor, '/custom/aap-demo')).resolves.toBe('unknown');
    expect(executor.calls.map(call => call.args)).toEqual([['--version'], ['version']]);
  });

  linuxIt('detects the CLI version through the host when Podman Desktop is sandboxed as a Flatpak', async () => {
    const { directory, executable } = createExecutable('flatpak-spawn');
    const executor = new VersionExecutor({
      exitCode: 0,
      stdout: 'aap-demo 1.0.48\n',
      stderr: '',
    });

    await expect(detectCliVersion(
      executor,
      '/home/test/.local/bin/aap-demo',
      directory,
      { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' },
    )).resolves.toBe('1.0.48');

    expect(executor.calls).toEqual([{
      command: executable,
      args: ['--host', '/home/test/.local/bin/aap-demo', '--version'],
    }]);
  });

  linuxIt('forwards PATH when resolving a bare CLI name through the Flatpak host shell', async () => {
    const { directory, executable } = createExecutable('flatpak-spawn');
    const executor = new VersionExecutor({
      exitCode: 0,
      stdout: 'aap-demo 1.0.48\n',
      stderr: '',
    });

    await expect(detectCliVersion(
      executor,
      'aap-demo',
      directory,
      { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' },
    )).resolves.toBe('1.0.48');

    expect(executor.calls).toEqual([{
      command: executable,
      args: [
        `--env=PATH=${directory}`,
        '--host',
        '/bin/sh',
        '-c',
        'exec "$@"',
        'aap-demo-host-command',
        'aap-demo',
        '--version',
      ],
    }]);
  });

  linuxIt('uses the same Flatpak host dispatch for the version fallback', async () => {
    const { directory, executable } = createExecutable('flatpak-spawn');
    const executor = new VersionExecutor(args => args.at(-1) === '--version'
      ? { exitCode: 2, stdout: '', stderr: 'invalid --version' }
      : { exitCode: 0, stdout: 'aap-demo 2.0.0rc4', stderr: '' });
    await expect(detectCliVersion(
      executor, 'aap-demo', directory, { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' },
    )).resolves.toBe('2.0.0rc4');
    expect(executor.calls.map(call => call.command)).toEqual([executable, executable]);
    expect(executor.calls[1].args).toEqual([
      `--env=PATH=${directory}`, '--host', '/bin/sh', '-c', 'exec "$@"',
      'aap-demo-host-command', 'aap-demo', 'version',
    ]);
  });
});
