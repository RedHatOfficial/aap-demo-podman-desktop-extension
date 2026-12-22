import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, statSync } from 'node:fs';
import * as https from 'node:https';
import { describe, expect, it, vi } from 'vitest';
import {
  attachRedHatSubscription,
  getControllerSubscriptionStatus,
  formatSubscriptionAttachmentError,
  requestControllerJson,
  withTlsRetry,
  createCurlControllerRequester,
  curlConfigQuote,
  isTlsVerificationError,
} from '../src/subscription-attach';

vi.mock('node:https', () => ({ request: vi.fn() }));

const controller = {
  url: 'https://aap.example.test',
  username: 'admin',
  password: 'controller-password',
};

const subscription = {
  username: 'user@example.com',
  password: 'red-hat-password',
};

describe('attachRedHatSubscription', () => {
  it('reports an existing valid controller subscription before requesting Red Hat credentials', async () => {
    const status = await getControllerSubscriptionStatus(controller, async (_controller, method, path) => {
      expect(method).toBe('GET');
      expect(path).toBe('/api/controller/v2/config/');
      return {
        license_info: {
          valid_key: true,
          license_type: 'enterprise',
          subscription_name: 'Existing subscription',
        },
      };
    });

    expect(status).toEqual({ licensed: true, subscriptionName: 'Existing subscription' });
  });

  it('attaches the first returned subscription id through the controller API', async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const result = await attachRedHatSubscription({
      controller,
      subscription,
      requestJson: async (_controller, method, path, body) => {
        calls.push({ method, path, body });
        if (path === '/api/controller/v2/config/') return { license_info: {} };
        if (path === '/api/controller/v2/config/subscriptions/') {
          return [
            {
              subscription_id: 'sub-1',
              subscription_name: 'Red Hat Ansible Automation Platform',
            },
          ];
        }
        return {
          subscription_id: 'sub-1',
          subscription_name: 'Red Hat Ansible Automation Platform',
          valid_key: true,
        };
      },
    });

    expect(result).toEqual({
      status: 'attached',
      subscriptionName: 'Red Hat Ansible Automation Platform',
    });
    expect(calls).toEqual([
      { method: 'GET', path: '/api/controller/v2/config/', body: undefined },
      {
        method: 'POST',
        path: '/api/controller/v2/config/subscriptions/',
        body: {
          subscriptions_username: 'user@example.com',
          subscriptions_password: 'red-hat-password',
        },
      },
      {
        method: 'POST',
        path: '/api/controller/v2/config/attach/',
        body: { subscription_id: 'sub-1' },
      },
    ]);
  });

  it('does not reattach when the controller already has a valid license', async () => {
    const calls: string[] = [];
    const result = await attachRedHatSubscription({
      controller,
      subscription,
      requestJson: async (_controller, _method, path) => {
        calls.push(path);
        return {
          license_info: {
            valid_key: true,
            license_type: 'enterprise',
            subscription_name: 'Existing subscription',
          },
        };
      },
    });

    expect(result).toEqual({
      status: 'already-attached',
      subscriptionName: 'Existing subscription',
    });
    expect(calls).toEqual(['/api/controller/v2/config/']);
  });

  it('reports when Red Hat returns no attachable subscriptions', async () => {
    await expect(attachRedHatSubscription({
      controller,
      subscription,
      requestJson: async (_controller, _method, path) => {
        if (path === '/api/controller/v2/config/') return { license_info: {} };
        return [];
      },
    })).rejects.toThrow('No attachable Red Hat Ansible Automation Platform subscription was returned.');
  });

  it('accepts a wrapped subscriptions response from the controller API', async () => {
    const result = await attachRedHatSubscription({
      controller,
      subscription,
      requestJson: async (_controller, _method, path) => {
        if (path === '/api/controller/v2/config/') return { license_info: {} };
        if (path === '/api/controller/v2/config/subscriptions/') {
          return {
            results: [
              {
                subscription_id: 'wrapped-sub-1',
                subscription_name: 'Wrapped subscription',
              },
            ],
          };
        }
        return {
          subscription_id: 'wrapped-sub-1',
          subscription_name: 'Wrapped subscription',
          valid_key: true,
        };
      },
    });

    expect(result).toEqual({
      status: 'attached',
      subscriptionName: 'Wrapped subscription',
    });
  });
});

describe('requestControllerJson', () => {
  it('uses the ingress CA while keeping TLS verification enabled', async () => {
    const ca = '-----BEGIN CERTIFICATE-----\ncluster CA\n-----END CERTIFICATE-----';
    const response = Object.assign(new EventEmitter(), {
      statusCode: 200,
      statusMessage: 'OK',
    });
    const request = Object.assign(new EventEmitter(), {
      write: vi.fn(),
      end: vi.fn(() => {
        callback(response as never);
        response.emit('data', Buffer.from('{}'));
        response.emit('end');
      }),
    });
    let callback: (response: unknown) => void = () => undefined;
    const httpsRequest = vi.mocked(https.request);
    httpsRequest.mockImplementation(((...args: unknown[]) => {
      callback = args[2] as (response: unknown) => void;
      return request as never;
    }) as never);

    try {
      await requestControllerJson({ ...controller, ca }, 'GET', '/api/controller/v2/config/');
      expect(httpsRequest).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ ca, rejectUnauthorized: true }),
        expect.any(Function),
      );
    } finally {
      httpsRequest.mockReset();
    }
  });

  it('passes every CA candidate to Node as an array', async () => {
    const cas = ['-----BEGIN CERTIFICATE-----\nstale\n-----END CERTIFICATE-----', '-----BEGIN CERTIFICATE-----\nfresh\n-----END CERTIFICATE-----'];
    const response = Object.assign(new EventEmitter(), { statusCode: 200, statusMessage: 'OK' });
    let callback: (response: unknown) => void = () => undefined;
    const request = Object.assign(new EventEmitter(), {
      write: vi.fn(),
      end: vi.fn(() => {
        callback(response as never);
        response.emit('data', Buffer.from('{}'));
        response.emit('end');
      }),
    });
    const httpsRequest = vi.mocked(https.request);
    httpsRequest.mockImplementation(((...args: unknown[]) => {
      callback = args[2] as (response: unknown) => void;
      return request as never;
    }) as never);
    try {
      await requestControllerJson({ ...controller, ca: cas }, 'GET', '/x');
      expect(httpsRequest).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ ca: cas, rejectUnauthorized: true }),
        expect.any(Function),
      );
    } finally {
      httpsRequest.mockReset();
    }
  });
});

describe('withTlsRetry', () => {
  const tlsError = () => new Error('self signed certificate in certificate chain');
  const stale = { ...controller, ca: ['stale'], caFiles: ['/old.crt'] };
  const fresh = { ...controller, ca: ['stale', 'valid'], caFiles: ['/old.crt', '/new.crt'] };

  it('retries once with a freshly resolved controller after a TLS error', async () => {
    const resolveFresh = vi.fn(async () => fresh);
    const seen: unknown[] = [];
    const requester = withTlsRetry(resolveFresh, async (c) => {
      seen.push(c.ca);
      if (!(c.ca as string[]).includes('valid')) throw tlsError();
      return { ok: true };
    });
    await expect(requester(stale, 'GET', '/x')).resolves.toEqual({ ok: true });
    expect(resolveFresh).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([['stale'], ['stale', 'valid']]);
  });

  it('does not retry non-TLS errors', async () => {
    const resolveFresh = vi.fn(async () => fresh);
    const base = vi.fn(async () => { throw new Error('HTTP 401'); });
    await expect(withTlsRetry(resolveFresh, base)(stale, 'GET', '/x')).rejects.toThrow('HTTP 401');
    expect(resolveFresh).not.toHaveBeenCalled();
    expect(base).toHaveBeenCalledTimes(1);
  });

  it('retries only once and reports the loaded CA files', async () => {
    const base = vi.fn(async () => { throw tlsError(); });
    const requester = withTlsRetry(async () => fresh, base);
    const error = await requester(stale, 'GET', '/x').catch(e => e as Error);
    expect(base).toHaveBeenCalledTimes(2);
    const text = formatSubscriptionAttachmentError(error);
    expect(text).toContain('/old.crt, /new.crt');
    expect(text).not.toContain('controller-password');
  });

  it('reports a missing CA file', async () => {
    const requester = withTlsRetry(async () => controller, async () => { throw tlsError(); });
    const error = await requester(controller, 'GET', '/x').catch(e => e as Error);
    expect(formatSubscriptionAttachmentError(error)).toContain('no ingress CA file found');
  });
});

describe('createCurlControllerRequester', () => {
  type Call = { command: string; args: string[]; input?: string };
  const withCa = { ...controller, ca: ['-----BEGIN CERTIFICATE-----\nAAA\n-----END CERTIFICATE-----'], caFiles: ['/tmp/ca.crt'] };
  const okOutput = (json: string, status = 200) => ({
    exitCode: 0,
    stdout: `${json}\n__AAP_DEMO_HTTP_STATUS__:${status}`,
    stderr: '',
  });
  const makeExecutor = (respond: (call: Call) => unknown) => {
    const calls: Call[] = [];
    return {
      calls,
      run: async (command: string, args: readonly string[] = [], options?: { input?: string }) => {
        const call = { command, args: [...args], input: options?.input };
        calls.push(call);
        const result = respond(call);
        if (result instanceof Error) throw result;
        return result as { exitCode: number; stdout: string; stderr: string };
      },
    };
  };
  const curlError = (exitCode: number | null, stderr: string, message = 'Command exited unsuccessfully: curl') =>
    Object.assign(new Error(message), { exitCode, stderr, stdout: '' });
  const env = {} as NodeJS.ProcessEnv;

  it('keeps secrets off argv, passes --cacert and parses stdout JSON', async () => {
    const executor = makeExecutor(() => okOutput('{"ok":true}'));
    const request = createCurlControllerRequester(executor, '/usr/bin', env, vi.fn());
    const result = await request(withCa, 'POST', '/api/x/', { a: 'b' });
    expect(result).toEqual({ ok: true });
    const call = executor.calls[0];
    const argv = call.args.join(' ');
    expect(argv).not.toContain('controller-password');
    expect(argv).not.toMatch(/authorization|admin:/i);
    expect(call.args).toContain('--max-time');
    const caPath = call.args[call.args.indexOf('--cacert') + 1];
    expect(caPath).toMatch(/\.crt$/);
    expect(existsSync(caPath)).toBe(false);
    expect(call.input).toContain('user = "admin:controller-password"');
    expect(call.input).toContain('data-binary = "{\\"a\\":\\"b\\"}"');
    expect(call.args.slice(-2)).toEqual(['-K', '-']);
  });

  it('rejects non-HTTPS controller routes before sending credentials', async () => {
    const executor = makeExecutor(() => okOutput('{}'));
    const request = createCurlControllerRequester(executor, '/usr/bin', env, vi.fn());
    await expect(request({ ...withCa, url: 'http://aap.example.test' }, 'GET', '/api/x/'))
      .rejects.toThrow('HTTPS');
    expect(executor.calls).toHaveLength(0);
  });

  it('keeps certificate revocation checks enabled on Windows', async () => {
    const executor = makeExecutor(() => okOutput('{}'));
    await createCurlControllerRequester(executor, '/usr/bin', env, vi.fn(), 'win32')(withCa, 'GET', '/api/x/');
    expect(executor.calls[0].args).not.toContain('--ssl-no-revoke');
  });

  it('writes a 0600 CA bundle while curl runs', async () => {
    let mode = 0;
    let contents = '';
    const executor = makeExecutor(call => {
      const caPath = call.args[call.args.indexOf('--cacert') + 1];
      mode = statSync(caPath).mode & 0o777;
      contents = readFileSync(caPath, 'utf8');
      return okOutput('{}');
    });
    await createCurlControllerRequester(executor, '/usr/bin', env, vi.fn())(withCa, 'GET', '/a');
    if (process.platform !== 'win32') expect(mode).toBe(0o600);
    expect(contents).toContain('AAA');
  });

  it('escapes quotes, backslashes, dollars, spaces and newlines', () => {
    expect(curlConfigQuote('a"b\\c $d e\nf\rg\th')).toBe('"a\\"b\\\\c $d e\\nf\\rg\\th"');
    // Round trip using curl's documented unescaping.
    const raw = 'p"w\\ $HOME `x`\nline2';
    const unescaped = curlConfigQuote(raw).slice(1, -1).replace(/\\(.)/g, (_m, c: string) => (
      { n: '\n', r: '\r', t: '\t', v: '\v' }[c] ?? c
    ));
    expect(unescaped).toBe(raw);
  });

  it('puts escaped passwords into the stdin config only', async () => {
    const executor = makeExecutor(() => okOutput('{}'));
    const password = 'p"w\\ $HOME\nx';
    await createCurlControllerRequester(executor, '/usr/bin', env, vi.fn())(
      { ...withCa, password }, 'GET', '/a',
    );
    expect(executor.calls[0].input).toContain('user = "admin:p\\"w\\\\ $HOME\\nx"');
    expect(executor.calls[0].args.join('\n')).not.toContain('HOME');
  });

  it('surfaces non-2xx error bodies and HTTP status', async () => {
    const bodyExec = makeExecutor(() => okOutput('{"error":"bad license"}', 400));
    await expect(createCurlControllerRequester(bodyExec, '/usr/bin', env, vi.fn())(withCa, 'GET', '/a'))
      .rejects.toThrow('bad license');
    const statusExec = makeExecutor(() => okOutput('{"detail":"x"}', 401));
    await expect(createCurlControllerRequester(statusExec, '/usr/bin', env, vi.fn())(withCa, 'GET', '/a'))
      .rejects.toThrow('HTTP 401');
    const textExec = makeExecutor(() => okOutput('Bad gateway', 502));
    await expect(createCurlControllerRequester(textExec, '/usr/bin', env, vi.fn())(withCa, 'GET', '/a'))
      .rejects.toThrow('Bad gateway');
  });

  it('reports timeouts', async () => {
    const executor = makeExecutor(() => curlError(28, 'curl: (28) timed out'));
    await expect(createCurlControllerRequester(executor, '/usr/bin', env, vi.fn())(withCa, 'GET', '/a'))
      .rejects.toThrow(/timed out/);
  });

  it('falls back to the Node requester when curl is missing', async () => {
    const fallback = vi.fn(async () => ({ via: 'node' }));
    for (const error of [curlError(null, '', 'spawn curl ENOENT'), curlError(127, 'sh: curl: not found')]) {
      const executor = makeExecutor(() => error);
      expect(await createCurlControllerRequester(executor, '/usr/bin', env, fallback)(withCa, 'GET', '/a'))
        .toEqual({ via: 'node' });
    }
    expect(fallback).toHaveBeenCalledTimes(2);
  });

  it('classifies curl exit 60 as TLS and retries once through withTlsRetry', async () => {
    let attempts = 0;
    const executor = makeExecutor(() => {
      attempts += 1;
      return attempts === 1
        ? curlError(60, 'curl: (60) SSL certificate problem: unable to get local issuer certificate')
        : okOutput('{"fine":1}');
    });
    const resolveFresh = vi.fn(async () => withCa);
    const request = withTlsRetry(resolveFresh, createCurlControllerRequester(executor, '/usr/bin', env, vi.fn()));
    expect(await request(withCa, 'GET', '/a')).toEqual({ fine: 1 });
    expect(resolveFresh).toHaveBeenCalledTimes(1);

    const failing = makeExecutor(() => curlError(60, 'curl: (60) SSL certificate problem: x'));
    const failRequest = withTlsRetry(resolveFresh, createCurlControllerRequester(failing, '/usr/bin', env, vi.fn()));
    const error = await failRequest(withCa, 'GET', '/a').catch(e => e);
    expect(isTlsVerificationError(error)).toBe(true);
    expect(formatSubscriptionAttachmentError(error)).toContain('/tmp/ca.crt');
    expect(failing.calls).toHaveLength(2);
  });
});
