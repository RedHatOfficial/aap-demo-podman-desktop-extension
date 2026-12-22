import { beginAddSubscription, endsAddSubscription, finishAddSubscription } from './subscription-ui';
import { aapNotDeployedMessage, addonBlockedTitle } from './deploy-ui';
import type { AapDemoStatus } from '../status-parser';
import type { PrerequisiteStatus } from '../prerequisites';
import { isValidPullSecret } from '../pull-secret';
import { nextFocusIndex, passwordInputType, validateSubscriptionCredentials } from './credentials-ui';
import {
  findKeycloakConsoleUrl,
  isDashboardCopyResultMessage,
  isDashboardPythonCliInstallMessage,
  safeExternalUrl,
  unwrapDashboardMessage,
  type AoLlmProvider,
  type DashboardPythonCliInstallMessage,
} from '../dashboard-protocol';
import { acquireDesktopApi, type DesktopApi } from './desktop-api';
import {
  getAddonTogglePresentation,
  getAddonsToDeploy,
  getPendingAddonPresentation,
  isAddonPending,
  renderableAddons,
} from './addon-ui';
import { isLifecycleAction } from '../addon-run-guard';
import {
  LifecyclePendingState,
  BusyReconciler,
  applyLifecyclePending,
  rememberButtonLabel,
  type LifecycleButtonEntry,
} from './lifecycle-ui';
import { handleCliMissing, renderCliActions, renderPythonCliInstall } from './cli-ui';
import { CommandOutputVisibility } from './command-output';
import { copyText } from './clipboard';
import { shouldShowFixSsl } from './ssl-ui';

export {};

interface DashboardStatusMessage {
  type: 'status';
  status: AapDemoStatus;
  supportsTrustCa: boolean;
  supportsDeployAllAddons: boolean;
  busy?: { lifecycleAction?: string; addons: string[]; batchActive: boolean };
}

interface DashboardPrerequisitesMessage {
  type: 'prerequisites';
  prerequisites: PrerequisiteStatus;
}

interface DashboardExtensionMessage {
  type: 'extension-setup-availability';
  setupAvailable: boolean;
}

interface DashboardRuntimeRequiredMessage {
  type: 'runtime-required';
  runtime: 'node' | 'npm';
  reason: 'missing' | 'outdated' | 'unusable';
  message: string;
  installAvailable: boolean;
  packageManager?: string;
}

interface DashboardRuntimeInstallUnavailableMessage {
  type: 'runtime-install-unavailable';
  message: string;
}

interface DashboardRuntimeTerminalOpenedMessage {
  type: 'runtime-terminal-opened';
  packageManager: string;
}

interface DashboardTrustCaTerminalOpenedMessage {
  type: 'trust-ca-terminal-opened';
  action: 'trust-ca';
  message: string;
}

interface DashboardExtensionSetupCompleteMessage {
  type: 'extension-setup-complete';
  path: string;
}

interface DashboardPahTokenRequestMessage {
  type: 'pah-token-request';
}

interface DashboardSubscriptionCredentialsRequestMessage {
  type: 'subscription-credentials-request';
  requestId: string;
  failure?: string;
}

interface DashboardPullSecretRequestMessage {
  type: 'pull-secret-request';
}

interface DashboardDeployPrerequisitesMessage {
  type: 'deploy-prerequisites';
  message: string;
}

interface DashboardCommandMessage {
  type: 'command-result' | 'addon-result' | 'command-output' | 'command-error' | 'addon-batch-result' | 'addon-finished' | 'addon-batch-finished' | 'action-finished' | 'attach-subscription-finished';
  action?: string;
  addon?: string;
  succeeded?: string[];
  failed?: string[];
  stream?: string;
  text?: string;
  stdout?: string;
  stderr?: string;
  message?: string;
}

interface DashboardCliMessage {
  type: 'cli-missing';
}

declare function acquirePodmanDesktopApi(): DesktopApi;

const desktopApi = acquireDesktopApi(
  typeof acquirePodmanDesktopApi === 'function' ? acquirePodmanDesktopApi : undefined,
);
const output = document.querySelector<HTMLPreElement>('#output');
const outputVisibility = new CommandOutputVisibility(
  document.querySelector<HTMLDetailsElement>('#command-output-panel'),
);
const statusSummary = document.querySelector<HTMLParagraphElement>('#status-summary');
const statusState = document.querySelector<HTMLSpanElement>('#status-state');
const aapNotDeployedNote = document.querySelector<HTMLElement>('#aap-not-deployed');
const statusDot = document.querySelector<HTMLSpanElement>('#status-dot');
const lastUpdated = document.querySelector<HTMLSpanElement>('#last-updated');
const microshiftVersion = document.querySelector<HTMLParagraphElement>('#microshift-version');
const aapVersion = document.querySelector<HTMLParagraphElement>('#aap-version');
const aapOperatorVersion = document.querySelector<HTMLParagraphElement>('#aap-operator-version');
const kubeconfig = document.querySelector<HTMLParagraphElement>('#kubeconfig');
const toolVersion = document.querySelector<HTMLParagraphElement>('#tool-version');
const routes = document.querySelector<HTMLDivElement>('#routes');
const credentials = document.querySelector<HTMLDivElement>('#credentials');
const addonActions = document.querySelector<HTMLDivElement>('#addon-actions');
const addonBulkActions = document.querySelector<HTMLDivElement>('#addon-bulk-actions');
const addonBulkAoProvider = document.querySelector<HTMLSelectElement>('#addon-bulk-ao-provider');
const deployAllAddonsButton = document.querySelector<HTMLButtonElement>('#deploy-all-addons');
const prerequisiteList = document.querySelector<HTMLDivElement>('#prerequisite-list');
const installCli = document.querySelector<HTMLButtonElement>('#install-cli');
const updateCli = document.querySelector<HTMLButtonElement>('#update-cli');
const checkPythonCli = document.querySelector<HTMLButtonElement>('#check-python-cli');
const setupExtension = document.querySelector<HTMLButtonElement>('#setup-extension');
const pullSecretSetup = document.querySelector<HTMLButtonElement>('#pull-secret-setup');
const addSubscription = document.querySelector<HTMLButtonElement>('#add-subscription');
const runtimeHelp = document.querySelector<HTMLDivElement>('#extension-runtime-help');
const runtimeMessage = document.querySelector<HTMLParagraphElement>('#extension-runtime-message');
const installRuntime = document.querySelector<HTMLButtonElement>('#install-runtime');
const checkRuntime = document.querySelector<HTMLButtonElement>('#check-runtime');
const runtimeManualGuide = document.querySelector<HTMLAnchorElement>('#runtime-manual-guide');
const idleToggle = document.querySelector<HTMLButtonElement>('#idle-toggle');
const fixSslButton = document.querySelector<HTMLButtonElement>('#fix-ssl');
const pahTokenDialog = document.querySelector<HTMLDivElement>('#pah-token-dialog');
const pahTokenInput = document.querySelector<HTMLTextAreaElement>('#pah-token-input');
const pahTokenError = document.querySelector<HTMLParagraphElement>('#pah-token-error');
const pahTokenCancel = document.querySelector<HTMLButtonElement>('#pah-token-cancel');
const pahTokenSave = document.querySelector<HTMLButtonElement>('#pah-token-save');
const pahTokenLink = document.querySelector<HTMLAnchorElement>('#pah-token-link');
const credentialsDialog = document.querySelector<HTMLDivElement>('#subscription-credentials-dialog');
const credentialsUsername = document.querySelector<HTMLInputElement>('#subscription-username');
const credentialsPassword = document.querySelector<HTMLInputElement>('#subscription-password');
const credentialsShowPassword = document.querySelector<HTMLInputElement>('#subscription-show-password');
const credentialsError = document.querySelector<HTMLParagraphElement>('#subscription-credentials-error');
const credentialsFailure = document.querySelector<HTMLParagraphElement>('#subscription-credentials-failure');
const credentialsCancel = document.querySelector<HTMLButtonElement>('#subscription-credentials-cancel');
const credentialsSave = document.querySelector<HTMLButtonElement>('#subscription-credentials-save');
let credentialsRequestId: string | undefined;
const pullSecretDialog = document.querySelector<HTMLDivElement>('#pull-secret-dialog');
const pullSecretInput = document.querySelector<HTMLTextAreaElement>('#pull-secret-input');
const pullSecretError = document.querySelector<HTMLParagraphElement>('#pull-secret-error');
const pullSecretCancel = document.querySelector<HTMLButtonElement>('#pull-secret-cancel');
const pullSecretSave = document.querySelector<HTMLButtonElement>('#pull-secret-save');
const pullSecretLink = document.querySelector<HTMLAnchorElement>('#pull-secret-link');
const deployPrerequisitesDialog = document.querySelector<HTMLDivElement>('#deploy-prerequisites-dialog');
const deployPrerequisitesMessage = document.querySelector<HTMLParagraphElement>('#deploy-prerequisites-message');
const deployPrerequisitesClose = document.querySelector<HTMLButtonElement>('#deploy-prerequisites-close');
let idleState = true;
let supportsDeployAllAddons = false;
let deployAllAddonsInProgress = false;
const pendingAddons = new Set<string>();
const lifecyclePending = new LifecyclePendingState();
const lifecycleButtons: LifecycleButtonEntry[] = [];
const busyReconciler = new BusyReconciler();

function refreshLifecycleButtons(): void {
  applyLifecyclePending(
    lifecycleButtons,
    lifecyclePending.action,
    deployAllAddonsInProgress || pendingAddons.size > 0,
  );
}

const batchAddons = new Set<string>();
let latestAddonStatus: AapDemoStatus | undefined;
let copyRequestSequence = 0;
let pythonCliInstall: DashboardPythonCliInstallMessage | undefined;
let pythonCliCheckInProgress = false;
interface PendingCopyRequest {
  requestId: string;
  resolve: (copied: boolean) => void;
}

const pendingCopyRequests: PendingCopyRequest[] = [];

function removePendingCopyRequest(requestId: string): void {
  const index = pendingCopyRequests.findIndex(request => request.requestId === requestId);
  if (index >= 0) pendingCopyRequests.splice(index, 1);
}

function clear(element: Element | null): void {
  if (element) element.replaceChildren();
}

function emptyMessage(text: string): HTMLParagraphElement {
  const element = document.createElement('p');
  element.className = 'empty';
  element.textContent = text;
  return element;
}

function formatState(state: string): string {
  return state.replaceAll('-', ' ').replace(/\b\w/g, character => character.toUpperCase());
}

function appendLinkedOutput(text: string): void {
  if (!output || !text) return;
  const urlPattern = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<]+)/g;
  let offset = 0;
  for (const match of text.matchAll(urlPattern)) {
    const rawMatch = match[0];
    const markdownLabel = match[1];
    const markdownUrl = match[2];
    const rawUrl = markdownUrl ?? match[3] ?? rawMatch;
    const url = rawUrl.replace(/[)\].,;:!?]+$/, '');
    const start = match.index ?? 0;
    output.append(document.createTextNode(text.slice(offset, start)));
    const safeUrl = safeExternalUrl(url);
    if (!safeUrl || (markdownUrl && !markdownLabel)) {
      output.append(document.createTextNode(rawMatch));
    } else if (markdownUrl) {
      const link = document.createElement('a');
      addExternalLink(link, safeUrl);
      link.textContent = markdownLabel;
      output.append(link);
    } else {
      const link = document.createElement('a');
      addExternalLink(link, safeUrl);
      link.textContent = url;
      output.append(link, document.createTextNode(rawMatch.slice(url.length)));
    }
    offset = start + rawMatch.length;
  }
  output.append(document.createTextNode(text.slice(offset)));
}

function writeOutput(text: string): void {
  outputVisibility.reveal();
  if (!output) return;
  output.replaceChildren();
  appendLinkedOutput(text || 'No command output.');
}

function appendOutput(text: string): void {
  outputVisibility.reveal();
  if (!output) return;
  if (output.textContent === 'Ready.') output.replaceChildren();
  appendLinkedOutput(text);
  if (output) output.scrollTop = output.scrollHeight;
}

function isCommandRequest(message: unknown): boolean {
  if (typeof message !== 'object' || message === null) return false;
  const candidate = message as { type?: unknown; action?: unknown };
  return candidate.type === 'addon' || candidate.type === 'deploy-all-addons'
    || candidate.type === 'attach-subscription'
    || (candidate.type === 'run' && candidate.action !== 'status');
}

function postToHost(message: unknown): void {
  if (isCommandRequest(message)) outputVisibility.beginCommand();
  if (!desktopApi) {
    const messageText = 'The Podman Desktop host bridge is unavailable. Open this dashboard from the installed extension.';
    if (statusSummary) statusSummary.textContent = messageText;
    writeOutput(messageText);
    outputVisibility.finishCommand();
    if (statusDot) statusDot.className = 'status-dot error';
    return;
  }
  desktopApi.postMessage(message);
}

function closePahTokenDialog(token?: string): void {
  if (pahTokenDialog) pahTokenDialog.hidden = true;
  if (pahTokenError) pahTokenError.textContent = '';
  if (pahTokenInput) pahTokenInput.value = '';
  postToHost({ type: 'pah-token-response', ...(token === undefined ? {} : { token }) });
}

function showPahTokenDialog(): void {
  if (!pahTokenDialog || !pahTokenInput) return;
  pahTokenDialog.hidden = false;
  pahTokenInput.focus();
}

function closePullSecretDialog(pullSecret?: string): void {
  if (pullSecretDialog) pullSecretDialog.hidden = true;
  if (pullSecretError) pullSecretError.textContent = '';
  if (pullSecretInput) pullSecretInput.value = '';
  postToHost({ type: 'pull-secret-response', ...(pullSecret === undefined ? {} : { pullSecret }) });
}

function showPullSecretDialog(): void {
  if (!pullSecretDialog || !pullSecretInput) return;
  pullSecretDialog.hidden = false;
  pullSecretInput.focus();
}

function closeCredentialsDialog(submit: boolean): void {
  const requestId = credentialsRequestId;
  const username = credentialsUsername?.value ?? '';
  const password = credentialsPassword?.value ?? '';
  credentialsRequestId = undefined;
  if (credentialsDialog) credentialsDialog.hidden = true;
  if (credentialsError) credentialsError.textContent = '';
  if (credentialsFailure) {
    credentialsFailure.textContent = '';
    credentialsFailure.hidden = true;
  }
  if (credentialsUsername) credentialsUsername.value = '';
  if (credentialsPassword) {
    credentialsPassword.value = '';
    credentialsPassword.type = passwordInputType(false);
  }
  if (credentialsShowPassword) credentialsShowPassword.checked = false;
  if (!requestId) return;
  postToHost({
    type: 'subscription-credentials-response',
    requestId,
    ...(submit ? { username: username.trim(), password } : {}),
  });
}

function showCredentialsDialog(requestId: string, failure?: string): void {
  if (!credentialsDialog || !credentialsUsername) return;
  credentialsRequestId = requestId;
  if (credentialsFailure) {
    credentialsFailure.textContent = failure ?? '';
    credentialsFailure.hidden = !failure;
  }
  credentialsDialog.hidden = false;
  credentialsUsername.focus();
}

function submitCredentialsDialog(): void {
  const username = credentialsUsername?.value ?? '';
  const password = credentialsPassword?.value ?? '';
  const error = validateSubscriptionCredentials(username, password);
  if (error) {
    if (credentialsError) credentialsError.textContent = error;
    (username.trim() ? credentialsPassword : credentialsUsername)?.focus();
    return;
  }
  closeCredentialsDialog(true);
}

credentialsCancel?.addEventListener('click', () => closeCredentialsDialog(false));
credentialsSave?.addEventListener('click', submitCredentialsDialog);
credentialsShowPassword?.addEventListener('change', () => {
  if (credentialsPassword) credentialsPassword.type = passwordInputType(credentialsShowPassword.checked);
});
credentialsDialog?.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeCredentialsDialog(false);
  } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.type !== 'checkbox') {
    event.preventDefault();
    submitCredentialsDialog();
  } else if (event.key === 'Tab') {
    const focusable = Array.from(
      credentialsDialog.querySelectorAll<HTMLElement>('input, button'),
    ).filter(element => !element.hidden);
    const index = nextFocusIndex(focusable.length, focusable.indexOf(document.activeElement as HTMLElement), event.shiftKey);
    if (index >= 0) {
      event.preventDefault();
      focusable[index].focus();
    }
  }
});

function closeDeployPrerequisitesDialog(): void {
  if (deployPrerequisitesDialog) deployPrerequisitesDialog.hidden = true;
}

function showDeployPrerequisitesDialog(message: string): void {
  if (!deployPrerequisitesDialog || !deployPrerequisitesMessage) return;
  deployPrerequisitesMessage.textContent = message;
  deployPrerequisitesDialog.hidden = false;
  deployPrerequisitesClose?.focus();
}

pahTokenCancel?.addEventListener('click', () => closePahTokenDialog());
pahTokenSave?.addEventListener('click', () => {
  const token = pahTokenInput?.value.trim() ?? '';
  if (!token) {
    if (pahTokenError) pahTokenError.textContent = 'An Offline Token is required.';
    pahTokenInput?.focus();
    return;
  }
  closePahTokenDialog(token);
});

pullSecretCancel?.addEventListener('click', () => closePullSecretDialog());
pullSecretSave?.addEventListener('click', () => {
  const pullSecret = pullSecretInput?.value.trim() ?? '';
  if (!isValidPullSecret(pullSecret)) {
    if (pullSecretError) {
      pullSecretError.textContent = 'Paste valid pull-secret JSON containing an auths object.';
    }
    pullSecretInput?.focus();
    return;
  }
  closePullSecretDialog(pullSecret);
});

deployPrerequisitesClose?.addEventListener('click', closeDeployPrerequisitesDialog);

function postAction(action: string, idleStateValue?: boolean): void {
  const label = action === 'trust-ca' ? 'Fix SSL' : action;
  if (statusSummary && (action !== 'status' || (!pythonCliInstall && !pythonCliCheckInProgress))) {
    statusSummary.textContent = `Running ${label}...`;
  }
  postToHost({ type: 'run', action, idleState: idleStateValue });
}

function addExternalLink(link: HTMLAnchorElement, url: string): void {
  const safeUrl = safeExternalUrl(url);
  link.href = '#';
  link.addEventListener('click', event => {
    event.preventDefault();
    if (safeUrl) postToHost({ type: 'open-url', url: safeUrl });
  });
}

if (runtimeManualGuide) {
  addExternalLink(runtimeManualGuide, 'https://nodejs.org/en/download/');
}
if (pahTokenLink) {
  addExternalLink(pahTokenLink, 'https://console.redhat.com/ansible/automation-hub/token');
}
if (pullSecretLink) {
  addExternalLink(pullSecretLink, 'https://console.redhat.com/openshift/install/pull-secret');
}

async function copyValue(button: HTMLButtonElement, value: string): Promise<void> {
  let copied = await copyText(value);
  if (!copied && desktopApi) {
    const requestId = `copy-${++copyRequestSequence}`;
    copied = await new Promise<boolean>(resolve => {
      const timeout = window.setTimeout(() => {
        removePendingCopyRequest(requestId);
        resolve(false);
      }, 2_000);
      pendingCopyRequests.push({ requestId, resolve: hostCopied => {
        window.clearTimeout(timeout);
        removePendingCopyRequest(requestId);
        resolve(hostCopied);
      } });
      postToHost({ type: 'copy-text', requestId, text: value });
    });
  }
  button.textContent = copied ? 'Copied' : 'Copy failed';
  window.setTimeout(() => { button.textContent = 'Copy'; }, copied ? 1200 : 1800);
}

function renderRoutes(status: AapDemoStatus): void {
  clear(routes);
  const aoUrl = status.addons.find(addon => addon.name.toLowerCase() === 'ao')?.url;
  const routeEntries = status.routes.map(url => ({ url, label: '' }));
  if (aoUrl && !routeEntries.some(route => route.url === aoUrl)) {
    routeEntries.push({ url: aoUrl, label: 'AO' });
  }
  if (!routes || routeEntries.length === 0) {
    routes?.append(emptyMessage('No routes available.'));
    return;
  }
  for (const route of routeEntries) {
    const row = document.createElement('div');
    row.className = 'list-row';
    const link = document.createElement('a');
    addExternalLink(link, route.url);
    link.textContent = route.label ? `${route.label}: ${route.url}` : route.url;
    const copy = document.createElement('button');
    copy.className = 'small';
    copy.type = 'button';
    copy.textContent = 'Copy';
    copy.setAttribute('aria-label', `Copy ${route.label ? `${route.label} URL` : route.url}`);
    copy.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      void copyValue(copy, route.url);
    });
    row.append(link, copy);
    routes.append(row);
  }
}

function renderCredentialRow(credential: AapDemoStatus['credentials'][number]): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'list-row';
  const label = document.createElement('span');
  label.textContent = `${credential.namespace} / ${credential.username}`;
  if (!credential.password) {
    const hidden = document.createElement('span');
    hidden.textContent = 'Password hidden';
    row.append(label, hidden);
    return row;
  }
  const password = document.createElement('input');
  password.type = 'password';
  password.value = credential.password;
  password.readOnly = true;
  password.className = 'credential-password';
  password.setAttribute('aria-label', `${credential.namespace} password`);
  const reveal = document.createElement('button');
  reveal.className = 'small';
  reveal.type = 'button';
  reveal.textContent = 'Show';
  reveal.addEventListener('click', () => {
    const visible = password.type === 'text';
    password.type = visible ? 'password' : 'text';
    reveal.textContent = visible ? 'Show' : 'Hide';
  });
  const copy = document.createElement('button');
  copy.className = 'small';
  copy.type = 'button';
  copy.textContent = 'Copy';
  copy.setAttribute('aria-label', `Copy ${credential.namespace} password`);
  copy.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    void copyValue(copy, credential.password);
  });
  const value = document.createElement('span');
  value.className = 'credential-value';
  value.append(password, reveal, copy);
  row.append(label, value);
  return row;
}

function renderCredentials(status: AapDemoStatus): void {
  const keycloakGroupWasOpen = credentials?.querySelector<HTMLDetailsElement>('.credential-group')?.open ?? false;
  clear(credentials);
  if (!credentials || status.credentials.length === 0) {
    credentials?.append(emptyMessage('No credentials available.'));
    return;
  }

  const keycloakCredentials = status.credentials.filter(credential => credential.namespace === 'Keycloak (aap-lab)');
  const otherCredentials = status.credentials.filter(credential => credential.namespace !== 'Keycloak (aap-lab)');
  for (const credential of otherCredentials) {
    credentials.append(renderCredentialRow(credential));
  }

  if (keycloakCredentials.length) {
    const groupLayout = document.createElement('div');
    groupLayout.className = 'credential-group-layout';
    const keycloakGroup = document.createElement('details');
    keycloakGroup.className = 'credential-group';
    keycloakGroup.open = keycloakGroupWasOpen;
    const summary = document.createElement('summary');
    summary.textContent = `Keycloak (aap-lab) — ${keycloakCredentials.length} logins`;
    const keycloakRows = document.createElement('div');
    keycloakRows.className = 'credential-group-rows';
    for (const credential of keycloakCredentials) {
      keycloakRows.append(renderCredentialRow(credential));
    }
    keycloakGroup.append(summary, keycloakRows);
    groupLayout.append(keycloakGroup);

    const keycloakUrl = findKeycloakConsoleUrl(status.routes);
    if (keycloakUrl) {
      const keycloakLink = document.createElement('a');
      keycloakLink.className = 'credential-group-link';
      keycloakLink.textContent = 'Open Keycloak';
      addExternalLink(keycloakLink, keycloakUrl);
      groupLayout.append(keycloakLink);
    }

    credentials.append(groupLayout);
  }
}

/** Heals stuck pending UI when the host reports it is idle (see BusyReconciler). */
function reconcileBusyState(busy: DashboardStatusMessage['busy']): void {
  const localBusy = lifecyclePending.action !== undefined || pendingAddons.size > 0 || deployAllAddonsInProgress;
  if (!busyReconciler.shouldClear(busy, localBusy)) return;
  lifecyclePending.finish();
  pendingAddons.clear();
  clearBatchState();
  refreshLifecycleButtons();
}

function clearBatchState(): void {
  deployAllAddonsInProgress = false;
  batchAddons.clear();
}

function renderAddons(status: AapDemoStatus): void {
  latestAddonStatus = status;
  refreshLifecycleButtons();
  const aapBlockedTitle = addonBlockedTitle(status);
  const aapBlocked = aapBlockedTitle !== undefined;
  const lifecycleBusy = lifecyclePending.action !== undefined;
  const addonsToDeploy = getAddonsToDeploy(status.addons);
  const includesAo = addonsToDeploy.includes('ao');
  if (addonBulkActions) addonBulkActions.hidden = !supportsDeployAllAddons || addonsToDeploy.length === 0;
  if (addonBulkAoProvider) addonBulkAoProvider.hidden = !includesAo;
  if (deployAllAddonsButton) {
    deployAllAddonsButton.disabled = deployAllAddonsInProgress
      || lifecycleBusy
      || pendingAddons.size > 0
      || aapBlocked
      || (includesAo && !addonBulkAoProvider?.value);
    if (aapBlockedTitle) deployAllAddonsButton.title = aapBlockedTitle;
    else deployAllAddonsButton.removeAttribute('title');
    deployAllAddonsButton.textContent = deployAllAddonsInProgress
      ? 'Deploying add-ons...'
      : 'Deploy all add-ons';
  }
  clear(addonActions);
  if (!addonActions || status.addons.length === 0) {
    addonActions?.append(emptyMessage('No add-on actions available.'));
    return;
  }
  for (const addon of renderableAddons(status.addons)) {
    if (isAddonPending(addon.name, pendingAddons, batchAddons)) {
      const pending = getPendingAddonPresentation(addon.name);
      const control = document.createElement('div');
      control.className = 'addon-control';
      const button = document.createElement('button');
      button.className = pending.className;
      button.textContent = pending.label;
      button.setAttribute('aria-label', pending.ariaLabel);
      button.setAttribute('aria-busy', 'true');
      button.disabled = true;
      control.append(button);
      addonActions.append(control);
      continue;
    }
    if (addon.name.toLowerCase() === 'ao' && addon.state === 'disabled') {
      const control = document.createElement('div');
      control.className = 'addon-control ao-provider-actions';
      const choices = [
        { label: 'AO with OpenAI', provider: 'external' },
        { label: 'AO with Ollama', provider: 'ollama' },
        { label: 'AO no AI', provider: 'none' },
      ] as const;
      for (const choice of choices) {
        const button = document.createElement('button');
        button.className = 'small primary';
        button.textContent = choice.label;
        button.disabled = deployAllAddonsInProgress || lifecycleBusy || aapBlocked;
        if (aapBlockedTitle) button.title = aapBlockedTitle;
        button.addEventListener('click', () => {
          if (deployAllAddonsInProgress || lifecycleBusy || pendingAddons.has('ao')) return;
          pendingAddons.add('ao');
          busyReconciler.markBegun();
          if (statusSummary) statusSummary.textContent = `Enabling ${choice.label}...`;
          if (latestAddonStatus) renderAddons(latestAddonStatus);
          postToHost({
            type: 'addon',
            action: 'enable',
            addon: 'ao',
            llmProvider: choice.provider,
          });
        });
        control.append(button);
      }
      addonActions.append(control);
      continue;
    }

    const presentation = getAddonTogglePresentation(addon.name, addon.state);
    if (presentation) {
      const control = document.createElement('div');
      control.className = 'addon-control';
      const button = document.createElement('button');
      button.className = presentation.className;
      button.textContent = presentation.label;
      button.disabled = deployAllAddonsInProgress || lifecycleBusy || aapBlocked;
        if (aapBlockedTitle) button.title = aapBlockedTitle;
      button.setAttribute('aria-label', presentation.ariaLabel);
      button.addEventListener('click', () => {
        if (deployAllAddonsInProgress || lifecyclePending.action || pendingAddons.has(addon.name)) return;
        pendingAddons.add(addon.name);
        busyReconciler.markBegun();
        if (latestAddonStatus) renderAddons(latestAddonStatus);
        postToHost({ type: 'addon', action: presentation.action, addon: addon.name });
      });
      control.append(button);
      addonActions.append(control);
    }
  }
  if (!addonActions.childElementCount) addonActions.append(emptyMessage('No add-on actions available.'));
}

function renderStatus(
  status: AapDemoStatus,
  supportsTrustCa: boolean,
  canDeployAllAddons: boolean,
): void {
  supportsDeployAllAddons = canDeployAllAddons;
  const state = formatState(status.cluster.state);
  if (statusState) statusState.textContent = state;
  if (statusDot) statusDot.className = `status-dot ${status.cluster.state}`;
  if (statusSummary && !pythonCliInstall && !pythonCliCheckInProgress) {
    const clusterName = status.cluster.name ? ` (${status.cluster.name})` : '';
    statusSummary.textContent = `${status.infra ?? 'Infrastructure unknown'}${clusterName}`;
  }
  if (lastUpdated) lastUpdated.textContent = `Updated ${new Date().toLocaleTimeString()}`;
  if (microshiftVersion) microshiftVersion.textContent = `MicroShift: ${status.microshiftVersion ?? 'unknown'}`;
  if (aapVersion) aapVersion.textContent = `AAP: ${status.aapVersion ?? 'unknown'}`;
  if (aapOperatorVersion) aapOperatorVersion.textContent = `AAP operator version: ${status.aapOperatorVersion ?? 'unknown'}`;
  if (kubeconfig) kubeconfig.textContent = `Kubeconfig: ${status.kubeconfig ?? 'unknown'}`;
  if (toolVersion) toolVersion.textContent = `CLI: ${status.toolVersion ?? 'unknown'}`;
  if (aapNotDeployedNote) {
    const message = aapNotDeployedMessage(status);
    aapNotDeployedNote.textContent = message ?? '';
    aapNotDeployedNote.hidden = !message;
  }
  renderRoutes(status);
  renderCredentials(status);
  if (addSubscription) {
    addSubscription.hidden = status.cluster.state !== 'running'
      || status.routes.length === 0
      || status.credentials.length === 0
      || status.subscription?.licensed !== false;
  }
  if (fixSslButton) fixSslButton.hidden = !shouldShowFixSsl(status, supportsTrustCa);
  renderAddons(status);
}

addSubscription?.addEventListener('click', () => {
  beginAddSubscription(addSubscription);
  postToHost({ type: 'attach-subscription' });
});

function renderPrerequisites(prerequisites: PrerequisiteStatus): void {
  clear(prerequisiteList);
  if (!prerequisiteList) return;
  const checks = [
    {
      label: 'aap-demo CLI',
      valid: prerequisites.cli.available,
      detail: `${prerequisites.cli.path ?? 'Not installed'}${prerequisites.cli.version ? ` · ${prerequisites.cli.version}` : ''}`,
      // Command output is collapsed by default, so keep the recovery path visible here.
      helpText: prerequisites.cli.available
        ? undefined
        : 'Select Install aap-demo to set up the Python CLI with pipx.',
      helpUrl: undefined,
      actionLabel: undefined,
    },
    {
      label: 'CPUs',
      valid: prerequisites.cpus.valid,
      detail: `${prerequisites.cpus.value} (minimum ${prerequisites.cpus.minimum})`,
      helpText: undefined,
      helpUrl: undefined,
      actionLabel: undefined,
    },
    {
      label: 'OpenShift Local (CRC)',
      valid: prerequisites.crc.available,
      detail: prerequisites.crc.available
        ? prerequisites.crc.path ?? 'Managed by Podman Desktop'
        : 'Not detected. If already installed, set aap-demo.crcPath.',
      helpText: undefined,
      helpUrl: undefined,
      actionLabel: prerequisites.crc.available ? undefined : 'Install with Podman Desktop',
    },
    {
      label: 'Pull secret',
      valid: prerequisites.pullSecret.exists,
      detail: prerequisites.pullSecret.path ?? 'Set aap-demo.pullSecretPath in settings',
      helpText: undefined,
      helpUrl: undefined,
      actionLabel: undefined,
    },
    ...(prerequisites.subscription ? [{
      label: 'Red Hat subscription',
      valid: prerequisites.subscription.licensed,
      detail: prerequisites.subscription.licensed
        ? prerequisites.subscription.name ?? 'Registered'
        : 'Not registered',
      helpText: undefined,
      helpUrl: undefined,
      actionLabel: undefined,
    }] : []),
    {
      label: 'Memory',
      valid: prerequisites.memory.valid,
      detail: `${prerequisites.memory.value} MiB (minimum ${prerequisites.memory.minimum} MiB)`,
      helpText: undefined,
      helpUrl: undefined,
      actionLabel: undefined,
    },
  ];
  for (const check of checks) {
    const row = document.createElement('div');
    row.className = `prerequisite ${check.valid ? 'ready' : 'failed'}`;
    const label = document.createElement('strong');
    label.textContent = `${check.valid ? '✓' : '!'} ${check.label}`;
    const detail = document.createElement('span');
    detail.className = 'muted';
    detail.textContent = check.detail;
    row.append(label, detail);
    if (check.helpText) {
      const help = document.createElement('span');
      help.className = 'muted prerequisite-help';
      help.textContent = check.helpText;
      if (check.helpUrl) {
        const guide = document.createElement('a');
        addExternalLink(guide, check.helpUrl);
        guide.textContent = ' Open install guide';
        help.append(guide);
      }
      row.append(help);
    }
    if (check.actionLabel) {
      const install = document.createElement('button');
      install.className = 'small primary prerequisite-action';
      install.type = 'button';
      install.textContent = check.actionLabel;
      install.title = 'Install with Podman Desktop';
      install.addEventListener('click', () => {
        postToHost({ type: 'open-crc-extension' });
      });
      row.append(install);
    }
    prerequisiteList.append(row);
  }
  if (prerequisites.cli.available && pythonCliInstall?.type === 'python-cli-install-failed') {
    pythonCliInstall = undefined;
  }
  if (!pythonCliInstall && !pythonCliCheckInProgress) {
    renderCliActions(
      { installCli, updateCli },
      prerequisites.cli.available,
      prerequisites.cli.updateAvailable ?? false,
    );
  }
  if (pullSecretSetup) {
    pullSecretSetup.hidden = prerequisites.pullSecret.exists;
    pullSecretSetup.disabled = false;
    pullSecretSetup.title = 'Download and save a Red Hat pull secret for AAP deployment';
  }
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-action]')) {
  button.addEventListener('click', () => {
    const action = button.dataset.action;
    if (!action) return;
    if (isLifecycleAction(action)) {
      if (deployAllAddonsInProgress || pendingAddons.size > 0 || !lifecyclePending.tryBegin(action)) return;
      busyReconciler.markBegun();
      refreshLifecycleButtons();
      if (latestAddonStatus) renderAddons(latestAddonStatus);
    }
    postAction(action);
  });
  if (button.dataset.action && isLifecycleAction(button.dataset.action)) {
    lifecycleButtons.push({ action: button.dataset.action, button });
  }
}

if (idleToggle) lifecycleButtons.push({ action: 'idle', button: idleToggle });

idleToggle?.addEventListener('click', () => {
  if (deployAllAddonsInProgress || pendingAddons.size > 0 || !lifecyclePending.tryBegin('idle')) return;
  busyReconciler.markBegun();
  const requestedIdleState = idleState;
  idleState = !idleState;
  // The label to restore after the run is the post-toggle one.
  rememberButtonLabel(idleToggle, idleState ? 'Set idle' : 'Wake AAP');
  refreshLifecycleButtons();
  if (latestAddonStatus) renderAddons(latestAddonStatus);
  postAction('idle', requestedIdleState);
});

installCli?.addEventListener('click', () => {
  if (statusSummary) statusSummary.textContent = 'Checking Python and pipx for aap-demo...';
  installCli.disabled = true;
  pythonCliCheckInProgress = true;
  postToHost({ type: 'install-cli' });
});

checkPythonCli?.addEventListener('click', () => {
  if (statusSummary) statusSummary.textContent = 'Checking the Python CLI setup...';
  checkPythonCli.disabled = true;
  pythonCliCheckInProgress = true;
  postToHost({ type: 'check-python-cli' });
});

updateCli?.addEventListener('click', () => {
  if (statusSummary) statusSummary.textContent = 'Updating aap-demo...';
  updateCli.disabled = true;
  postToHost({ type: 'update-cli' });
});

setupExtension?.addEventListener('click', () => {
  if (statusSummary) statusSummary.textContent = 'Setting up local extension updates...';
  setupExtension.disabled = true;
  postToHost({ type: 'setup-extension' });
});

pullSecretSetup?.addEventListener('click', () => {
  pullSecretSetup.disabled = true;
  postToHost({ type: 'request-pull-secret' });
});

installRuntime?.addEventListener('click', () => {
  if (runtimeMessage) {
    runtimeMessage.textContent = 'Opening a terminal to install the required software. Complete the install there, then return and choose Check again.';
  }
  installRuntime.disabled = true;
  postToHost({ type: 'install-runtime' });
});

checkRuntime?.addEventListener('click', () => {
  if (runtimeMessage) runtimeMessage.textContent = 'Checking Node.js and npm...';
  checkRuntime.disabled = true;
  postToHost({ type: 'check-runtime' });
});

addonBulkAoProvider?.addEventListener('change', () => {
  if (latestAddonStatus) renderAddons(latestAddonStatus);
});

deployAllAddonsButton?.addEventListener('click', () => {
  if (!latestAddonStatus || !supportsDeployAllAddons || deployAllAddonsInProgress || pendingAddons.size > 0) return;
  const addons = getAddonsToDeploy(latestAddonStatus.addons);
  const includesAo = addons.includes('ao');
  const provider = addonBulkAoProvider?.value as AoLlmProvider | undefined;
  if (includesAo && !provider) {
    addonBulkAoProvider?.focus();
    return;
  }
  if (!addons.length) return;

  deployAllAddonsInProgress = true;
  busyReconciler.markBegun();
  batchAddons.clear();
  for (const name of addons) batchAddons.add(name);
  renderAddons(latestAddonStatus);
  if (statusSummary) statusSummary.textContent = `Deploying ${addons.length} add-ons...`;
  postToHost({
    type: 'deploy-all-addons',
    addons,
    ...(includesAo && provider ? { aoLlmProvider: provider } : {}),
  });
});

window.addEventListener('message', event => {
  const unwrappedMessage = unwrapDashboardMessage(event.data);
  if (isDashboardCopyResultMessage(unwrappedMessage)) {
    const pendingCopy = pendingCopyRequests.find(request => request.requestId === unwrappedMessage.requestId);
    if (pendingCopy) {
      removePendingCopyRequest(unwrappedMessage.requestId);
      pendingCopy.resolve(unwrappedMessage.copied);
    }
    return;
  }
  if (isDashboardPythonCliInstallMessage(unwrappedMessage)) {
    pythonCliCheckInProgress = false;
    pythonCliInstall = unwrappedMessage.type === 'python-cli-install-complete' ? undefined : unwrappedMessage;
    renderPythonCliInstall({ statusSummary, installCli, updateCli, checkPythonCli }, unwrappedMessage);
    if (unwrappedMessage.type === 'python-cli-install-failed') {
      writeOutput(unwrappedMessage.message);
      outputVisibility.finishCommand();
    }
    return;
  }
  const message = unwrappedMessage as DashboardStatusMessage | DashboardPrerequisitesMessage | DashboardExtensionMessage | DashboardRuntimeRequiredMessage | DashboardRuntimeInstallUnavailableMessage | DashboardRuntimeTerminalOpenedMessage | DashboardTrustCaTerminalOpenedMessage | DashboardExtensionSetupCompleteMessage | DashboardPahTokenRequestMessage | DashboardPullSecretRequestMessage | DashboardSubscriptionCredentialsRequestMessage | DashboardDeployPrerequisitesMessage | DashboardCommandMessage | DashboardCliMessage;
  if (!message || typeof message !== 'object' || typeof message.type !== 'string') return;
  if (message.type === 'pah-token-request') {
    showPahTokenDialog();
    return;
  }
  if (message.type === 'subscription-credentials-request') {
    showCredentialsDialog(message.requestId, message.failure);
    return;
  }
  if (message.type === 'pull-secret-request') {
    showPullSecretDialog();
    return;
  }
  if (message.type === 'deploy-prerequisites') {
    showDeployPrerequisitesDialog(message.message);
    return;
  }
  if (message.type === 'cli-missing') {
    if (fixSslButton) fixSslButton.hidden = true;
    handleCliMissing(
      { statusState, statusDot, statusSummary, toolVersion, installCli, updateCli },
      writeOutput,
      Boolean(pythonCliInstall) || pythonCliCheckInProgress,
    );
    outputVisibility.finishCommand();
    return;
  }
  if (message.type === 'prerequisites') {
    renderPrerequisites(message.prerequisites);
    return;
  }
  if (message.type === 'status') {
    reconcileBusyState(message.busy);
    renderStatus(message.status, message.supportsTrustCa, message.supportsDeployAllAddons);
    return;
  }
  if (message.type === 'extension-setup-availability') {
    if (setupExtension) setupExtension.hidden = !message.setupAvailable;
    return;
  }
  if (message.type === 'runtime-required') {
    if (runtimeHelp) runtimeHelp.hidden = false;
    if (runtimeMessage) {
      const managerInstruction = message.installAvailable
          ? message.reason === 'outdated'
            ? ` Select Install with ${message.packageManager} to try updating the runtime. If it still provides a Node.js version below 24, use the manual installation instructions and choose Check again. If you restart Podman Desktop first, start setup again afterward.`
            : ` This local extension requires Node.js 24 or newer and npm. Select Install with ${message.packageManager} to continue.`
          : ' This local extension requires Node.js 24 or newer and npm. Install them and choose Check again. If you restart Podman Desktop first, start setup again afterward.';
      runtimeMessage.textContent = `${message.message}${managerInstruction}`;
    }
    if (installRuntime) {
      installRuntime.hidden = !message.installAvailable;
      installRuntime.disabled = false;
      installRuntime.textContent = message.packageManager
        ? `Install with ${message.packageManager}`
        : 'Install runtime';
    }
    if (checkRuntime) {
      checkRuntime.hidden = false;
      checkRuntime.disabled = false;
    }
    if (runtimeManualGuide) runtimeManualGuide.hidden = false;
    if (runtimeManualGuide) {
      runtimeManualGuide.href = 'https://nodejs.org/en/download/';
      runtimeManualGuide.textContent = 'Node.js installation instructions';
    }
    if (statusSummary) {
      statusSummary.textContent = 'The local extension needs Node.js and npm.';
    }
    return;
  }
  if (message.type === 'runtime-install-unavailable') {
    if (runtimeHelp) runtimeHelp.hidden = false;
    if (runtimeMessage) runtimeMessage.textContent = message.message;
    if (installRuntime) installRuntime.hidden = true;
    if (checkRuntime) {
      checkRuntime.hidden = false;
      checkRuntime.disabled = false;
    }
    if (runtimeManualGuide) runtimeManualGuide.hidden = false;
    return;
  }
  if (message.type === 'runtime-terminal-opened') {
    if (runtimeHelp) runtimeHelp.hidden = false;
    if (runtimeMessage) {
      runtimeMessage.textContent = `A terminal opened for ${message.packageManager}. Complete the install there, then return and choose Check again. If the runtime is still not detected after restarting Podman Desktop, start setup again.`;
    }
    if (installRuntime) installRuntime.disabled = true;
    if (checkRuntime) {
      checkRuntime.hidden = false;
      checkRuntime.disabled = false;
    }
    return;
  }
  if (message.type === 'trust-ca-terminal-opened') {
    writeOutput(message.message ?? 'A terminal opened for Fix SSL. Approve the macOS prompt there.');
    outputVisibility.finishCommand();
    if (statusSummary) statusSummary.textContent = 'Fix SSL is waiting for approval in Terminal.';
    return;
  }
  if (message.type === 'extension-setup-complete') {
    if (runtimeHelp) runtimeHelp.hidden = true;
    if (setupExtension) setupExtension.disabled = false;
    writeOutput(
      `Local extension source is ready at ${message.path}.\n\nTo switch: in Podman Desktop open Extensions → Installed, remove the custom OCI extension, then open Extensions → Local Extensions and add this checkout. This does not remove the OCI extension automatically.`,
    );
    outputVisibility.finishCommand();
    if (statusSummary) statusSummary.textContent = 'Local extension source is ready; finish the one-time switch in Podman Desktop.';
    return;
  }
  if (message.type === 'command-output') {
    appendOutput(message.text ?? '');
    return;
  }
  if (addSubscription && endsAddSubscription(message)) finishAddSubscription(addSubscription);
  if (message.type === 'attach-subscription-finished') return;
  if (message.type === 'action-finished') {
    if (lifecyclePending.finish(message.action)) {
      refreshLifecycleButtons();
      if (latestAddonStatus) renderAddons(latestAddonStatus);
    }
    return;
  }
  if (message.type === 'addon-finished') {
    if (message.addon) pendingAddons.delete(message.addon);
    refreshLifecycleButtons();
    if (latestAddonStatus) renderAddons(latestAddonStatus);
    return;
  }
  if (message.type === 'addon-batch-finished') {
    clearBatchState();
    refreshLifecycleButtons();
    if (latestAddonStatus) renderAddons(latestAddonStatus);
    return;
  }
  if (message.type === 'addon-batch-result') {
    clearBatchState();
    if (latestAddonStatus) renderAddons(latestAddonStatus);
    const succeeded = message.succeeded ?? [];
    const failed = message.failed ?? [];
    writeOutput(message.message ?? 'Add-on deployment finished.');
    if (statusSummary) {
      statusSummary.textContent = failed.length
        ? `Deployed ${succeeded.length} add-ons; ${failed.length} failed or were skipped.`
        : `Deployed ${succeeded.length} add-ons.`;
    }
    if (failed.length && statusDot) statusDot.className = 'status-dot error';
    outputVisibility.finishCommand();
    return;
  }
  if (message.type === 'command-result' || message.type === 'addon-result') {
    if (message.type === 'command-result' && lifecyclePending.finish(message.action)) {
      refreshLifecycleButtons();
      if (latestAddonStatus) renderAddons(latestAddonStatus);
    }
    writeOutput([message.stdout, message.stderr].filter(Boolean).join('\n'));
    const actionLabel = message.action === 'trust-ca' ? 'Fix SSL' : formatState(message.action ?? 'command');
    if (statusSummary) statusSummary.textContent = `${actionLabel} completed`;
    if (message.action === 'install-cli') {
      pythonCliInstall = undefined;
      pythonCliCheckInProgress = false;
      if (installCli) installCli.disabled = false;
    }
    if (message.action === 'update-cli' && updateCli) updateCli.disabled = false;
    outputVisibility.finishCommand();
    return;
  }
  if (message.type === 'command-error') {
    if (!message.addon && lifecyclePending.finish(message.action)) {
      refreshLifecycleButtons();
      if (latestAddonStatus) renderAddons(latestAddonStatus);
    }
    writeOutput(message.message ?? 'Command failed.');
    if (message.action === 'install-cli') {
      pythonCliCheckInProgress = false;
      if (installCli) installCli.disabled = false;
      if (checkPythonCli) checkPythonCli.disabled = false;
    }
    if (message.action === 'status' && fixSslButton) fixSslButton.hidden = true;
    if (message.action === 'update-cli' && updateCli) updateCli.disabled = false;
    if (message.action === 'setup-extension') {
      if (setupExtension) setupExtension.disabled = false;
      if (runtimeHelp) runtimeHelp.hidden = true;
    }
    if (message.addon) pendingAddons.delete(message.addon);
    if (message.addon || deployAllAddonsInProgress) {
      // Batch failures arrive as command-error per add-on but the batch keeps running.
      if (latestAddonStatus) renderAddons(latestAddonStatus);
    }
    if (statusDot) statusDot.className = 'status-dot error';
    if (statusSummary) {
      const actionLabel = message.action === 'trust-ca' ? 'Fix SSL' : formatState(message.action ?? 'command');
      statusSummary.textContent = `${actionLabel} failed. See command output for recovery steps.`;
    }
    outputVisibility.finishCommand();
  }
});

if (desktopApi) {
  desktopApi.postMessage({ type: 'ready' });
} else {
  postToHost({ type: 'ready' });
}
