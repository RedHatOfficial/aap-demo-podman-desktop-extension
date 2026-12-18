import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  augmentPath,
  augmentWindowsGitBashPath,
  crcCacheExecutableDirectories,
  resolveConfiguredExecutable,
  resolveExecutablePath,
} from '../src/executable-path';

const temporaryRoots: string[] = [];

function createExecutable(name: string): { directory: string; executable: string } {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-path-'));
  const executable = path.join(directory, name);
  writeFileSync(executable, '#!/bin/sh\n');
  chmodSync(executable, 0o755);
  return { directory, executable };
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('resolveExecutablePath', () => {
  it('finds an executable in the supplied PATH', () => {
    const { directory, executable } = createExecutable('aap-demo-test');
    temporaryRoots.push(directory);

    expect(resolveExecutablePath('aap-demo-test', directory)).toBe(executable);
  });

  it('finds a Windows executable through PATHEXT', () => {
    const { directory, executable } = createExecutable('crc.exe');
    temporaryRoots.push(directory);

    expect(resolveExecutablePath('crc', directory, {
      pathExt: '.COM;.EXE;.BAT;.CMD',
      platform: 'win32',
    })).toBe(executable);
  });

  it('finds the Python Install Manager WindowsApps alias outside PATH', () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-python-home-'));
    temporaryRoots.push(home);
    const localAppData = path.join(home, 'custom-local-app-data');
    const aliases = path.join(localAppData, 'Microsoft', 'WindowsApps');
    mkdirSync(aliases, { recursive: true });
    const executable = path.join(aliases, 'py.exe');
    writeFileSync(executable, 'python alias');
    chmodSync(executable, 0o755);

    expect(resolveExecutablePath('py', '', {
      homeDirectory: home,
      localAppData,
      platform: 'win32',
    })).toBe(executable);
  });

  it('finds pipx apps before WindowsApps aliases while explicit configured paths win', () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-pipx-home-'));
    temporaryRoots.push(home);
    const apps = path.join(home, '.local', 'bin');
    const localAppData = path.join(home, 'AppData', 'Local');
    const aliases = path.join(localAppData, 'Microsoft', 'WindowsApps');
    for (const directory of [apps, aliases]) {
      mkdirSync(directory, { recursive: true });
      writeFileSync(path.join(directory, 'aap-demo.exe'), 'launcher');
      chmodSync(path.join(directory, 'aap-demo.exe'), 0o755);
    }
    const options = { homeDirectory: home, localAppData, platform: 'win32' as const };

    expect(resolveExecutablePath('aap-demo', '', options)).toBe(path.join(apps, 'aap-demo.exe'));
    expect(resolveConfiguredExecutable(path.join(aliases, 'aap-demo.exe'), apps, options))
      .toBe(path.join(aliases, 'aap-demo.exe'));
  });

  it('accepts an explicit executable path', () => {
    const { directory, executable } = createExecutable('aap-demo-test');
    temporaryRoots.push(directory);

    expect(resolveExecutablePath(executable, '')).toBe(executable);
  });

  it('accepts an explicit executable path with surrounding quotes', () => {
    const { directory, executable } = createExecutable('aap-demo-test');
    temporaryRoots.push(directory);

    expect(resolveExecutablePath(`"${executable}"`, '')).toBe(executable);
  });

  it('accepts an explicit Windows executable path without the extension', () => {
    const { directory, executable } = createExecutable('crc.exe');
    temporaryRoots.push(directory);

    expect(resolveExecutablePath(path.join(directory, 'crc'), '', {
      pathExt: '.EXE',
      platform: 'win32',
    })).toBe(executable);
  });

  it('prefers a Windows launcher when extensionless and .cmd files share a path', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-windows-path-'));
    temporaryRoots.push(directory);
    const extensionless = path.join(directory, 'aap-demo');
    const windowsLauncher = path.join(directory, 'aap-demo.cmd');
    writeFileSync(extensionless, '#!/bin/sh\n');
    writeFileSync(windowsLauncher, '@echo off\r\n');
    chmodSync(extensionless, 0o755);
    chmodSync(windowsLauncher, 0o755);

    expect(resolveConfiguredExecutable(extensionless, '', {
      pathExt: '.COM;.EXE;.BAT;.CMD',
      platform: 'win32',
    })).toBe(windowsLauncher);
  });

  it('returns undefined when the executable cannot be found', () => {
    const { directory } = createExecutable('aap-demo-test');
    temporaryRoots.push(directory);

    expect(resolveExecutablePath('definitely-not-installed', directory)).toBeUndefined();
  });
});

describe('resolveConfiguredExecutable', () => {
  it('returns the absolute path for a configured executable name', () => {
    const { directory, executable } = createExecutable('aap-demo-test');
    temporaryRoots.push(directory);

    expect(resolveConfiguredExecutable('aap-demo-test', directory)).toBe(executable);
  });

  it('preserves an unresolved configured value for a useful spawn error', () => {
    const { directory } = createExecutable('aap-demo-test');
    temporaryRoots.push(directory);

    expect(resolveConfiguredExecutable('definitely-not-installed', directory)).toBe(
      'definitely-not-installed',
    );
  });

  it('expands a leading tilde in a configured executable path', () => {
    expect(resolveConfiguredExecutable('~/missing/aap-demo', '/bin:/usr/bin')).toBe(
      path.join(os.homedir(), 'missing', 'aap-demo'),
    );
  });

  it('removes surrounding quotes from unresolved configured values', () => {
    expect(resolveConfiguredExecutable('"C:\\Users\\adler\\bin\\missing-aap-demo.cmd"', '', {
      platform: 'win32',
    })).toBe('C:\\Users\\adler\\bin\\missing-aap-demo.cmd');
  });

  it('expands a leading tilde to the Windows USERPROFILE directory when provided', () => {
    expect(resolveConfiguredExecutable('~/bin/aap-demo', '', {
      homeDirectory: 'C:\\Users\\adler',
      platform: 'win32',
    })).toBe(path.join('C:\\Users\\adler', 'bin', 'aap-demo'));
  });
});

describe('augmentPath', () => {
  it('adds common user and package-manager executable directories', () => {
    const suppliedPaths = [path.join(os.tmpdir(), 'aap-demo-bin'), path.join(os.tmpdir(), 'aap-demo-usr-bin')];
    const augmented = augmentPath(suppliedPaths.join(path.delimiter));

    expect(augmented.split(path.delimiter)).toEqual(expect.arrayContaining([
      ...suppliedPaths,
      '/usr/local/bin',
      '/usr/sbin',
      '/sbin',
      '/opt/homebrew/bin',
      path.join(os.homedir(), '.crc', 'bin'),
      path.join(os.homedir(), '.local', 'bin'),
    ]));
  });
});

describe('augmentWindowsGitBashPath', () => {
  const gitExecutable = 'C:\\Program Files\\Git\\cmd\\git.exe';
  const gitUsrBin = 'C:\\Program Files\\Git\\usr\\bin';

  it('puts Git Bash and its base64 tool first for Windows add-on commands', () => {
    const availableTools = new Set([
      `${gitUsrBin}\\bash.exe`.toLowerCase(),
      `${gitUsrBin}\\base64.exe`.toLowerCase(),
    ]);

    const result = augmentWindowsGitBashPath(
      `C:\\Windows\\System32;C:\\Program Files\\Git\\cmd;${gitUsrBin}`,
      {
        platform: 'win32',
        gitExecutablePath: gitExecutable,
        fileExists: file => availableTools.has(file.toLowerCase()),
      },
    );

    expect(result.split(';')).toEqual([
      gitUsrBin,
      'C:\\Windows\\System32',
      'C:\\Program Files\\Git\\cmd',
    ]);
  });

  it('leaves non-Windows paths unchanged', () => {
    const originalPath = '/usr/bin:/bin';

    expect(augmentWindowsGitBashPath(originalPath, {
      platform: 'darwin',
      gitExecutablePath: 'C:\\Program Files\\Git\\cmd\\git.exe',
      fileExists: () => true,
    })).toBe(originalPath);
  });

  it('leaves the Windows path unchanged if Git lacks the required tools', () => {
    const originalPath = 'C:\\Windows\\System32';

    expect(augmentWindowsGitBashPath(originalPath, {
      platform: 'win32',
      gitExecutablePath: gitExecutable,
      fileExists: file => file.toLowerCase().endsWith('bash.exe'),
    })).toBe(originalPath);
  });
});

describe('crcCacheExecutableDirectories', () => {
  it('finds CRC cache directories containing the OpenShift client', () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-crc-cache-home-'));
    temporaryRoots.push(home);
    const crcCache = path.join(home, '.crc', 'cache', 'crc_libvirt_4.21.14_amd64');
    mkdirSync(crcCache, { recursive: true });
    const oc = path.join(crcCache, 'oc');
    writeFileSync(oc, '#!/bin/sh\n');
    chmodSync(oc, 0o755);

    expect(crcCacheExecutableDirectories(home)).toEqual([crcCache]);
  });
});
