import * as https from 'node:https';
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
  return new URL(trimmed.endsWith('/') ? trimmed : `${trimmed}/`);
}

const TLS_ERROR_PATTERN = /self[- ]signed certificate|unable to verify (?:the first )?certificate|certificate chain|unable to get (?:local )?issuer certificate|CERT_/i;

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
