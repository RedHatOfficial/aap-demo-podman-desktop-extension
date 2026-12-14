import { describe, expect, it } from 'vitest';
import { isValidPullSecret } from '../src/pull-secret';
import * as path from 'node:path';
import { pullSecretCandidates } from '../src/prerequisites';

describe('pullSecretCandidates', () => {
  it('looks in the Python CLI config directory before all legacy locations', () => {
    const home = path.join('test-home');
    expect(pullSecretCandidates(undefined, home)).toEqual([
      path.join(home, '.config', 'aap-demo', 'pull-secret.txt'),
      path.join(home, '.aap-demo', 'pull-secret.txt'),
      path.join(home, '.aap-demo', 'pull-secret.json'),
      path.join(home, '.aap-demo', 'pull-secret'),
    ]);
  });

  it('keeps a configured path authoritative over new and legacy defaults', () => {
    expect(pullSecretCandidates(' custom-pull-secret.json ', 'unused-home'))
      .toEqual(['custom-pull-secret.json']);
  });
});

describe('isValidPullSecret', () => {
  it('accepts pull-secret JSON with an auths object', () => {
    expect(isValidPullSecret('{"auths":{"registry.redhat.io":{"auth":"token"}}}')).toBe(true);
  });

  it('rejects invalid JSON and JSON without auths', () => {
    expect(isValidPullSecret('not json')).toBe(false);
    expect(isValidPullSecret('{"docker.io":{}}')).toBe(false);
  });

  it('rejects an empty pull-secret value', () => {
    expect(isValidPullSecret('')).toBe(false);
  });
});
