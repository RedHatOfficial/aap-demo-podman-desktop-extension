import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CommandRunner, windowsCommandArguments } from '../src/command-runner';
import { AapDemoService } from '../src/aap-demo-service';

const temporaryRoots: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('CommandRunner', () => {
  it('captures stdout and stderr from a successful command', async () => {
    const runner = new CommandRunner();

    const result = await runner.run(process.execPath, [
      '-e',
      "const fs = require('node:fs'); fs.writeSync(1, 'ready'); fs.writeSync(2, 'notice');",
    ]);

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'ready',
      stderr: 'notice',
    });
  });

  it('rejects with the captured output when a command exits unsuccessfully', async () => {
    const runner = new CommandRunner();

    await expect(
      runner.run(process.execPath, [
        '-e',
        "const fs = require('node:fs'); fs.writeSync(2, 'failed'); process.exitCode = 7;",
      ]),
    ).rejects.toMatchObject({
      exitCode: 7,
      stderr: 'failed',
    });
  });

  it('rejects an empty command before spawning a process', async () => {
    const runner = new CommandRunner();

    await expect(runner.run('')).rejects.toThrow('Cannot execute an empty command');
  });

  it('rejects dynamic shell execution', async () => {
    const runner = new CommandRunner();
    await expect(runner.run(process.execPath, [], { shell: true })).rejects.toThrow(
      'Shell execution is not supported for dynamic commands',
    );
  });

  it('passes Windows shim commands and their arguments through the PowerShell shim', () => {
    expect(
      windowsCommandArguments(
        'C:\\Program Files\\aap-demo.cmd',
        ['status', 'two words'],
        'C:\\extension\\scripts\\run-cmd-shim.ps1',
      ),
    ).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      'C:\\extension\\scripts\\run-cmd-shim.ps1',
      'C:\\Program Files\\aap-demo.cmd',
      'status',
      'two words',
    ]);
  });

  it.runIf(process.platform === 'win32')('runs Windows command shims through the shell', async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-cmd-'));
    temporaryRoots.push(directory);
    const command = path.join(directory, 'aap-demo.cmd');
    writeFileSync(command, '@echo off\r\necho shim-ok\r\n');

    const result = await new CommandRunner().run(command, ['status']);

    expect(result.stdout.trim()).toBe('shim-ok');
  }, 15_000);

  it.runIf(process.platform === 'win32')('removes the inherited Bash pull-secret name from a Windows CLI shim', async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-pull-env-'));
    temporaryRoots.push(directory);
    const command = path.join(directory, 'aap-demo.cmd');
    writeFileSync(command, '@echo off\r\nif defined PULL_SECRET_PATH echo obsolete\r\necho %AAP_DEMO_PULL_SECRET%\r\n');
    vi.stubEnv('Pull_Secret_Path', 'old-file');
    const service = new AapDemoService(new CommandRunner(), command, { pullSecretPath: 'configured-file' });
    expect((await service.run('status')).stdout.trim()).toBe('configured-file');
  });

  it('streams output chunks while the command is running', async () => {
    const runner = new CommandRunner();
    const stdout: string[] = [];
    const stderr: string[] = [];

    await runner.run(
      process.execPath,
      ['-e', "const fs = require('node:fs'); fs.writeSync(1, 'out'); fs.writeSync(2, 'err');"],
      {
        onStdout: chunk => stdout.push(chunk),
        onStderr: chunk => stderr.push(chunk),
      },
    );

    expect(stdout.join('')).toBe('out');
    expect(stderr.join('')).toBe('err');
  });
});
