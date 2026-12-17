import { describe, expect, it } from 'vitest';
import {
  nextFocusIndex,
  passwordInputType,
  showPasswordLabel,
  validateSubscriptionCredentials,
} from '../src/webview/credentials-ui';

describe('credentials dialog helpers', () => {
  it('requires a username and a password', () => {
    expect(validateSubscriptionCredentials('', 'x')).toBe('A Red Hat username is required.');
    expect(validateSubscriptionCredentials('  ', 'x')).toBe('A Red Hat username is required.');
    expect(validateSubscriptionCredentials('user', '')).toBe('A Red Hat password is required.');
    expect(validateSubscriptionCredentials('user', 'pw')).toBeUndefined();
  });

  it('rejects overly long values', () => {
    expect(validateSubscriptionCredentials('u'.repeat(257), 'pw')).toBeDefined();
    expect(validateSubscriptionCredentials('u', 'p'.repeat(1025))).toBeDefined();
  });

  it('toggles password visibility', () => {
    expect(passwordInputType(false)).toBe('password');
    expect(passwordInputType(true)).toBe('text');
    expect(showPasswordLabel(false)).toBe('Show password');
    expect(showPasswordLabel(true)).toBe('Hide password');
  });

  it('cycles focus within the dialog', () => {
    expect(nextFocusIndex(0, -1, false)).toBe(-1);
    expect(nextFocusIndex(4, -1, false)).toBe(0);
    expect(nextFocusIndex(4, -1, true)).toBe(3);
    expect(nextFocusIndex(4, 3, false)).toBe(0);
    expect(nextFocusIndex(4, 0, true)).toBe(3);
    expect(nextFocusIndex(4, 1, false)).toBe(2);
  });
});
