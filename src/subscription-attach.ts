import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as https from 'node:https';
import * as os from 'node:os';
import * as nodePath from 'node:path';
import type { CommandExecutor } from './aap-demo-service';
import { resolveHostCommand } from './host-command';
import type { SubscriptionCredentials } from './subscription-credentials';

export interface ControllerCredentials {
  url: string;
  username: string;
  password: string;
  ca?: string | string[];
  /** Paths of the CA files that were loaded into `ca`; diagnostic only. */
  caFiles?: string[];
}

export interface AttachRedHatSubscriptionOptions {
  controller: ControllerCredentials;
  subscription: SubscriptionCredentials;
  requestJson?: JsonRequester;
}

export type AttachRedHatSubscriptionResult =
  | { status: 'already-attached'; subscriptionName?: string }
  | { status: 'attached'; subscriptionName?: string };

interface ControllerConfig {
  license_info?: {
    valid_key?: boolean;
    license_type?: string;
    subscription_name?: string;
  };
}

interface RedHatSubscription {
  subscription_id?: string;
  subscription_name?: string;
  product_name?: string;
  valid_key?: boolean;
}

export type JsonRequester = (
  controller: ControllerCredentials,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
) => Promise<unknown>;

function isLicensed(config: ControllerConfig): boolean {
  const license = config.license_info;
  return Boolean(license?.valid_key && license.license_type !== 'UNLICENSED');
}

function subscriptionLabel(subscription: RedHatSubscription | undefined): string | undefined {
  return subscription?.subscription_name || subscription?.product_name;
}

function selectSubscription(response: unknown): RedHatSubscription | undefined {
  const subscriptions = Array.isArray(response)
    ? response
    : response && typeof response === 'object' && 'results' in response && Array.isArray(response.results)
      ? response.results
      : [];
  return subscriptions.find((subscription): subscription is RedHatSubscription => {
    return Boolean(
      subscription
      && typeof subscription === 'object'
      && 'subscription_id' in subscription
      && typeof subscription.subscription_id === 'string'
      && subscription.subscription_id.trim(),
    );
  });
}

function normalizeControllerUrl(url: string): URL {
  const trimmed = url.trim();
  if (!trimmed) throw new Error('AAP route is missing.');
  const normalized = new URL(trimmed.endsWith('/') ? trimmed : `${trimmed}/`);
  if (normalized.protocol !== 'https:') throw new Error('AAP route must use HTTPS.');
  return normalized;
}

const TLS_ERROR_PATTERN = /self[- ]signed certificate|unable to verify (?:the first )?certificate|certificate chain|unable to get (?:local )?issuer certificate|CERT_|SSL certificate problem|TLS verification failed/i;

export function isTlsVerificationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  return TLS_ERROR_PATTERN.test(message) || TLS_ERROR_PATTERN.test(code);
}

export function describeControllerCa(controller: ControllerCredentials): string {
  return controller.caFiles?.length
    ? `CA file(s) loaded: ${controller.caFiles.join(', ')}`
    : 'no ingress CA file found';
}

/**
 * Wraps a requester so a TLS verification failure re-resolves the controller
 * (fresh status and CA files) and retries the request exactly once. A second
 * TLS failure reports which CA files were loaded. Other errors are not retried.
 */
export function withTlsRetry(
  resolveFresh: () => Promise<ControllerCredentials>,
  requestJson: JsonRequester = requestControllerJson,
): JsonRequester {
  return async (controller, method, path, body) => {
    try {
      return await requestJson(controller, method, path, body);
    } catch (error) {
      if (!isTlsVerificationError(error)) throw error;
      const fresh = await resolveFresh();
      try {
        return await requestJson(fresh, method, path, body);
      } catch (retryError) {
        if (!isTlsVerificationError(retryError)) throw retryError;
        const message = retryError instanceof Error ? retryError.message : String(retryError);
        throw new Error(`${message} (${describeControllerCa(fresh)})`);
      }
    }
  };
}

export function formatSubscriptionAttachmentError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (isTlsVerificationError(error)) {
    return [
      'Podman Desktop could not verify AAP’s TLS certificate while checking the subscription.',
      'The CRC ingress CA may be stale or unavailable to the extension. Refresh AAP Demo status and retry; if it persists, rerun Deploy to refresh the ingress CA.',
      `Details: ${message}`,
    ].join('\n');
  }
  return message;
}

export function requestControllerJson(
  controller: ControllerCredentials,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<unknown> {
  const url = new URL(path.replace(/^\//, ''), normalizeControllerUrl(controller.url));
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const authorization = Buffer
    .from(`${controller.username}:${controller.password}`, 'utf8')
    .toString('base64');

  return new Promise((resolve, reject) => {
    const request = https.request(
      url,
      {
        method,
        rejectUnauthorized: true,
        ...(controller.ca ? { ca: controller.ca } : {}),
        headers: {
          Accept: 'application/json',
          Authorization: `Basic ${authorization}`,
          ...(payload
            ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
            }
            : {}),
        },
      },
      response => {
        const chunks: Buffer[] = [];
        response.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        response.on('error', reject);
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown;
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { error: text.trim() || response.statusMessage };
          }
          const statusCode = response.statusCode ?? 0;
          if (statusCode >= 200 && statusCode < 300) {
            resolve(parsed);
            return;
          }
          const errorText = typeof parsed === 'object' && parsed && 'error' in parsed
            ? String(parsed.error)
            : `HTTP ${statusCode}`;
          reject(new Error(errorText));
        });
      },
    );
    request.on('error', reject);
    if (payload) request.write(payload);
    request.end();
  });
}

/** Quote a value for a curl config file (`-K`); curl unescapes \\ \" \t \n \r \v. */
export function curlConfigQuote(value: string): string {
  return `"${value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\v/g, '\\v')}"`;
}

// curl exit codes: 35 handshake, 51 peer cert, 58 local cert, 60 CA verification.
const CURL_TLS_EXIT_CODES = new Set([35, 51, 58, 60]);
const STATUS_MARKER = '\n__AAP_DEMO_HTTP_STATUS__:';

function isCommandMissing(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const exitCode = 'exitCode' in error ? error.exitCode : undefined;
  const message = error instanceof Error ? error.message : '';
  const stderr = 'stderr' in error ? String(error.stderr ?? '') : '';
  if (exitCode === 127) return true;
  if (typeof exitCode === 'number') return false;
  return /ENOENT|not recognized|command not found/i.test(`${message}\n${stderr}`);
}

/**
 * Calls the controller through `curl --cacert`, the same TLS stack the aap-demo
 * CLI uses. Credentials, headers and the body travel on stdin as a curl config
 * so they never appear in argv. Falls back to the Node https requester when
 * curl is not installed.
 */
export function createCurlControllerRequester(
  executor: CommandExecutor,
  pathValue: string | undefined,
  environment: NodeJS.ProcessEnv = process.env,
  fallback: JsonRequester = requestControllerJson,
  platform: NodeJS.Platform = process.platform,
): JsonRequester {
  return async (controller, method, path, body) => {
    const url = new URL(path.replace(/^\//, ''), normalizeControllerUrl(controller.url));
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const config = [
      `url = ${curlConfigQuote(url.toString())}`,
      `request = ${curlConfigQuote(method)}`,
      `user = ${curlConfigQuote(`${controller.username}:${controller.password}`)}`,
      `header = ${curlConfigQuote('Accept: application/json')}`,
      ...(payload !== undefined
        ? [
          `header = ${curlConfigQuote('Content-Type: application/json')}`,
          `data-binary = ${curlConfigQuote(payload)}`,
        ]
        : []),
    ].join('\n');

    // curl accepts one CA bundle. Outside Flatpak combine every loaded CA into a
    // private temp file; inside Flatpak the host cannot see our /tmp, so use the
    // first host CA file path directly.
    let bundleDirectory: string | undefined;
    let caPath: string | undefined;
    const caContents = controller.ca === undefined ? [] : [controller.ca].flat();
    try {
      if (environment.FLATPAK_ID) {
        caPath = controller.caFiles?.[0];
      } else if (caContents.length) {
        bundleDirectory = mkdtempSync(nodePath.join(os.tmpdir(), 'aap-demo-ca-'));
        caPath = nodePath.join(bundleDirectory, `${randomUUID()}.crt`);
        writeFileSync(caPath, caContents.map(item => item.trim()).join('\n') + '\n', { mode: 0o600 });
      } else {
        caPath = controller.caFiles?.[0];
      }

      const host = resolveHostCommand(platform === 'win32' ? 'curl.exe' : 'curl', pathValue, environment, platform);
      const args = [
        ...host.argsPrefix,
        '-sS',
        '--connect-timeout', '10',
        '--max-time', method === 'POST' ? '120' : '30',
        ...(caPath ? ['--cacert', caPath] : []),
        '-w', `${STATUS_MARKER}%{http_code}`,
        '-K', '-',
      ];
      let stdout: string;
      try {
        ({ stdout } = await executor.run(host.command, args, { input: `${config}\n` }));
      } catch (error) {
        if (isCommandMissing(error)) return await fallback(controller, method, path, body);
        const exitCode = error && typeof error === 'object' && 'exitCode' in error ? error.exitCode : undefined;
        const stderr = error && typeof error === 'object' && 'stderr' in error
          ? String(error.stderr ?? '').trim()
          : '';
        if (typeof exitCode === 'number' && CURL_TLS_EXIT_CODES.has(exitCode)) {
          throw new Error(`TLS verification failed (curl exit ${exitCode}): ${stderr}`.trim());
        }
        if (exitCode === 28) throw new Error('Request to the AAP controller timed out.');
        throw new Error(stderr || (error instanceof Error ? error.message : String(error)));
      }

      const markerIndex = stdout.lastIndexOf(STATUS_MARKER);
      const text = (markerIndex < 0 ? stdout : stdout.slice(0, markerIndex));
      const statusCode = markerIndex < 0 ? 0 : Number(stdout.slice(markerIndex + STATUS_MARKER.length).trim());
      let parsed: unknown;
      try {
        parsed = text.trim() ? JSON.parse(text) : {};
      } catch {
        parsed = { error: text.trim() || `HTTP ${statusCode}` };
      }
      if (statusCode >= 200 && statusCode < 300) return parsed;
      const errorText = typeof parsed === 'object' && parsed && 'error' in parsed
        ? String(parsed.error)
        : `HTTP ${statusCode}`;
      throw new Error(errorText);
    } finally {
      if (bundleDirectory) {
        try {
          rmSync(bundleDirectory, { recursive: true, force: true });
        } catch {
          // Best effort cleanup of the temporary CA bundle.
        }
      }
    }
  };
}

export interface ControllerSubscriptionStatus {
  licensed: boolean;
  subscriptionName?: string;
}

export async function getControllerSubscriptionStatus(
  controller: ControllerCredentials,
  requestJson: JsonRequester = requestControllerJson,
): Promise<ControllerSubscriptionStatus> {
  const config = await requestJson(
    controller,
    'GET',
    '/api/controller/v2/config/',
  ) as ControllerConfig;
  const subscriptionName = config.license_info?.subscription_name;
  return {
    licensed: isLicensed(config),
    ...(subscriptionName ? { subscriptionName } : {}),
  };
}

export async function attachRedHatSubscription({
  controller,
  subscription,
  requestJson = requestControllerJson,
}: AttachRedHatSubscriptionOptions): Promise<AttachRedHatSubscriptionResult> {
  const currentSubscription = await getControllerSubscriptionStatus(controller, requestJson);
  if (currentSubscription.licensed) {
    return {
      status: 'already-attached',
      subscriptionName: currentSubscription.subscriptionName,
    };
  }

  const availableSubscriptions = await requestJson(
    controller,
    'POST',
    '/api/controller/v2/config/subscriptions/',
    {
      subscriptions_username: subscription.username,
      subscriptions_password: subscription.password,
    },
  );
  const selectedSubscription = selectSubscription(availableSubscriptions);
  if (!selectedSubscription?.subscription_id) {
    throw new Error('No attachable Red Hat Ansible Automation Platform subscription was returned.');
  }

  const attachedSubscription = await requestJson(
    controller,
    'POST',
    '/api/controller/v2/config/attach/',
    { subscription_id: selectedSubscription.subscription_id },
  ) as RedHatSubscription;

  return {
    status: 'attached',
    subscriptionName: subscriptionLabel(attachedSubscription) ?? subscriptionLabel(selectedSubscription),
  };
}

export interface AttachRedHatSubscriptionManifestOptions {
  controller: ControllerCredentials;
  manifest: Buffer;
  requestJson?: JsonRequester;
}

export async function attachRedHatSubscriptionManifest({
  controller,
  manifest,
  requestJson = requestControllerJson,
}: AttachRedHatSubscriptionManifestOptions): Promise<AttachRedHatSubscriptionResult> {
  if (manifest.length < 2 || manifest[0] !== 0x50 || manifest[1] !== 0x4b) {
    throw new Error('The selected subscription manifest is not a ZIP file. Choose the complete .zip manifest.');
  }

  await requestJson(
    controller,
    'POST',
    '/api/controller/v2/config/',
    { manifest: manifest.toString('base64') },
  );

  const subscription = await getControllerSubscriptionStatus(controller, requestJson);
  if (!subscription.licensed) {
    throw new Error('AAP did not report a valid subscription after applying the manifest.');
  }
  return {
    status: 'attached',
    subscriptionName: subscription.subscriptionName,
  };
}
