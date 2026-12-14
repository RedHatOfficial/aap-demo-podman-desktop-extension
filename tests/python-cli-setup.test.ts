import { describe, expect, it } from 'vitest';
import {
  inspectWindowsPythonCliTools,
  nextWindowsPythonCliStep,
  pipxInstallGuidance,
} from '../src/python-cli-setup';

describe('nextWindowsPythonCliStep', () => {
  it('returns the Python manager stage first when py is missing', () => {
    expect(nextWindowsPythonCliStep({
      pythonManager: false,
      python313: false,
      pipx: false,
      aapDemo: false,
    })).toEqual({
      stage: 'python-manager',
      commands: [{ command: 'winget', args: ['install', '9NQ7512CXL7T', '-e'] }],
      requiresFreshPowerShell: true,
    });
  });

  it('plans Python 3.13 after the install manager is available', () => {
    expect(nextWindowsPythonCliStep({ pythonManager: true, python313: false, pipx: false, aapDemo: false }))
      .toEqual({ stage: 'python313', commands: [{ command: 'py', args: ['install', '3.13'] }], requiresFreshPowerShell: false });
  });

  it('plans pipx installation and PATH setup after Python 3.13 is available', () => {
    expect(nextWindowsPythonCliStep({ pythonManager: true, python313: true, pipx: false, aapDemo: false }))
      .toEqual({
        stage: 'pipx',
        commands: [
          { command: 'py', args: ['-3.13', '-m', 'pip', 'install', '--user', 'pipx'] },
          { command: 'py', args: ['-3.13', '-m', 'pipx', 'ensurepath'] },
        ],
        requiresFreshPowerShell: true,
      });
  });

  it('skips completed prerequisites and installs aap-demo with pipx', () => {
    expect(nextWindowsPythonCliStep({ pythonManager: true, python313: true, pipx: true, aapDemo: false }))
      .toEqual({ stage: 'aap-demo', commands: [{ command: 'pipx', args: ['install', 'aap-demo'] }], requiresFreshPowerShell: false });
    expect(nextWindowsPythonCliStep({ pythonManager: true, python313: true, pipx: true, aapDemo: true })).toBeUndefined();
  });
});

describe('inspectWindowsPythonCliTools', () => {
  it('probes the manager, Python, pipx, and configured CLI in order without installing', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const available = new Set(['py install --help', 'py -3.13 --version', 'aap-demo --version']);
    const state = await inspectWindowsPythonCliTools(async (command, args) => {
      calls.push({ command, args });
      return available.has(`${command} ${args.join(' ')}`);
    });

    expect(calls).toEqual([
      { command: 'py', args: ['install', '--help'] },
      { command: 'py', args: ['-3.13', '--version'] },
      { command: 'py', args: ['-3.13', '-m', 'pipx', '--version'] },
      { command: 'aap-demo', args: ['--version'] },
    ]);
    expect(state).toEqual({ pythonManager: true, python313: true, pipx: false, aapDemo: true });
  });

  it('probes the configured CLI executable when one is supplied', async () => {
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    await inspectWindowsPythonCliTools(async (command, args) => {
      calls.push({ command, args });
      return command === 'C:\\Tools\\aap-demo.exe';
    }, 'C:\\Tools\\aap-demo.exe');

    expect(calls.at(-1)).toEqual({ command: 'C:\\Tools\\aap-demo.exe', args: ['--version'] });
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
