import { describe, expect, it } from 'vitest';
import { isDashboardMessage, isDashboardRequestMessage, safeExternalUrl, unwrapDashboardMessage } from '../src/dashboard-protocol';

describe('safeExternalUrl', () => {
  it('returns only normalized HTTP(S) URLs for external navigation', () => {
    expect(safeExternalUrl('https://example.test/path')).toBe('https://example.test/path');
    expect(safeExternalUrl('http://example.test/')).toBe('http://example.test/');
    expect(safeExternalUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeExternalUrl('data:text/html,hello')).toBeUndefined();
    expect(safeExternalUrl('not a URL')).toBeUndefined();
  });
});

describe('isDashboardMessage', () => {
  it('accepts the webview ready handshake', () => {
    expect(isDashboardMessage({ type: 'ready' })).toBe(true);
  });

  it('accepts supported lifecycle actions', () => {
    expect(isDashboardMessage({ type: 'run', action: 'status' })).toBe(true);
    expect(isDashboardMessage({ type: 'run', action: 'start' })).toBe(true);
    expect(isDashboardMessage({ type: 'run', action: 'stop' })).toBe(true);
    expect(isDashboardMessage({ type: 'run', action: 'trust-ca' })).toBe(true);
  });

  it('accepts a batch enable request with an AO provider when AO is included', () => {
    expect(isDashboardMessage({
      type: 'deploy-all-addons',
      addons: ['fleet', 'ao'],
      aoLlmProvider: 'ollama',
    })).toBe(true);
    expect(isDashboardMessage({
      type: 'deploy-all-addons',
      addons: ['fleet'],
    })).toBe(true);
  });

  it('rejects empty, duplicate, or incomplete batch add-on requests', () => {
    expect(isDashboardMessage({ type: 'deploy-all-addons', addons: [] })).toBe(false);
    expect(isDashboardMessage({ type: 'deploy-all-addons', addons: ['fleet', 'fleet'] })).toBe(false);
    expect(isDashboardMessage({ type: 'deploy-all-addons', addons: ['ao'] })).toBe(false);
    expect(isDashboardMessage({
      type: 'deploy-all-addons',
      addons: ['fleet'],
      aoLlmProvider: 'external',
    })).toBe(false);
    expect(isDashboardMessage({ type: 'deploy-all-addons', addons: ['fleet', 1] })).toBe(false);
  });

  it('accepts an install CLI request from the dashboard', () => {
    expect(isDashboardMessage({ type: 'install-cli' })).toBe(true);
    expect(isDashboardMessage({ type: 'check-python-cli' })).toBe(true);
  });

  it.each([
    'python-cli-install-progress',
    'python-cli-install-needs-refresh',
    'python-cli-install-complete',
    'python-cli-install-failed',
  ])('accepts a typed host message for %s', type => {
    const message = { type, stage: 'pipx', message: 'Pipx setup message' };
    expect(isDashboardMessage(message)).toBe(true);
    expect(isDashboardRequestMessage(message)).toBe(false);
    expect(isDashboardMessage({ ...message, stage: 'crc' })).toBe(false);
    expect(isDashboardMessage({ ...message, message: undefined })).toBe(false);
  });

  it('accepts an update CLI request from the dashboard', () => {
    expect(isDashboardMessage({ type: 'update-cli' })).toBe(true);
  });

  it('rejects the removed local extension update request', () => {
    expect(isDashboardMessage({ type: 'update-extension' })).toBe(false);
  });

  it('accepts local extension setup and runtime recovery requests', () => {
    expect(isDashboardMessage({ type: 'setup-extension' })).toBe(true);
    expect(isDashboardMessage({ type: 'install-runtime' })).toBe(true);
    expect(isDashboardMessage({ type: 'check-runtime' })).toBe(true);
  });

  it('accepts safe external URL requests', () => {
    expect(isDashboardMessage({ type: 'open-url', url: 'https://example.test/path' })).toBe(true);
  });

  it('accepts pull secret responses from the dashboard', () => {
    expect(isDashboardMessage({ type: 'pull-secret-response', pullSecret: '{"auths":{}}' })).toBe(true);
    expect(isDashboardMessage({ type: 'pull-secret-response' })).toBe(true);
    expect(isDashboardMessage({ type: 'pull-secret-response', pullSecret: 42 })).toBe(false);
  });

  it('validates subscription credentials responses', () => {
    const base = { type: 'subscription-credentials-response', requestId: 'r1' };
    expect(isDashboardMessage({ ...base, username: 'a@b.c', password: 'secret' })).toBe(true);
    expect(isDashboardMessage(base)).toBe(true);
    expect(isDashboardMessage({ type: base.type, username: 'a', password: 'b' })).toBe(false);
    expect(isDashboardMessage({ ...base, requestId: '' })).toBe(false);
    expect(isDashboardMessage({ ...base, username: 'a' })).toBe(false);
    expect(isDashboardMessage({ ...base, password: 'b' })).toBe(false);
    expect(isDashboardMessage({ ...base, username: 1, password: 'b' })).toBe(false);
    expect(isDashboardMessage({ ...base, username: '  ', password: 'b' })).toBe(false);
    expect(isDashboardMessage({ ...base, username: 'a', password: '' })).toBe(false);
    expect(isDashboardMessage({ ...base, username: 'a'.repeat(257), password: 'b' })).toBe(false);
    expect(isDashboardMessage({ ...base, username: 'a', password: 'b'.repeat(1025) })).toBe(false);
  });

  it('accepts a dashboard request to add a pull secret', () => {
    expect(isDashboardMessage({ type: 'request-pull-secret' })).toBe(true);
  });

  it('accepts a dashboard request to add a subscription', () => {
    expect(isDashboardMessage({ type: 'attach-subscription' })).toBe(true);
  });

  it('accepts the fixed OpenShift Local install handoff request', () => {
    expect(isDashboardMessage({ type: 'open-crc-extension' })).toBe(true);
  });

  it('rejects unsupported messages', () => {
    expect(isDashboardMessage({ type: 'run', action: 'shell' })).toBe(false);
    expect(isDashboardMessage({ type: 'open-url', url: 'file:///etc/passwd' })).toBe(false);
    expect(isDashboardMessage({ type: 'open-url', url: 'javascript:alert(1)' })).toBe(false);
  });
});

describe('unwrapDashboardMessage', () => {
  it('keeps direct messages unchanged', () => {
    const message = { type: 'status' };
    expect(unwrapDashboardMessage(message)).toBe(message);
  });

  it('unwraps string and envelope payloads', () => {
    const message = { type: 'status' };
    expect(unwrapDashboardMessage(JSON.stringify(message))).toEqual(message);
    expect(unwrapDashboardMessage({ message })).toBe(message);
  });

  it('unwraps nested data and payload envelopes', () => {
    const message = { type: 'status' };
    expect(unwrapDashboardMessage({ data: { payload: message } })).toBe(message);
  });
});
