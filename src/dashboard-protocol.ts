import type { AddonAction, AapDemoAction } from './aap-demo-service';
import type { PythonCliInstallStage } from './python-cli-setup';
import { maxCredentialPasswordLength, maxCredentialUsernameLength } from './webview/credentials-ui';

export type AoLlmProvider = 'external' | 'ollama' | 'none';

const supportedActions = new Set<AapDemoAction>([
  'create',
  'start',
  'deploy',
  'stop',
  'destroy',
  'status',
  'idle',
  'diagnose',
  'repair',
  'trust-ca',
]);

export type DashboardRequestMessage =
  | { type: 'ready' }
  | { type: 'install-cli' }
  | { type: 'check-python-cli' }
  | { type: 'update-cli' }
  | { type: 'setup-extension' }
  | { type: 'install-runtime' }
  | { type: 'check-runtime' }
  | { type: 'open-crc-extension' }
  | { type: 'copy-text'; requestId: string; text: string }
  | { type: 'pah-token-response'; token?: string }
  | { type: 'pull-secret-response'; pullSecret?: string }
  | { type: 'subscription-credentials-response'; requestId: string; username?: string; password?: string }
  | { type: 'request-pull-secret' }
  | { type: 'attach-subscription' }
  | { type: 'run'; action: AapDemoAction; idleState?: boolean }
  | { type: 'addon'; action: AddonAction; addon: string; llmProvider?: AoLlmProvider }
  | { type: 'deploy-all-addons'; addons: string[]; aoLlmProvider?: AoLlmProvider }
  | { type: 'open-url'; url: string };

const pythonCliInstallMessageTypes = [
  'python-cli-install-progress',
  'python-cli-install-needs-refresh',
  'python-cli-install-complete',
  'python-cli-install-failed',
] as const;

export interface DashboardPythonCliInstallMessage {
  type: typeof pythonCliInstallMessageTypes[number];
  stage: PythonCliInstallStage;
  message: string;
  checkAgain?: boolean;
}

export type DashboardMessage = DashboardRequestMessage | DashboardPythonCliInstallMessage;

export type DashboardCopyResultMessage = {
  type: 'copy-result';
  requestId: string;
  copied: boolean;
};

export function safeExternalUrl(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.href
      : undefined;
  } catch {
    return undefined;
  }
}

export function findKeycloakConsoleUrl(routes: readonly string[]): string | undefined {
  for (const route of routes) {
    const safeUrl = safeExternalUrl(route);
    if (safeUrl && /(?:^|[.-])keycloak(?:[.-]|$)/i.test(new URL(safeUrl).hostname)) {
      return safeUrl;
    }
  }
  return undefined;
}

export function isDashboardCopyResultMessage(message: unknown): message is DashboardCopyResultMessage {
  if (typeof message !== 'object' || message === null) return false;
  const candidate = message as Record<string, unknown>;
  return Object.keys(candidate).length === 3
    && candidate.type === 'copy-result'
    && typeof candidate.requestId === 'string'
    && /^copy-\d+$/.test(candidate.requestId)
    && typeof candidate.copied === 'boolean';
}

export function unwrapDashboardMessage(message: unknown): unknown {
  let current = message;
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof current === 'string') {
      try {
        current = JSON.parse(current) as unknown;
      } catch {
        return current;
      }
      continue;
    }

    if (typeof current !== 'object' || current === null) return current;
    const wrapped = current as { data?: unknown; message?: unknown; payload?: unknown };
    if ('message' in wrapped) {
      current = wrapped.message;
      continue;
    }
    if ('data' in wrapped) {
      current = wrapped.data;
      continue;
    }
    if ('payload' in wrapped) {
      current = wrapped.payload;
      continue;
    }
    return current;
  }
  return current;
}

export function isDashboardMessage(message: unknown): message is DashboardMessage {
  return isDashboardRequestMessage(message) || isDashboardPythonCliInstallMessage(message);
}

export function isDashboardPythonCliInstallMessage(message: unknown): message is DashboardPythonCliInstallMessage {
  if (typeof message !== 'object' || message === null) return false;
  const candidate = message as Partial<DashboardPythonCliInstallMessage>;
  return candidate.type !== undefined && pythonCliInstallMessageTypes.includes(candidate.type)
    && candidate.stage !== undefined && ['python313', 'pipx', 'aap-demo'].includes(candidate.stage)
    && typeof candidate.message === 'string'
    && (candidate.checkAgain === undefined || typeof candidate.checkAgain === 'boolean');
}

export function isDashboardRequestMessage(message: unknown): message is DashboardRequestMessage {
  if (typeof message !== 'object' || message === null) return false;
  const candidate = message as Partial<DashboardRequestMessage>;
  if (candidate.type === 'ready') return true;
  if (candidate.type === 'install-cli') return true;
  if (candidate.type === 'check-python-cli') return true;
  if (candidate.type === 'update-cli') return true;
  if (candidate.type === 'setup-extension') return true;
  if (candidate.type === 'install-runtime') return true;
  if (candidate.type === 'check-runtime') return true;
  if (candidate.type === 'open-crc-extension') return true;
  if (candidate.type === 'copy-text') {
    return typeof candidate.requestId === 'string'
      && candidate.requestId.length > 0
      && typeof candidate.text === 'string';
  }
  if (candidate.type === 'pah-token-response') {
    return candidate.token === undefined || typeof candidate.token === 'string';
  }
  if (candidate.type === 'pull-secret-response') {
    return candidate.pullSecret === undefined || typeof candidate.pullSecret === 'string';
  }
  if (candidate.type === 'subscription-credentials-response') {
    const response = candidate as { requestId?: unknown; username?: unknown; password?: unknown };
    if (typeof response.requestId !== 'string' || response.requestId.length === 0) return false;
    if (response.username === undefined && response.password === undefined) return true;
    return typeof response.username === 'string'
      && typeof response.password === 'string'
      && response.username.trim().length > 0
      && response.password.length > 0
      && response.username.length <= maxCredentialUsernameLength
      && response.password.length <= maxCredentialPasswordLength;
  }
  if (candidate.type === 'request-pull-secret') return true;
  if (candidate.type === 'attach-subscription') return true;
  if (candidate.type === 'run') {
    return supportedActions.has(candidate.action as AapDemoAction);
  }
  if (candidate.type === 'open-url') {
    return safeExternalUrl(candidate.url) !== undefined;
  }
  if (candidate.type === 'deploy-all-addons') {
    const batchMessage = candidate as {
      addons?: unknown;
      aoLlmProvider?: unknown;
    };
    if (
      !Array.isArray(batchMessage.addons)
      || batchMessage.addons.length === 0
      || !batchMessage.addons.every((addon): addon is string => (
        typeof addon === 'string' && /^[a-z0-9][a-z0-9-]*$/i.test(addon)
      ))
      || new Set(batchMessage.addons).size !== batchMessage.addons.length
    ) {
      return false;
    }
    const includesAo = batchMessage.addons.includes('ao');
    return includesAo
      ? ['external', 'ollama', 'none'].includes(String(batchMessage.aoLlmProvider))
      : batchMessage.aoLlmProvider === undefined;
  }
  if (candidate.type !== 'addon') return false;
  const addonMessage = candidate as {
    action?: unknown;
    addon?: unknown;
    llmProvider?: unknown;
  };
  if (
    (addonMessage.action !== 'enable' && addonMessage.action !== 'disable') ||
    typeof addonMessage.addon !== 'string' ||
    addonMessage.addon.length === 0
  ) {
    return false;
  }
  if (addonMessage.addon === 'ao' && addonMessage.action === 'enable') {
    return ['external', 'ollama', 'none'].includes(String(addonMessage.llmProvider));
  }
  return addonMessage.llmProvider === undefined;
}
