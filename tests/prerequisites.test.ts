import { describe, expect, it } from 'vitest';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { checkPrerequisites } from '../src/prerequisites';

const linuxIt = process.platform === 'linux' ? it : it.skip;

function withTemporaryExecutable<T>(callback: (executable: string, directory: string) => T): T {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-prereq-'));
  const executable = path.join(directory, 'tool');
  writeFileSync(executable, '#!/bin/sh\n');
  chmodSync(executable, 0o755);
  try {
    return callback(executable, directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('checkPrerequisites', () => {
  it('rejects a CRC CPU allocation below the eight-CPU minimum', () => {
    const status = withTemporaryExecutable((executable, directory) => checkPrerequisites(
        {
          cliPath: executable,
          crcPath: executable,
          cpus: 7,
          pullSecretPath: executable,
        },
        directory,
      ));

    expect(status.cpus).toEqual({ value: 7, valid: false, minimum: 8 });
    expect(status.ready).toBe(false);
  });

  it('reports a ready environment when CRC, pull secret, and memory are valid', () => {
    withTemporaryExecutable((executable, directory) => {
      expect(checkPrerequisites(
        {
          cliPath: executable,
          crcPath: executable,
          cpus: 8,
          installLocation: path.join(os.tmpdir(), 'aap-demo-install-location-does-not-exist'),
          pullSecretPath: executable,
          memory: 24576,
        },
        directory,
      )).toEqual({
        crc: { available: true, path: executable },
        cli: { available: true, path: executable },
        cpus: { value: 8, valid: true, minimum: 8 },
        pullSecret: { configured: true, exists: true, path: executable },
        memory: { value: 24576, valid: true, minimum: 16384 },
        ready: true,
      });
    });
  });

  it('includes the detected CLI version with the available CLI prerequisite', () => {
    withTemporaryExecutable((executable, directory) => {
      expect(checkPrerequisites(
        {
          cliPath: executable,
          crcPath: executable,
          cpus: 8,
          pullSecretPath: executable,
          cliVersion: 'aap-demo 0.4.0 (abc1234)',
        },
        directory,
      ).cli).toEqual({
        available: true,
        path: executable,
        version: 'aap-demo 0.4.0 (abc1234)',
      });
    });
  });

  it('accepts the enabled OpenShift Local extension when the CRC command is not visible', () => {
    withTemporaryExecutable((executable, directory) => {
      expect(checkPrerequisites(
        {
          cliPath: executable,
          crcExtensionAvailable: true,
          crcPath: 'missing-crc',
          cpus: 8,
          installLocation: path.join(os.tmpdir(), 'aap-demo-install-location-does-not-exist'),
          pullSecretPath: executable,
          memory: 24576,
        },
        directory,
      )).toMatchObject({
        crc: { available: true },
        ready: true,
      });
    });
  });

  it('reports a missing CLI without requiring an installer checkout', () => {
    withTemporaryExecutable((executable, directory) => {
      const status = checkPrerequisites({
        cliPath: path.join(directory, 'missing-aap-demo.exe'),
        crcPath: executable,
        installLocation: path.join(directory, 'no-checkout'),
        pullSecretPath: executable,
      }, directory, 'win32');

      expect(status).toEqual({
        cli: { available: false },
        crc: { available: true, path: executable },
        cpus: { value: 8, valid: true, minimum: 8 },
        pullSecret: { configured: true, exists: true, path: executable },
        memory: { value: 24576, valid: true, minimum: 16384 },
        ready: false,
      });
    });
  });

  it('reports actionable failures for missing inputs and insufficient memory', () => {
    expect(
      checkPrerequisites(
        {
          cliPath: 'missing-cli',
          crcPath: 'missing-crc',
          cpus: 2,
          installLocation: '/tmp/aap-demo-install-location-does-not-exist',
          pullSecretPath: '/tmp/missing-pull-secret',
          memory: 8192,
        },
        '/bin',
      ),
    ).toEqual({
      crc: { available: false },
      cli: { available: false },
      cpus: { value: 2, valid: false, minimum: 8 },
      pullSecret: { configured: true, exists: false, path: '/tmp/missing-pull-secret' },
      memory: { value: 8192, valid: false, minimum: 16384 },
      ready: false,
    });
  });

  it('rejects fractional memory allocations', () => {
    expect(checkPrerequisites({
      cliPath: 'missing-cli',
      crcPath: 'missing-crc',
      cpus: 8,
      pullSecretPath: '/tmp/missing-pull-secret',
      memory: 16_384.5,
    }, '/bin').memory.valid).toBe(false);
  });

  linuxIt('treats a working Flatpak host bridge as CLI availability', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'aap-demo-prerequisites-flatpak-'));
    const flatpakSpawn = path.join(directory, 'flatpak-spawn');
    writeFileSync(flatpakSpawn, '#!/bin/sh\n');
    chmodSync(flatpakSpawn, 0o755);

    try {
      expect(checkPrerequisites({
        cliPath: 'aap-demo',
        crcPath: '/bin/sh',
        environment: { FLATPAK_ID: 'io.podman_desktop.PodmanDesktop' },
      }, directory).cli).toEqual({ available: true, path: 'aap-demo' });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
