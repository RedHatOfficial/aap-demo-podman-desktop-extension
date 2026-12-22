import { describe, expect, it } from 'vitest';
import {
  inspectWindowsPythonCliTools,
  nextWindowsPythonCliStep,
  pipxInstallGuidance,
} from '../src/python-cli-setup';

describe('nextWindowsPythonCliStep', () => {
  it('plans Python, pipx, and aap-demo setup in order when all tools are missing', () => {
    expect(nextWindowsPythonCliStep({
      python313: false,
      pipx: false,
      pipxManagedAapDemo: false,
      aapDemo: false,
    })).toEqual({
      stage: 'python313',
      commands: [
        { command: 'winget', args: ['install', '--id', 'Python.Python.3.13', '--exact', '--source', 'winget', '--interactive'] },
        { command: 'py', args: ['-3.13', '--version'] },
        { command: 'py', args: ['-3.13', '-m', 'pip', 'install', '--user', '--index-url', 'https://pypi.org/simple', '--only-binary=:all:', 'pipx==1.21.3'] },
        { command: 'py', args: ['-3.13', '-m', 'pipx', 'ensurepath'] },
        { command: 'py', args: ['-3.13', '-m', 'pipx', 'install', '--index-url', 'https://pypi.org/simple', '--pip-args=--only-binary=:all:', 'aap-demo==2.0.0rc5'] },
      ],
    });
  });

  it('plans the remaining pipx and aap-demo setup when Python 3.13 is available', () => {
    expect(nextWindowsPythonCliStep({
      python313: true,
      pipx: false,
      pipxManagedAapDemo: false,
      aapDemo: false,
    })).toEqual({
      stage: 'pipx',
      commands: [
        { command: 'py', args: ['-3.13', '-m', 'pip', 'install', '--user', '--index-url', 'https://pypi.org/simple', '--only-binary=:all:', 'pipx==1.21.3'] },
        { command: 'py', args: ['-3.13', '-m', 'pipx', 'ensurepath'] },
        { command: 'py', args: ['-3.13', '-m', 'pipx', 'install', '--index-url', 'https://pypi.org/simple', '--pip-args=--only-binary=:all:', 'aap-demo==2.0.0rc5'] },
      ],
    });
  });

  it('reinstalls the managed package through Python when aap-demo is not ready', () => {
    expect(nextWindowsPythonCliStep({
      python313: true,
      pipx: true,
      pipxManagedAapDemo: true,
      aapDemo: false,
    })).toEqual({
      stage: 'aap-demo',
      commands: [{ command: 'py', args: ['-3.13', '-m', 'pipx', 'install', '--force', '--index-url', 'https://pypi.org/simple', '--pip-args=--only-binary=:all:', 'aap-demo==2.0.0rc5'] }],
    });
  });

  it('returns no setup plan when all prerequisites are ready', () => {
    expect(nextWindowsPythonCliStep({
      python313: true,
      pipx: true,
      pipxManagedAapDemo: true,
      aapDemo: true,
    })).toBeUndefined();
  });
});

describe('inspectWindowsPythonCliTools', () => {
  it('checks Python and pipx through Python without probing generated command shims', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const available = new Set([
      'py -3.13 --version',
      'py -3.13 -m pipx --version',
      'py -3.13 -m pipx runpip aap-demo show aap-demo',
    ]);
    const state = await inspectWindowsPythonCliTools(async (command, args) => {
      calls.push({ command, args });
      return available.has(`${command} ${args.join(' ')}`);
    });

    expect(calls).toEqual([
      { command: 'py', args: ['-3.13', '--version'] },
      { command: 'py', args: ['-3.13', '-m', 'pipx', '--version'] },
      { command: 'py', args: ['-3.13', '-m', 'pipx', 'runpip', 'aap-demo', 'show', 'aap-demo'] },
    ]);
    expect(state).toEqual({ python313: true, pipx: true, pipxManagedAapDemo: true, aapDemo: true });
  });

  it('probes a configured CLI executable independently of Python setup', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const configuredPath = 'C:\\Tools\\aap-demo.exe';
    const state = await inspectWindowsPythonCliTools(async (command, args) => {
      calls.push({ command, args });
      return command === configuredPath && args[0] === '--version';
    }, configuredPath);

    expect(calls).toEqual([
      { command: 'py', args: ['-3.13', '--version'] },
      { command: configuredPath, args: ['--version'] },
    ]);
    expect(state).toEqual({ python313: false, pipx: false, pipxManagedAapDemo: false, aapDemo: true });
  });

  it('recognizes a pipx package through the Python module when no pipx exe shim is on PATH', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const available = new Set([
      'py -3.13 --version',
      'py -3.13 -m pipx --version',
      'py -3.13 -m pipx runpip aap-demo show aap-demo',
    ]);
    const state = await inspectWindowsPythonCliTools(async (command, args) => {
      calls.push({ command, args });
      return available.has(`${command} ${args.join(' ')}`);
    });

    expect(calls.every(({ command }) => command !== 'pipx' && command !== 'aap-demo')).toBe(true);
    expect(state).toMatchObject({ python313: true, pipx: true, pipxManagedAapDemo: true, aapDemo: true });
  });
});

describe('pipxInstallGuidance', () => {
  it('gives platform-specific POSIX install commands and ends each path with ensurepath', () => {
    expect(pipxInstallGuidance('darwin')).toEqual(['brew install pipx', 'pipx ensurepath']);
    expect(pipxInstallGuidance('linux')).toEqual([
      'sudo apt install pipx',
      'pipx ensurepath',
      'sudo dnf install pipx',
      'pipx ensurepath',
      'Install pipx using your distribution package manager or the official pipx instructions.',
      'pipx ensurepath',
    ]);
  });
});
