import { accessSync, constants, existsSync, readdirSync, statSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export interface ResolveExecutablePathOptions {
  homeDirectory?: string;
  localAppData?: string;
  pathExt?: string;
  platform?: NodeJS.Platform;
}

export interface WindowsGitBashPathOptions {
  platform?: NodeJS.Platform;
  gitExecutablePath?: string;
  fileExists?: (filePath: string) => boolean;
}

function isExecutable(candidate: string): boolean {
  try {
    accessSync(candidate, constants.X_OK);
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function homeDirectory(options: ResolveExecutablePathOptions = {}): string {
  if (options.homeDirectory?.trim()) return options.homeDirectory;
  if ((options.platform ?? process.platform) === 'win32' && process.env.USERPROFILE?.trim()) {
    return process.env.USERPROFILE;
  }
  return os.homedir();
}

function expandHome(command: string, options: ResolveExecutablePathOptions = {}): string {
  const home = homeDirectory(options);
  if (command === '~') return home;
  if (command.startsWith('~/') || command.startsWith('~\\')) {
    return path.join(home, command.slice(2));
  }
  return command;
}

function stripWrappingQuotes(command: string): string {
  const trimmed = command.trim();
  if (trimmed.length < 2) return trimmed;
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  return (first === last && (first === '"' || first === "'"))
    ? trimmed.slice(1, -1)
    : trimmed;
}

export function crcCacheExecutableDirectories(homeDirectory = os.homedir()): string[] {
  const cacheDirectory = path.join(homeDirectory, '.crc', 'cache');
  try {
    return readdirSync(cacheDirectory, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => path.join(cacheDirectory, entry.name))
      .filter(directory => isExecutable(path.join(directory, 'oc')));
  } catch {
    return [];
  }
}

function fallbackDirectories(options: ResolveExecutablePathOptions = {}): string[] {
  const home = homeDirectory(options);
  return [
    '/usr/local/bin',
    '/usr/sbin',
    '/sbin',
    '/opt/homebrew/bin',
    path.join(home, 'bin'),
    path.join(home, '.crc', 'bin'),
    ...crcCacheExecutableDirectories(home),
    path.join(home, '.local', 'bin'),
    ...((options.platform ?? process.platform) === 'win32'
      ? [path.join(
          options.localAppData?.trim() || process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'),
          'Microsoft',
          'WindowsApps',
        )]
      : []),
  ];
}

function windowsExecutableExtensions(pathExt = process.env.PATHEXT ?? ''): string[] {
  const configured = pathExt
    .split(';')
    .map(extension => extension.trim().toLowerCase())
    .filter(Boolean);
  return configured.length > 0 ? configured : ['.com', '.exe', '.bat', '.cmd'];
}

function executableCandidates(
  command: string,
  options: ResolveExecutablePathOptions = {},
): string[] {
  if ((options.platform ?? process.platform) !== 'win32') return [command];
  if (path.extname(command)) return [command];

  return [
    ...windowsExecutableExtensions(options.pathExt).map(extension => `${command}${extension}`),
    command,
  ];
}

export function augmentPath(
  pathValue = process.env.PATH ?? '',
  options: ResolveExecutablePathOptions = {},
): string {
  return [...new Set([...pathValue.split(path.delimiter), ...fallbackDirectories(options)])]
    .filter(Boolean)
    .join(path.delimiter);
}

export function augmentWindowsGitBashPath(
  pathValue: string,
  options: WindowsGitBashPathOptions = {},
): string {
  if ((options.platform ?? process.platform) !== 'win32') return pathValue;

  const gitExecutable = options.gitExecutablePath
    ?? resolveExecutablePath('git', pathValue, { platform: 'win32' });
  if (!gitExecutable) return pathValue;

  const windowsPath = path.win32;
  const commandDirectory = windowsPath.basename(windowsPath.dirname(gitExecutable)).toLowerCase();
  if (commandDirectory !== 'cmd' && commandDirectory !== 'bin') return pathValue;

  const gitToolsDirectory = windowsPath.join(
    windowsPath.dirname(windowsPath.dirname(gitExecutable)),
    'usr',
    'bin',
  );
  const fileExists = options.fileExists ?? existsSync;
  if (!fileExists(windowsPath.join(gitToolsDirectory, 'bash.exe'))
    || !fileExists(windowsPath.join(gitToolsDirectory, 'base64.exe'))) {
    return pathValue;
  }

  const normalizedToolsDirectory = windowsPath.normalize(gitToolsDirectory).toLowerCase();
  const existingEntries = pathValue
    .split(windowsPath.delimiter)
    .filter(entry => entry && windowsPath.normalize(entry).toLowerCase() !== normalizedToolsDirectory);
  return [gitToolsDirectory, ...existingEntries].join(windowsPath.delimiter);
}

export function resolveExecutablePath(
  command: string,
  pathValue = process.env.PATH ?? '',
  options: ResolveExecutablePathOptions = {},
): string | undefined {
  const expandedCommand = expandHome(stripWrappingQuotes(command), options);
  if (path.isAbsolute(expandedCommand)) {
    return executableCandidates(expandedCommand, options).find(isExecutable);
  }

  const directories = augmentPath(pathValue, options).split(path.delimiter);

  for (const directory of directories) {
    if (!directory) continue;
    for (const commandCandidate of executableCandidates(expandedCommand, options)) {
      const candidate = path.join(directory, commandCandidate);
      if (isExecutable(candidate)) return candidate;
    }
  }

  return undefined;
}

export function resolveConfiguredExecutable(
  command: string,
  pathValue = process.env.PATH ?? '',
  options: ResolveExecutablePathOptions = {},
): string {
  const expandedCommand = expandHome(stripWrappingQuotes(command), options);
  return resolveExecutablePath(expandedCommand, pathValue, options) ?? expandedCommand;
}
