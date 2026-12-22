import * as fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ExtensionContext, WebviewPanel } from '@podman-desktop/api';
import * as extensionApi from '@podman-desktop/api';
import {
  AapDemoService,
  type AddonAction,
  type AapDemoAction,
  type AapDemoSettings,
} from './aap-demo-service';
import { AddonRunGuard, isLifecycleAction } from './addon-run-guard';
import { formatAapDemoActionError, formatCommandError } from './command-error';
import { readAoOpenAiKey } from './ao-key';
import { readKeycloakLogins } from './keycloak-logins';
import { CommandExecutionError, CommandRunner, type CommandRunnerOptions } from './command-runner';
import { detectCliVersion } from './cli-version';
import {
  canInvokeCli,
  createPythonCliCommandProbe,
  inspectPythonCliReadiness,
  missingCliMessage,
  shouldAutomaticallyInstallCli,
} from './cli-readiness';
import { applyCrcResourceSettings } from './crc-config';
import { filterAddonsForPlatform, getAddonUnsupportedMessage } from './addon-platform';
import { isDashboardRequestMessage, type AoLlmProvider, type DashboardPythonCliInstallMessage } from './dashboard-protocol';
import { augmentPath, resolveConfiguredExecutable, resolveExecutablePath } from './executable-path';
import { openExternalUrl } from './external-open';
import { forwardHostEnvironment, resolveHostCommand } from './host-command';
import {
  deleteHostFile,
  hasHostFile,
  readHostFile,
  readHostFileBuffer,
  saveHostFile,
} from './host-file';
import { isLocalExtensionCheckout } from './extension-updater';
import { ExtensionSourceService, MissingRuntimeError } from './extension-source-service';
import { resolveExtensionInstallLocation } from './extension-source';
import {
  getRuntimeInstallPlan,
  launchRuntimeInstall,
} from './runtime-installer';
import {
  PythonCliInstaller,
  refreshWindowsPythonCliPath,
  resolveWindowsPipxAapDemoPython,
} from './python-cli-installer';
import { pipxActionArgs, pipxActionCommand, type PythonCliToolState } from './python-cli-setup';
import { launchTrustCaInTerminal } from './trust-ca-terminal';
import { checkPrerequisites, pullSecretCandidates, type PrerequisiteStatus } from './prerequisites';
import { isValidPullSecret } from './pull-secret';
import { validateSubscriptionCredentials } from './webview/credentials-ui';
import { runSubscriptionAttachFlow, type OfferCredentialsOptions } from './subscription-flow';
import { ProbeCache } from './probe-cache';
import { shouldApplyCrcResourceSettings } from './lifecycle';
import {
  mergeAvailableAddons,
  parseAddonNamesOutput,
  parseAvailableAddonsOutput,
  parseStatusOutput,
} from './status-parser';
import { formatStatusBarText } from './status-bar';
import {
  containsMissingSubscriptionWarning,
  missingSubscriptionWarningMessage,
} from './subscription-warning';
import {
  formatSubscriptionCredentials,
  parseSubscriptionCredentials,
} from './subscription-credentials';
import {
  attachRedHatSubscription,
  attachRedHatSubscriptionManifest,
  formatSubscriptionAttachmentError,
  getControllerSubscriptionStatus,
  withTlsRetry,
  createCurlControllerRequester,
} from './subscription-attach';
import { cleanTerminalOutput } from './terminal-output';

type NavigationWithExtensionsCatalog = typeof extensionApi.navigation & {
  navigateToExtensionsCatalog?: (options: { searchTerm?: string }) => Promise<void>;
};

function isOpenShiftLocalExtensionAvailable(): boolean {
  return Boolean(
    extensionApi.extensions.getExtension('redhat.openshift-local') ??
    extensionApi.extensions.getExtension('crc-org.crc-extension'),
  );
}

async function renderWebviewHtml(
  panel: WebviewPanel,
  extensionContext: ExtensionContext,
): Promise<string> {
  const htmlPath = path.join(extensionContext.extensionUri.fsPath, 'media', 'index.html');
  let html = await fs.readFile(htmlPath, 'utf8');
  const resourcePattern = /(src|href)="(\.\/[^\"]+)"/g;

  html = html.replace(resourcePattern, (_match, attribute: string, resourcePath: string) => {
    const localPath = resourcePath.slice(2);
    const resourceUri = extensionApi.Uri.joinPath(
      extensionContext.extensionUri,
      'media',
      ...localPath.split('/'),
    );
    return `${attribute}="${panel.webview.asWebviewUri(resourceUri)}"`;
  });

  return html;
}

async function checkCrc(crcCommand: string): Promise<void> {
  const crcPath = resolveExecutablePath(crcCommand);
  if (!crcPath) {
    console.warn('[aap-demo] OpenShift Local (CRC) was not detected; see the Status card for the Podman Desktop install action.');
    return;
  }

  console.log(`[aap-demo] OpenShift Local found at ${crcPath}`);
}

export async function activate(extensionContext: ExtensionContext): Promise<void> {
  const runner = new CommandRunner();
  const extensionPath = extensionContext.extensionUri.fsPath;
  const localExtensionCheckout = isLocalExtensionCheckout(extensionPath);
  const configuration = extensionApi.configuration.getConfiguration('aap-demo');
  const configuredCliPath = configuration.get('cliPath', 'aap-demo').trim() || 'aap-demo';
  const configuredSubscriptionManifestPath = process.env.REDHAT_SUBSCRIPTION_MANIFEST_FILE?.trim()
    || configuration.get('subscriptionManifestPath', '').trim();
  const subscriptionManifestPath = configuredSubscriptionManifestPath === '~'
    ? os.homedir()
    : configuredSubscriptionManifestPath.startsWith('~/') || configuredSubscriptionManifestPath.startsWith('~\\')
      ? path.join(os.homedir(), configuredSubscriptionManifestPath.slice(2))
      : configuredSubscriptionManifestPath;
  const extensionInstallLocationSetting = configuration.get(
    'extensionInstallLocation',
    '~/.aap-demo-podman-desktop-extension',
  );
  const extensionInstallLocation = resolveExtensionInstallLocation(extensionInstallLocationSetting);
  const aoLlmModel = configuration.get('aoLlmModel', 'gpt-5.6-luna').trim() || 'gpt-5.6-luna';
  const aoLlmBaseUrl = configuration.get('aoLlmBaseUrl', 'https://api.openai.com/v1').trim() || 'https://api.openai.com/v1';
  const configuredAoLlmApiKeyFile = configuration.get('aoLlmApiKeyFile', '').trim();
  const defaultAoLlmApiKeyFile = process.env.AO_LLM_API_KEY_FILE || path.join(
    process.env.AAP_DEMO_DIR || path.join(os.homedir(), '.aap-demo'),
    'ao',
    'llm-api-key',
  );
  const aoLlmApiKeyFileSetting = configuredAoLlmApiKeyFile || defaultAoLlmApiKeyFile;
  const aoLlmApiKeyFile = aoLlmApiKeyFileSetting === '~'
    ? os.homedir()
    : aoLlmApiKeyFileSetting.startsWith('~/') || aoLlmApiKeyFileSetting.startsWith('~\\')
      ? path.join(os.homedir(), aoLlmApiKeyFileSetting.slice(2))
      : aoLlmApiKeyFileSetting;
  const galaxyTokenFile = process.env.GALAXY_TOKEN_FILE || path.join(
    process.env.AAP_DEMO_DIR || path.join(os.homedir(), '.aap-demo'),
    'galaxy-token',
  );
  const crcPath = configuration.get('crcPath', 'crc');
  const initialPath = augmentPath();
  const settings: AapDemoSettings = {
    cpus: configuration.get('cpus', 8),
    environment: process.env,
    pullSecretPath: configuration.get('pullSecretPath', ''),
    memory: configuration.get('memory', 24_576),
    pathValue: process.platform === 'win32' ? await refreshWindowsPythonCliPath(runner, initialPath) : initialPath,
    skipCache: true,
  };
  let windowsAapDemoPythonPath = process.platform === 'win32' && configuredCliPath === 'aap-demo'
    ? await resolveWindowsPipxAapDemoPython(runner, settings.pathValue ?? '', process.env)
    : undefined;
  settings.cliArgsPrefix = windowsAapDemoPythonPath ? ['-m', 'aap_demo'] : undefined;
  // The Python CLI prefers ~/.config/aap-demo/pull-secret.txt; the legacy ~/.aap-demo
  // location stays discoverable (see pullSecretCandidates) but new saves go here.
  const pullSecretFile = settings.pullSecretPath?.trim() || path.join(
    os.homedir(),
    '.config',
    'aap-demo',
    'pull-secret.txt',
  );
  const configuredSubscriptionCredentialsFile = process.env.REDHAT_SUBSCRIPTION_CREDENTIALS_FILE?.trim();
  const subscriptionCredentialsFile = configuredSubscriptionCredentialsFile || path.join(
    os.homedir(),
    '.aap-demo',
    'redhat-subscription-credentials',
  );
  const subscriptionCredentialsSecretKey = 'redhat-subscription-credentials';
  let currentSubscriptionStatus: PrerequisiteStatus['subscription'];
  const loadSavedSubscriptionCredentials = async () => {
    let savedSecret: string | undefined;
    try {
      savedSecret = await extensionContext.secrets.get(subscriptionCredentialsSecretKey);
    } catch {
      // Fall back to the protected credential file if the secure store is unavailable.
    }
    const secretCredentials = savedSecret ? parseSubscriptionCredentials(savedSecret) : undefined;
    if (secretCredentials) {
      if (!configuredSubscriptionCredentialsFile) {
        try {
          await deleteHostFile(runner, subscriptionCredentialsFile, settings.pathValue, process.env);
        } catch (error) {
          console.warn(`[aap-demo] Could not remove migrated subscription credentials file: ${formatCommandError(error)}`);
        }
      }
      return secretCredentials;
    }

    const legacyCredentialsFile = await readHostFile(
      runner,
      subscriptionCredentialsFile,
      settings.pathValue,
      process.env,
    );
    const legacyCredentials = legacyCredentialsFile
      ? parseSubscriptionCredentials(legacyCredentialsFile)
      : undefined;
    if (!legacyCredentials) return undefined;

    try {
      await extensionContext.secrets.store(
        subscriptionCredentialsSecretKey,
        formatSubscriptionCredentials(legacyCredentials.username, legacyCredentials.password),
      );
      if (!configuredSubscriptionCredentialsFile) {
        try {
          await deleteHostFile(runner, subscriptionCredentialsFile, settings.pathValue, process.env);
        } catch (error) {
          console.warn(`[aap-demo] Could not remove migrated subscription credentials file: ${formatCommandError(error)}`);
        }
      }
    } catch {
      // The protected file remains available if Podman Desktop secret storage is unavailable.
    }
    return legacyCredentials;
  };
  // Podman Desktop may keep these promises pending until the toast is dismissed, so purely
  // informational notifications must never be awaited (they would hold locks and pending UI).
  const notifyInformation = (message: string): void => {
    try {
      void Promise.resolve(extensionApi.window.showInformationMessage(message)).catch(() => {});
    } catch {
      // ignore
    }
  };
  const notifyWarning = (message: string): void => {
    try {
      void Promise.resolve(extensionApi.window.showWarningMessage(message)).catch(() => {});
    } catch {
      // ignore
    }
  };
  const saveSubscriptionCredentials = async (username: string, password: string): Promise<void> => {
    const contents = formatSubscriptionCredentials(username, password);
    try {
      await extensionContext.secrets.store(subscriptionCredentialsSecretKey, contents);
    } catch {
      await saveHostFile(runner, subscriptionCredentialsFile, settings.pathValue, process.env, contents);
      notifyWarning(
        'Podman Desktop secure storage is unavailable. The Red Hat credentials were saved in the protected local credentials file instead.',
      );
      return;
    }

    if (!configuredSubscriptionCredentialsFile) {
      try {
        await deleteHostFile(runner, subscriptionCredentialsFile, settings.pathValue, process.env);
      } catch (error) {
        console.warn(`[aap-demo] Could not remove migrated subscription credentials file: ${formatCommandError(error)}`);
      }
    }
  };
  void loadSavedSubscriptionCredentials().catch(error => {
    console.warn(`[aap-demo] Could not load saved Red Hat subscription credentials: ${formatCommandError(error)}`);
  });
  const findValidPullSecret = async (): Promise<string | undefined> => {
    for (const candidate of pullSecretCandidates(settings.pullSecretPath)) {
      const contents = await readHostFile(runner, candidate, settings.pathValue, process.env);
      if (contents && isValidPullSecret(contents)) {
        settings.resolvedPullSecretPath = candidate;
        return candidate;
      }
    }
    settings.resolvedPullSecretPath = undefined;
    return undefined;
  };
  const resolveCliPath = (): string => process.env.FLATPAK_ID
    ? configuredCliPath
    : process.platform === 'win32' && configuredCliPath === 'aap-demo'
      ? windowsAapDemoPythonPath ?? configuredCliPath
      : resolveConfiguredExecutable(configuredCliPath, settings.pathValue);
  const service = new AapDemoService(runner, resolveCliPath, settings);
  // Capability and readiness probes spawn subprocesses; cache them across the 30s status poll.
  // Negative capability results expire quickly so a transient timeout cannot disable a feature
  // for the whole session, and everything is dropped after the CLI is installed or updated.
  const capabilityTtl = { positiveMs: 10 * 60_000, negativeMs: 30_000 };
  const autoAttachCapability = new ProbeCache<boolean>(capabilityTtl);
  // Only probed while the cluster reports untrusted TLS, so re-checking a negative result is cheap.
  const trustCaCapability = new ProbeCache<boolean>({ positiveMs: 10 * 60_000, negativeMs: 0 });
  const readinessCache = new ProbeCache<Awaited<ReturnType<typeof inspectPythonCliReadiness>>>({
    positiveMs: 5 * 60_000,
    negativeMs: 5 * 60_000,
  });
  const invalidateCliProbes = (): void => {
    autoAttachCapability.clear();
    trustCaCapability.clear();
    readinessCache.clear();
  };
  const supportsAutoAttachSubscription = (): Promise<boolean> => autoAttachCapability.get(
    () => service.supportsAutoAttachSubscription(),
    supported => supported,
  );
  const supportsTrustCa = (): Promise<boolean> => trustCaCapability.get(
    () => service.supportsTrustCa(),
    supported => supported,
  );
  const inspectReadiness = (): Promise<Awaited<ReturnType<typeof inspectPythonCliReadiness>>> => readinessCache.get(
    () => inspectPythonCliReadiness(
      configuredCliPath, settings.pathValue ?? '', process.env, process.platform, runner,
    ),
    () => true,
  );
  const canInvokeConfiguredCli = async (): Promise<boolean> => process.platform === 'win32'
    && configuredCliPath === 'aap-demo'
    ? Boolean(windowsAapDemoPythonPath)
    : canInvokeCli(configuredCliPath, settings.pathValue, process.env, process.platform, runner);
  const cliAvailable = await canInvokeConfiguredCli();
  const cliVersion = cliAvailable
    ? await detectCliVersion(runner, resolveCliPath(), settings.pathValue, process.env, settings.cliArgsPrefix)
    : 'unknown';
  let currentCliVersion = cliVersion;
  const cliTool = extensionApi.cli.createCliTool({
    name: 'aap-demo',
    displayName: 'AAP Demo CLI',
    markdownDescription: 'The command-line interface for the local AAP Demo environment.',
    images: {},
    version: cliVersion,
    path: resolveCliPath(),
  });
  extensionContext.subscriptions.push(cliTool);
  try {
    await configuration.update('cliVersion', cliVersion);
  } catch (error) {
    console.warn('[aap-demo] Could not persist the detected CLI version', error);
  }
  let panel: WebviewPanel | undefined;
  let pahTokenResolver: ((token: string | undefined) => void) | undefined;
  let subscriptionCredentialsRequest: {
    id: string;
    resolve: (credentials: { username: string; password: string } | undefined) => void;
  } | undefined;
  let subscriptionCredentialsRequestCounter = 0;
  let pullSecretResolver: ((pullSecret: string | undefined) => void) | undefined;
  const postDashboardMessage = async (message: unknown): Promise<boolean> => {
    const currentPanel = panel;
    if (!currentPanel) return false;
    const delivered = await currentPanel.webview.postMessage(message);
    if (!delivered) {
      console.warn('[aap-demo] Dashboard webview did not accept a message', message);
    }
    return delivered;
  };
  const requestPahToken = async (): Promise<string | undefined> => {
    if (!panel) {
      return extensionApi.window.showInputBox({
        title: 'Private Automation Hub',
        prompt: 'Paste the Offline Token from Red Hat Automation Hub. It will be saved securely to ~/.aap-demo/galaxy-token.',
        password: true,
        ignoreFocusOut: true,
        placeHolder: 'Offline Token',
        validateInput: value => value.trim() ? undefined : 'An Offline Token is required.',
      });
    }
    return new Promise(resolve => {
      pahTokenResolver = resolve;
      void postDashboardMessage({ type: 'pah-token-request' });
    });
  };
  const requestPullSecret = async (): Promise<string | undefined> => {
    if (!panel) {
      return extensionApi.window.showInputBox({
        title: 'Red Hat pull secret',
        prompt: `Paste the pull secret JSON. It will be saved securely to ${pullSecretFile}.`,
        password: true,
        ignoreFocusOut: true,
        placeHolder: 'Pull secret JSON',
        validateInput: value => isValidPullSecret(value.trim())
          ? undefined
          : 'Paste valid pull-secret JSON containing an auths object.',
      });
    }
    return new Promise(resolve => {
      pullSecretResolver = resolve;
      void postDashboardMessage({ type: 'pull-secret-request' });
    });
  };
  const requestSubscriptionCredentials = async (
    failure?: string,
  ): Promise<{ username: string; password: string } | undefined> => {
    if (!panel) {
      const username = await extensionApi.window.showInputBox({
        title: 'Red Hat subscription credentials',
        prompt: 'Enter your Red Hat account username or email. Podman Desktop will save it in secure secret storage.',
        ignoreFocusOut: true,
        placeHolder: 'username@example.com',
        validateInput: value => value.trim() ? undefined : 'A Red Hat username is required.',
      });
      if (username === undefined) return undefined;
      const password = await extensionApi.window.showInputBox({
        title: 'Red Hat subscription credentials',
        prompt: 'Enter your Red Hat account password. Podman Desktop will save it in secure secret storage.',
        password: true,
        ignoreFocusOut: true,
        validateInput: value => value ? undefined : 'A Red Hat password is required.',
      });
      return password === undefined ? undefined : { username, password };
    }
    subscriptionCredentialsRequest?.resolve(undefined);
    const id = `subscription-credentials-${++subscriptionCredentialsRequestCounter}`;
    return new Promise(resolve => {
      subscriptionCredentialsRequest = { id, resolve };
      void postDashboardMessage({
        type: 'subscription-credentials-request',
        requestId: id,
        ...(failure ? { failure } : {}),
      }).then(delivered => {
        if (!delivered && subscriptionCredentialsRequest?.id === id) {
          subscriptionCredentialsRequest = undefined;
          resolve(undefined);
        }
      });
    });
  };
  const offerSubscriptionCredentials = async (
    { replaceExisting = false, failure }: Partial<OfferCredentialsOptions> = {},
  ): Promise<boolean> => {
    const existingCredentials = await loadSavedSubscriptionCredentials();
    if (existingCredentials && replaceExisting) {
      const replace = await extensionApi.window.showWarningMessage(
        `Attaching a Red Hat subscription with the saved credentials failed${failure ? `: ${failure}` : '.'}\nEnter new Red Hat credentials to replace them?`,
        'Replace credentials',
        'Cancel',
      );
      if (replace !== 'Replace credentials') return false;
    } else if (existingCredentials) {
      const replace = await extensionApi.window.showWarningMessage(
        missingSubscriptionWarningMessage,
        'Replace credentials',
        'Keep existing',
      );
      if (replace !== 'Replace credentials') return true;
    } else {
      notifyWarning(missingSubscriptionWarningMessage);
    }

    const credentials = await requestSubscriptionCredentials(replaceExisting ? failure : undefined);
    if (
      !credentials
      || validateSubscriptionCredentials(credentials.username, credentials.password)
    ) return false;
    const { username, password } = credentials;

    try {
      await saveSubscriptionCredentials(username, password);
      if (await supportsAutoAttachSubscription()) {
        try {
          await service.saveRedHatSubscriptionLogin(username, password);
        } catch {
          notifyWarning(
            'Credentials were saved for this extension, but not in aap-demo’s OS credential store. Unlock the credential store and retry if you want the CLI to reuse them automatically.',
          );
        }
      }
      notifyInformation(
        'Red Hat subscription credentials saved. Attaching the subscription now.',
      );
      return true;
    } catch (error) {
      const message = formatCommandError(error);
      notifyWarning(`Could not save Red Hat subscription credentials: ${message}`);
      return false;
    }
  };
  const resolveSubscriptionController = async (statusOutput?: string, { fresh = false } = {}) => {
    let status = parseStatusOutput(fresh ? '' : statusOutput ?? '');
    if (fresh || !status.routes[0] || !status.credentials[0] || !status.ingressCaFile) {
      const currentStatus = parseStatusOutput((await service.run('status', undefined, undefined, fresh)).stdout);
      status = {
        ...status,
        routes: status.routes.length ? status.routes : currentStatus.routes,
        credentials: status.credentials.length ? status.credentials : currentStatus.credentials,
        ingressCaFile: status.ingressCaFile ?? currentStatus.ingressCaFile,
      };
    }
    const controllerUrl = status.routes[0];
    const usable = status.credentials.filter(credential =>
      credential.namespace !== 'aap-monitoring' && credential.password,
    );
    const controllerCredentials = usable.find(credential => credential.username === 'admin')
      ?? usable[0];
    if (!controllerUrl || !controllerCredentials) {
      throw new Error('AAP route or admin credentials were not found in aap-demo status output.');
    }
    const ingressCaCandidates = [
      status.ingressCaFile,
      path.join(os.homedir(), '.local', 'state', 'aap-demo', 'certs', 'crc-ingress-ca.crt'),
      path.join(os.homedir(), '.aap-demo', 'ca-bundle.crt'),
    ].filter((candidate, index, candidates): candidate is string => (
      Boolean(candidate) && candidates.indexOf(candidate) === index
    ));
    // Trust every readable CA so a stale first candidate cannot mask a valid later one.
    const caFiles: string[] = [];
    const caContents: string[] = [];
    for (const candidate of ingressCaCandidates) {
      const contents = await readHostFile(runner, candidate, settings.pathValue, process.env);
      if (contents?.includes('-----BEGIN CERTIFICATE-----') && !caContents.includes(contents)) {
        caFiles.push(candidate);
        caContents.push(contents);
      }
    }
    return {
      url: controllerUrl,
      username: controllerCredentials.username,
      password: controllerCredentials.password,
      ...(caContents.length ? { ca: caContents } : {}),
      caFiles,
    };
  };
  const subscriptionRequester = (statusOutput?: string) => withTlsRetry(
    () => resolveSubscriptionController(statusOutput, { fresh: true }),
    createCurlControllerRequester(runner, settings.pathValue, process.env),
  );
  const attachSubscription = async (
    statusOutput?: string,
    { explicit = false }: { explicit?: boolean } = {},
  ): Promise<string | undefined> => {
    const controller = await resolveSubscriptionController(statusOutput);
    const requestJson = subscriptionRequester(statusOutput);
    const currentSubscription = await getControllerSubscriptionStatus(controller, requestJson);
    if (currentSubscription.licensed) {
      const suffix = currentSubscription.subscriptionName ? ` (${currentSubscription.subscriptionName})` : '';
      return `Red Hat subscription is already attached${suffix}.`;
    }

    if (subscriptionManifestPath) {
      const manifest = await readHostFileBuffer(
        runner,
        subscriptionManifestPath,
        settings.pathValue,
        process.env,
      );
      if (!manifest) {
        throw new Error(`Could not read the subscription manifest file: ${subscriptionManifestPath}`);
      }
      const result = await attachRedHatSubscriptionManifest({ controller, manifest, requestJson });
      const suffix = result.subscriptionName ? ` (${result.subscriptionName})` : '';
      return `Red Hat subscription manifest attached${suffix}.`;
    }

    return runSubscriptionAttachFlow({
      explicit,
      loadSaved: loadSavedSubscriptionCredentials,
      offerCredentials: offerSubscriptionCredentials,
      hasCliSavedLogin: async () => await supportsAutoAttachSubscription()
        && await service.hasSavedRedHatSubscriptionLogin(),
      formatError: formatSubscriptionAttachmentError,
      attachWith: async subscriptionCredentials => {
        const result = await attachRedHatSubscription({
          controller,
          subscription: subscriptionCredentials,
          requestJson,
        });
        const suffix = result.subscriptionName ? ` (${result.subscriptionName})` : '';
        return result.status === 'already-attached'
          ? `Red Hat subscription is already attached${suffix}.`
          : `Red Hat subscription attached${suffix}.`;
      },
    });
  };
  const getPrerequisites = async () => {
    const [resolvedPullSecretPath, pythonCli] = await Promise.all([
      findValidPullSecret(),
      inspectReadiness(),
    ]);
    const prerequisites = checkPrerequisites({
      cliPath: resolveCliPath(),
      crcExtensionAvailable: isOpenShiftLocalExtensionAvailable(),
      crcPath,
      cliVersion: currentCliVersion,
      pullSecretExists: Boolean(resolvedPullSecretPath),
      pullSecretResolvedPath: resolvedPullSecretPath,
      ...settings,
    }, settings.pathValue);
    return {
      ...prerequisites,
      ...(currentSubscriptionStatus ? { subscription: currentSubscriptionStatus } : {}),
      pythonCli,
      cli: pythonCli.aapDemo
        ? {
          available: true,
          ...(configuredCliPath === 'aap-demo' && pythonCli.pipxManagedAapDemo
            ? { updateAvailable: true }
            : {}),
          path: resolveCliPath(),
          version: currentCliVersion,
        }
        : { available: false },
      ready: pythonCli.aapDemo && prerequisites.crc.available && prerequisites.pullSecret.exists
        && prerequisites.cpus.valid && prerequisites.memory.valid,
    };
  };
  const refreshPrerequisites = async (): Promise<void> => {
    await postDashboardMessage({
      type: 'prerequisites',
      prerequisites: await getPrerequisites(),
    });
  };
  const statusBar = extensionApi.window.createStatusBarItem(extensionApi.StatusBarAlignLeft, 100);
  statusBar.text = 'AAP Demo: Unknown';
  statusBar.tooltip = 'Open the AAP Demo dashboard';
  statusBar.command = 'aap-demo.openDashboard';
  statusBar.show();
  extensionContext.subscriptions.push(statusBar);
  extensionContext.subscriptions.push(extensionApi.extensions.onDidChange(() => {
    void refreshPrerequisites();
  }));

  let automaticCliRepairAttempted = false;
  interface AddonSnapshot {
    available: string[];
    enabled?: string[];
    keycloakLogins: Awaited<ReturnType<typeof readKeycloakLogins>>;
  }
  const slowStatusQueryIntervalMs = 120_000;
  let lastSlowStatusQueryAt = 0;
  let addonSnapshot: AddonSnapshot = { available: [], keycloakLogins: [] };
  let pollRefreshRequested = false;
  let statusRunsInFlight = 0;
  const loadAddonSnapshot = async (): Promise<AddonSnapshot> => {
    const snapshot: AddonSnapshot = { available: [], keycloakLogins: [] };
    try {
      snapshot.available = parseAvailableAddonsOutput((await service.listAvailableAddons()).stdout);
    } catch (error) {
      console.warn(`[aap-demo] Could not list available add-ons: ${formatCommandError(error)}`);
      return snapshot;
    }
    if (!snapshot.available.some(addon => addon === 'fleet' || addon === 'keycloak')) return snapshot;
    try {
      const enabledResult = await service.listEnabledAddons();
      if (enabledResult.exitCode === 0) {
        const enabledNames = parseAddonNamesOutput(enabledResult.stdout);
        if (enabledNames) {
          snapshot.enabled = enabledNames;
          if (enabledNames.includes('keycloak')) {
            snapshot.keycloakLogins = await readKeycloakLogins(runner, settings.pathValue, process.env);
          }
        }
      }
    } catch (error) {
      console.warn(`[aap-demo] Could not read configured add-ons: ${formatCommandError(error)}`);
    }
    return snapshot;
  };
  const applyAddonSnapshot = (status: ReturnType<typeof parseStatusOutput>, snapshot: AddonSnapshot): void => {
    if (!snapshot.available.length) return;
    status.addons = mergeAvailableAddons(snapshot.available, status.addons);
    if (!snapshot.enabled) return;
    const enabledAddons = new Set(snapshot.enabled);
    status.addons = status.addons.map(addon => (
      addon.name === 'fleet' || addon.name === 'keycloak'
        ? { ...addon, state: enabledAddons.has(addon.name) ? 'enabled' : 'disabled' }
        : addon
    ));
    if (enabledAddons.has('keycloak')) status.credentials.push(...snapshot.keycloakLogins);
  };
  const addonRunGuard = new AddonRunGuard();
  // eslint-disable-next-line prefer-const
  let runActionUnlocked: (action: AapDemoAction, idleState?: boolean) => Promise<void>;
  const runAction = async (action: AapDemoAction, idleState?: boolean): Promise<void> => {
    // status/diagnose never take the lock, so polling and nested status refreshes cannot deadlock.
    if (!isLifecycleAction(action)) {
      if (action !== 'status') {
        await runActionUnlocked(action, idleState);
        return;
      }
      statusRunsInFlight += 1;
      try {
        await runActionUnlocked(action, idleState);
      } finally {
        statusRunsInFlight -= 1;
      }
      return;
    }
    try {
      const outcome = await addonRunGuard.runLifecycle(action, () => runActionUnlocked(action, idleState));
      if (!outcome.ran) {
        const actionLabel = action === 'trust-ca' ? 'Fix SSL' : action;
        const message = addonRunGuard.isAddonActive
          ? `An add-on run is in progress; ${actionLabel} was ignored. Wait for it to finish and try again.`
          : `AAP Demo ${addonRunGuard.activeLifecycleAction ?? 'action'} is already running; ${actionLabel} was ignored.`;
        await postDashboardMessage({ type: 'command-error', action, message });
        if (!panel) notifyInformation(message);
      }
    } finally {
      // Always release the webview pending state, including dropped duplicates.
      await postDashboardMessage({ type: 'action-finished', action });
    }
  };
  runActionUnlocked = async (action: AapDemoAction, idleState?: boolean): Promise<void> => {
    const isPollRefresh = action === 'status' && pollRefreshRequested;
    pollRefreshRequested = false;
    const actionLabel = action === 'trust-ca' ? 'Fix SSL' : action;
    if (!await canInvokeConfiguredCli()) {
      const pipxAvailable = action === 'status' && configuredCliPath === 'aap-demo' && process.env.FLATPAK_ID
        ? (await inspectPythonCliReadiness(
            configuredCliPath, settings.pathValue ?? '', process.env, process.platform, runner,
          )).pipx
        : false;
      if (shouldAutomaticallyInstallCli({
        action,
        configuredPath: configuredCliPath,
        flatpakId: process.env.FLATPAK_ID,
        pipxAvailable,
        repairAlreadyAttempted: automaticCliRepairAttempted,
      })) {
        automaticCliRepairAttempted = true;
        await runCliMaintenance('install');
        return;
      }

      const message = missingCliMessage(configuredCliPath);
      statusBar.text = 'AAP Demo: CLI missing';
      statusBar.tooltip = message;
      await postDashboardMessage({ type: 'cli-missing' });
      await refreshPrerequisites();
      if (!panel && action !== 'status') {
        notifyWarning(message);
      }
      return;
    }

    if (action === 'trust-ca' && !await supportsTrustCa()) {
      const message = 'The configured aap-demo CLI does not advertise the trust-ca recovery command in --help.';
      await postDashboardMessage({ type: 'command-error', action, message });
      notifyWarning(message);
      return;
    }
    if (action === 'trust-ca' && process.platform === 'darwin') {
      try {
        await launchTrustCaInTerminal(resolveCliPath(), settings.pathValue ?? process.env.PATH ?? '');
        await postDashboardMessage({
          type: 'trust-ca-terminal-opened',
          action,
          message: 'A terminal opened for Fix SSL. Approve the macOS password or Keychain prompt there, then fully quit and reopen your browser.',
        });
        notifyInformation(
          'A terminal opened for AAP Demo Fix SSL. Approve the macOS prompt there.',
        );
      } catch (error) {
        const message = formatCommandError(error);
        await postDashboardMessage({ type: 'command-error', action, message });
        notifyWarning(`AAP Demo ${actionLabel} failed: ${message}`);
      }
      return;
    }

    if (action === 'start' || action === 'deploy') {
      const prerequisites = await getPrerequisites();
      if (!prerequisites.pullSecret.exists) {
        const enteredPullSecret = await requestPullSecret();
        if (enteredPullSecret === undefined) {
          await runAction('status');
          return;
        }
        if (!isValidPullSecret(enteredPullSecret.trim())) {
          notifyWarning(
            'The Red Hat pull secret must be valid JSON containing an auths object.',
          );
          await runAction('status');
          return;
        }
        try {
          await saveHostFile(
            runner,
            pullSecretFile,
            settings.pathValue,
            process.env,
            enteredPullSecret.trim(),
          );
          settings.resolvedPullSecretPath = pullSecretFile;
        } catch (error) {
          const message = formatCommandError(error);
          await postDashboardMessage({ type: 'command-error', action, message });
          notifyWarning(`Could not save the Red Hat pull secret: ${message}`);
          await runAction('status');
          return;
        }
      }
      if (!prerequisites.cpus.valid || !prerequisites.memory.valid) {
        const resourceDetails = [
          !prerequisites.cpus.valid
            ? `CPUs: ${prerequisites.cpus.value} (minimum ${prerequisites.cpus.minimum}); set aap-demo.cpus.`
            : undefined,
          !prerequisites.memory.valid
            ? `Memory: ${prerequisites.memory.value} MiB (minimum ${prerequisites.memory.minimum} MiB); set aap-demo.memory.`
            : undefined,
        ].filter((detail): detail is string => Boolean(detail));
        const resourceMessage = `AAP deployment cannot continue. ${resourceDetails.join(' ')}`;
        const settingsMessage = `${resourceMessage} Open Podman Desktop Settings → Extensions → AAP Demo, update the settings, then refresh status and try Deploy AAP again.`;
        if (panel) {
          await postDashboardMessage({ type: 'deploy-prerequisites', message: resourceMessage });
        } else {
          notifyWarning(settingsMessage);
        }
        return;
      }
    }

    try {
      let clusterState: Parameters<typeof shouldApplyCrcResourceSettings>[1] = 'unknown';
      if (action === 'deploy') {
        try {
          const statusResult = await service.run('status');
          clusterState = parseStatusOutput(statusResult.stdout).cluster.state;
        } catch {
          clusterState = 'unknown';
        }
      }
      if (shouldApplyCrcResourceSettings(action, clusterState)) {
        await applyCrcResourceSettings(runner, crcPath, {
          cpus: settings.cpus,
          environment: process.env,
          memory: settings.memory,
          pathValue: settings.pathValue,
        });
      }
      const commandOptions: CommandRunnerOptions = {
        onStdout: chunk => {
          console.log(`[aap-demo] ${chunk.trimEnd()}`);
          if (action !== 'status') {
            void postDashboardMessage({ type: 'command-output', stream: 'stdout', text: cleanTerminalOutput(chunk) });
          }
        },
        onStderr: chunk => {
          console.warn(`[aap-demo] ${chunk.trimEnd()}`);
          void postDashboardMessage({ type: 'command-output', stream: 'stderr', text: cleanTerminalOutput(chunk) });
        },
      };
      const result = action === 'deploy'
        && await supportsAutoAttachSubscription()
        ? await service.runDeployWithAutoAttachSubscription(commandOptions)
        : await service.run(action, idleState, commandOptions);

      if (action === 'status') {
        const status = parseStatusOutput(result.stdout);
        if (panel) {
          // Background polls reuse recent add-on and subscription queries; user-initiated
          // refreshes and post-action refreshes always query again.
          const reuseSlowQueries = isPollRefresh && Date.now() - lastSlowStatusQueryAt < slowStatusQueryIntervalMs;
          if (!reuseSlowQueries) {
            addonSnapshot = await loadAddonSnapshot();
            lastSlowStatusQueryAt = Date.now();
          }
          applyAddonSnapshot(status, addonSnapshot);
          if (status.cluster.state === 'running' && status.routes.length && status.credentials.length) {
            if (!reuseSlowQueries || !currentSubscriptionStatus) {
              currentSubscriptionStatus = undefined;
              try {
                const controller = await resolveSubscriptionController(result.stdout);
                const subscription = await getControllerSubscriptionStatus(
                  controller,
                  subscriptionRequester(result.stdout),
                );
                currentSubscriptionStatus = {
                  licensed: subscription.licensed,
                  ...(subscription.subscriptionName ? { name: subscription.subscriptionName } : {}),
                };
              } catch (error) {
                console.warn(
                  `[aap-demo] Could not check AAP subscription status: ${formatSubscriptionAttachmentError(error)}`,
                );
              }
            }
            if (currentSubscriptionStatus) status.subscription = currentSubscriptionStatus;
          } else {
            currentSubscriptionStatus = undefined;
          }
        } else {
          currentSubscriptionStatus = undefined;
        }
        if (currentCliVersion === 'unknown') {
          currentCliVersion = await detectCliVersion(
            runner,
            resolveCliPath(),
            settings.pathValue,
            process.env,
            settings.cliArgsPrefix,
          );
        }
        const reportedCliVersion = status.toolVersion?.trim();
        if (reportedCliVersion && reportedCliVersion.toLowerCase() !== 'unknown') {
          currentCliVersion = reportedCliVersion;
        } else {
          status.toolVersion = currentCliVersion;
        }
        status.addons = filterAddonsForPlatform(status.addons, process.platform, currentCliVersion);
        statusBar.text = formatStatusBarText(status);
        statusBar.tooltip = `Open the AAP Demo dashboard (${status.cluster.state})`;
        await postDashboardMessage({
          type: 'status',
          status,
          supportsTrustCa: Boolean(panel && status.cluster.state === 'running' && status.ingressCaTrust
            && status.ingressCaTrust !== 'trusted' && await supportsTrustCa()),
          supportsDeployAllAddons: process.platform !== 'win32',
          busy: addonRunGuard.busySnapshot(),
        });
        await refreshPrerequisites();
        return;
      }

      await postDashboardMessage({
        type: 'command-result',
        action,
        stdout: result.stdout,
        stderr: result.stderr,
      });
      let completionMessage = `AAP Demo ${actionLabel} completed.`;
      // Only recover when the CLI reported that it did not attach a subscription itself;
      // otherwise a successful deploy must not trigger prompts or controller calls.
      if (action === 'deploy' && containsMissingSubscriptionWarning(`${result.stdout}\n${result.stderr}`)) {
        try {
          const subscriptionMessage = await attachSubscription(result.stdout);
          if (subscriptionMessage) {
            completionMessage = `${completionMessage} ${subscriptionMessage}`;
            const subscriptionSkipped = subscriptionMessage.includes('attachment skipped');
            await postDashboardMessage({
              type: 'command-output',
              stream: subscriptionSkipped ? 'stderr' : 'stdout',
              text: `${subscriptionMessage}\n`,
            });
          }
        } catch (error) {
          const message = formatSubscriptionAttachmentError(error);
          await postDashboardMessage({
            type: 'command-output',
            stream: 'stderr',
            text: `Red Hat subscription attachment failed: ${message}\n`,
          });
          notifyWarning(`Red Hat subscription attachment failed: ${message}`);
        }
      }
      notifyInformation(completionMessage);
      void runAction('status');
    } catch (error) {
      if (action === 'deploy' && error instanceof CommandExecutionError) {
        const deployOutput = `${error.stdout}\n${error.stderr}`;
        if (containsMissingSubscriptionWarning(deployOutput)) {
          try {
            const subscriptionMessage = await attachSubscription(deployOutput);
            if (subscriptionMessage && !subscriptionMessage.includes('attachment skipped')) {
              await postDashboardMessage({
                type: 'command-output',
                stream: 'stdout',
                text: `${subscriptionMessage}\nRetry Deploy to finish the deployment.\n`,
              });
              notifyInformation(
                `${subscriptionMessage} Retry Deploy to finish the deployment.`,
              );
              void runAction('status');
              return;
            }
          } catch (subscriptionError) {
            console.warn(`[aap-demo] Subscription recovery failed: ${formatSubscriptionAttachmentError(subscriptionError)}`);
          }
        }
      }
      const message = formatAapDemoActionError(action, formatCommandError(error), process.platform, resolveCliPath());
      await postDashboardMessage({ type: 'command-error', action, message });
      notifyWarning(`AAP Demo ${actionLabel} failed: ${message}`);
    }
  };

  // Keep status polling with the extension lifetime, not the dashboard panel,
  // so the status bar stays current on every supported host OS.
  const statusPoll = setInterval(() => {
    // Slow or Windows hosts can take longer than the interval; never stack status runs.
    if (statusRunsInFlight > 0) return;
    pollRefreshRequested = true;
    void runAction('status');
  }, 30_000);
  extensionContext.subscriptions.push({ dispose: () => clearInterval(statusPoll) });
  void runAction('status');

  const runCliPackageAction = (
    action: 'install' | 'reinstall' | 'upgrade',
    options: CommandRunnerOptions,
    windows?: PythonCliToolState,
  ) => {
    if (process.platform === 'win32' && windows) {
      const invocation = pipxActionCommand(windows, action);
      const command = resolveExecutablePath(invocation.command, settings.pathValue) ?? invocation.command;
      return runner.run(command, invocation.args, options);
    }
    const host = resolveHostCommand('pipx', settings.pathValue, process.env);
    if (process.env.FLATPAK_ID && !host.argsPrefix.includes('--host')) {
      throw new Error('Cannot run pipx on the host because flatpak-spawn is unavailable.');
    }
    const argsPrefix = forwardHostEnvironment(host.argsPrefix, options.env ?? {}, ['PATH']);
    return runner.run(host.command, [...argsPrefix, ...pipxActionArgs(action)], options);
  };

  const runCliMaintenance = async (mode: 'install' | 'update'): Promise<void> => {
    const action = mode === 'update' ? 'update-cli' : 'install-cli';
    const verb = mode === 'update' ? 'updated' : 'installed';
    const streamEnvironment: NodeJS.ProcessEnv = { ...process.env, PATH: settings.pathValue };
    for (const key of Object.keys(streamEnvironment)) {
      if (key.toUpperCase() === 'QUIET') delete streamEnvironment[key];
    }
    const streamOptions: CommandRunnerOptions = {
      env: streamEnvironment,
      onStdout: (chunk: string) => {
        console.log(`[aap-demo ${mode}] ${chunk.trimEnd()}`);
        void postDashboardMessage({ type: 'command-output', stream: 'stdout', text: cleanTerminalOutput(chunk) });
      },
      onStderr: (chunk: string) => {
        console.warn(`[aap-demo ${mode}] ${chunk.trimEnd()}`);
        void postDashboardMessage({ type: 'command-output', stream: 'stderr', text: cleanTerminalOutput(chunk) });
      },
    };
    invalidateCliProbes();
    try {
      const readiness = await inspectPythonCliReadiness(
        configuredCliPath, settings.pathValue ?? '', process.env, process.platform, runner,
      );
      let result;
      if (mode === 'install') {
        result = await runCliPackageAction(
          readiness.pipxManagedAapDemo ? 'reinstall' : 'install',
          streamOptions,
          readiness.windows,
        );
      } else {
        if (configuredCliPath !== 'aap-demo') {
          throw new Error('The pipx updater is unavailable for a custom aap-demo.cliPath. Update that executable with its package manager.');
        }
        if (!readiness.pipxManagedAapDemo) {
          throw new Error('The pipx-managed aap-demo package is not installed. Select Install aap-demo first.');
        }
        result = await runCliPackageAction('upgrade', streamOptions, readiness.windows);
      }
      invalidateCliProbes();
      await postDashboardMessage({ type: 'command-result', action, stdout: result.stdout, stderr: result.stderr });
      if (mode === 'install') await refreshPrerequisites();
      notifyInformation(`aap-demo ${verb}. Refreshing status.`);
      await runAction('status');
    } catch (error) {
      const message = formatCommandError(error);
      await postDashboardMessage({ type: 'command-error', action, message });
      notifyWarning(`aap-demo ${mode} failed: ${message}`);
    }
  };

  const pythonCliInstaller = new PythonCliInstaller(
    (command, args) => createPythonCliCommandProbe(settings.pathValue ?? '', process.env, process.platform, runner)(command, args),
    undefined,
    configuredCliPath,
    process.platform === 'win32' && configuredCliPath === 'aap-demo'
      ? async () => Boolean(await resolveWindowsPipxAapDemoPython(runner, settings.pathValue ?? '', process.env))
      : undefined,
  );
  let pythonCliInstallMessage: DashboardPythonCliInstallMessage | undefined;
  let pythonCliInstallInProgress = false;
  let pythonCliInstallCompletionFile: string | undefined;
  const monitorWindowsPythonCliInstall = async (
    completionFile: string,
    stage: DashboardPythonCliInstallMessage['stage'],
  ): Promise<void> => {
    const startedAt = Date.now();
    let outcome: string | undefined;
    while (pythonCliInstallCompletionFile === completionFile && Date.now() - startedAt < 15 * 60_000) {
      if (existsSync(completionFile)) {
        try {
          outcome = (await fs.readFile(completionFile, 'utf8')).replace(/^\uFEFF/, '').trim();
        } catch {
          // The installer may still be writing the marker.
        }
        if (outcome !== undefined) break;
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }

    if (pythonCliInstallCompletionFile !== completionFile) return;
    try {
      await fs.rm(completionFile, { force: true });
      invalidateCliProbes();
      settings.pathValue = await refreshWindowsPythonCliPath(runner, initialPath);
      if (configuredCliPath === 'aap-demo') {
        windowsAapDemoPythonPath = await resolveWindowsPipxAapDemoPython(runner, settings.pathValue ?? '', process.env);
        settings.cliArgsPrefix = windowsAapDemoPythonPath ? ['-m', 'aap_demo'] : undefined;
        if (windowsAapDemoPythonPath) {
          currentCliVersion = await detectCliVersion(
            runner, windowsAapDemoPythonPath, settings.pathValue ?? '', process.env, settings.cliArgsPrefix,
          );
          await configuration.update('cliVersion', currentCliVersion);
        }
      }
      await refreshPrerequisites();
      if (outcome === 'complete') {
        const readiness = await inspectPythonCliReadiness(
          configuredCliPath, settings.pathValue ?? '', process.env, process.platform, runner,
        );
        if (readiness.aapDemo) {
          pythonCliInstallMessage = {
            type: 'python-cli-install-complete', stage: 'aap-demo',
            message: 'Python 3.13 and aap-demo are installed and ready.',
          };
          await postDashboardMessage(pythonCliInstallMessage);
          await runAction('status');
          return;
        }
        outcome = 'The commands finished, but the aap-demo CLI is not available on PATH yet.';
      } else if (outcome?.startsWith('failed:')) {
        outcome = outcome.slice('failed:'.length).trim();
      } else if (!outcome) {
        outcome = 'The installer did not report completion within 15 minutes. Check the PowerShell window, then retry Install aap-demo.';
      }
      pythonCliInstallMessage = {
        type: 'python-cli-install-failed', stage,
        message: `Setup did not finish: ${outcome}\n\nCompleted steps are kept. Select Install aap-demo to retry the remaining setup.`,
      };
      await postDashboardMessage(pythonCliInstallMessage);
    } catch (error) {
      const message = formatCommandError(error);
      pythonCliInstallMessage = {
        type: 'python-cli-install-failed', stage,
        message: `Could not refresh the installed Python tools: ${message}. Select Install aap-demo to retry.`,
      };
      await postDashboardMessage(pythonCliInstallMessage);
    } finally {
      pythonCliInstallCompletionFile = undefined;
    }
  };
  const runWindowsPythonCliInstall = async (): Promise<void> => {
    if (pythonCliInstallInProgress || pythonCliInstallCompletionFile) return;
    pythonCliInstallInProgress = true;
    try {
      if (!panel) await extensionApi.commands.executeCommand('aap-demo.openDashboard');
      invalidateCliProbes();
      settings.pathValue = await refreshWindowsPythonCliPath(runner, initialPath);
      if (configuredCliPath === 'aap-demo') {
        windowsAapDemoPythonPath = await resolveWindowsPipxAapDemoPython(runner, settings.pathValue ?? '', process.env);
        settings.cliArgsPrefix = windowsAapDemoPythonPath ? ['-m', 'aap_demo'] : undefined;
      }
      const result = await pythonCliInstaller.run();
      const messageTypes = {
        started: 'python-cli-install-progress',
        'needs-refresh': 'python-cli-install-needs-refresh',
        complete: 'python-cli-install-complete',
        failed: 'python-cli-install-failed',
      } as const;
      pythonCliInstallMessage = {
        type: messageTypes[result.status],
        stage: result.stage,
        message: result.message,
        checkAgain: false,
      };
      await postDashboardMessage(pythonCliInstallMessage);
      if (result.status === 'complete') {
        await refreshPrerequisites();
        await runAction('status');
      } else if (result.status === 'started' && result.completionFile) {
        pythonCliInstallCompletionFile = result.completionFile;
        void monitorWindowsPythonCliInstall(result.completionFile, result.stage);
      }
    } catch (error) {
      const message = formatCommandError(error);
      await postDashboardMessage({ type: 'command-error', action: 'install-cli', message });
      notifyWarning(`aap-demo setup failed: ${message}`);
    } finally {
      pythonCliInstallInProgress = false;
    }
  };

  const runInstall = async (): Promise<void> => {
    if (process.platform === 'win32') {
      await runWindowsPythonCliInstall();
      return;
    }
    const readiness = await inspectPythonCliReadiness(
      configuredCliPath, settings.pathValue ?? '', process.env, process.platform, runner,
    );
    if (readiness.pipx) {
      await runCliMaintenance('install');
      return;
    }
    const message = [
      'Install pipx using the guidance below, open a fresh terminal, then retry Install aap-demo. If Podman Desktop still cannot find pipx, restart Podman Desktop to reload PATH.',
      ...readiness.installGuidance,
    ].join('\n');
    const posted = await postDashboardMessage({ type: 'python-cli-install-failed', stage: 'pipx', message });
    if (!posted) notifyWarning(message);
  };
  const runUpdate = async (): Promise<void> => runCliMaintenance('update');

  type ExtensionSourceOperation = 'setup-extension';
  let pendingExtensionSourceOperation: ExtensionSourceOperation | undefined;
  const sourceStreamOptions = (action: ExtensionSourceOperation) => ({
    onStdout: (chunk: string) => {
      console.log(`[aap-demo ${action}] ${chunk.trimEnd()}`);
      void postDashboardMessage({ type: 'command-output', stream: 'stdout', text: cleanTerminalOutput(chunk) });
    },
    onStderr: (chunk: string) => {
      console.warn(`[aap-demo ${action}] ${chunk.trimEnd()}`);
      void postDashboardMessage({ type: 'command-output', stream: 'stderr', text: cleanTerminalOutput(chunk) });
    },
  });

  const runExtensionSourceOperation = async (
    action: ExtensionSourceOperation,
  ): Promise<void> => {
    try {
      const checkoutPath = extensionInstallLocation;
      const sourceService = new ExtensionSourceService(runner, {
        checkoutPath,
        pathValue: settings.pathValue ?? '',
        pathExists: candidate => existsSync(candidate),
        gitMetadataExists: candidate => existsSync(path.join(candidate, '.git')),
      });
      const result = await sourceService.prepare(sourceStreamOptions(action));
      pendingExtensionSourceOperation = undefined;
      await postDashboardMessage({ type: 'command-result', action, stdout: result.stdout, stderr: result.stderr });
      await postDashboardMessage({ type: 'extension-setup-complete', path: checkoutPath });
      notifyInformation(
        'Local extension source is ready. Add it from Extensions → Local Extensions when you are ready to switch.',
      );
    } catch (error) {
      if (error instanceof MissingRuntimeError) {
        pendingExtensionSourceOperation = action;
        const installPlan = getRuntimeInstallPlan(settings.pathValue);
        const installAvailable = installPlan.status === 'ready';
        await postDashboardMessage({
          type: 'runtime-required',
          runtime: error.runtime,
          reason: error.reason,
          message: error.message,
          installAvailable,
          ...(installPlan.status === 'ready' ? { packageManager: installPlan.packageManager } : {}),
        });
        return;
      }
      pendingExtensionSourceOperation = undefined;
      const message = formatCommandError(error);
      await postDashboardMessage({ type: 'command-error', action, message });
      notifyWarning(`Extension setup failed: ${message}`);
    }
  };

  const runExtensionSetup = async (): Promise<void> => {
    await runExtensionSourceOperation('setup-extension');
  };

  const installExtensionRuntime = async (): Promise<void> => {
    const plan = getRuntimeInstallPlan(settings.pathValue);
    const runtimeLabel = 'Node.js 24 or newer and npm';
    if (plan.status !== 'ready') {
      await postDashboardMessage({
        type: 'runtime-install-unavailable',
        message: plan.status === 'package-manager-missing'
          ? `Could not find ${plan.packageManager}. Install ${runtimeLabel} manually, then restart Podman Desktop and try again.`
          : `Automatic installation of ${runtimeLabel} is only offered through Windows with WinGet. Install it manually, then restart Podman Desktop and try again.`,
      });
      return;
    }
    try {
      await launchRuntimeInstall(plan, undefined, settings.pathValue);
      await postDashboardMessage({ type: 'runtime-terminal-opened', packageManager: plan.packageManager });
    } catch (error) {
      await postDashboardMessage({
        type: 'runtime-install-unavailable',
        message: `${formatCommandError(error)} Install ${runtimeLabel} manually, then restart Podman Desktop and try again.`,
      });
    }
  };

  const checkExtensionRuntime = async (): Promise<void> => {
    if (!pendingExtensionSourceOperation) {
      await postDashboardMessage({
        type: 'runtime-install-unavailable',
        message: 'There is no pending local extension setup. Start setup again after installing Node.js and npm.',
      });
      return;
    }
    await runExtensionSourceOperation(pendingExtensionSourceOperation);
  };

  const runAddon = async (
    action: AddonAction,
    addon: string,
    llmProvider?: AoLlmProvider,
    options: { showNotifications?: boolean } = {},
  ): Promise<boolean> => {
    const showNotifications = options.showNotifications !== false;
    const unsupportedMessage = action === 'enable'
      ? getAddonUnsupportedMessage(addon, process.platform, currentCliVersion)
      : undefined;
    if (unsupportedMessage) {
      await postDashboardMessage({ type: 'command-error', action, addon, message: unsupportedMessage });
      if (showNotifications) {
        notifyWarning(`AAP Demo add-on ${addon} failed: ${unsupportedMessage}`);
      }
      return false;
    }

    if (!await canInvokeConfiguredCli()) {
      const message = missingCliMessage(configuredCliPath);
      statusBar.text = 'AAP Demo: CLI missing';
      statusBar.tooltip = message;
      await postDashboardMessage({ type: 'cli-missing' });
      await refreshPrerequisites();
      await postDashboardMessage({ type: 'command-error', action, addon, message });
      return false;
    }

    try {
      const hasGalaxyToken = action === 'enable' && addon === 'setup-pah'
        ? await hasHostFile(runner, galaxyTokenFile, settings.pathValue, process.env)
        : true;
      if (action === 'enable' && addon === 'setup-pah' && !hasGalaxyToken) {
        const enteredToken = await requestPahToken();
        if (enteredToken === undefined) {
          await runAction('status');
          return false;
        }
        try {
          await saveHostFile(runner, galaxyTokenFile, settings.pathValue, process.env, enteredToken.trim());
        } catch (error) {
          const message = formatCommandError(error);
          await postDashboardMessage({ type: 'command-error', action, addon, message });
          if (showNotifications) {
            notifyWarning(`Could not save the Private Automation Hub token: ${message}`);
          }
          await runAction('status');
          return false;
        }
      }
      const enableExternalAo = action === 'enable' && addon === 'ao' && llmProvider === 'external';
      let openAiApiKey = enableExternalAo
        ? await readAoOpenAiKey(runner, aoLlmApiKeyFile, settings.pathValue, process.env)
        : undefined;
      if (enableExternalAo && !openAiApiKey) {
        const enteredKey = await extensionApi.window.showInputBox({
          title: 'AO with OpenAI',
          prompt: 'Enter the OpenAI API key. aap-demo saves it locally with restricted file permissions.',
          password: true,
          ignoreFocusOut: true,
          placeHolder: 'OpenAI API key',
          validateInput: value => value.trim() ? undefined : 'An API key is required.',
        });
        if (enteredKey === undefined) {
          await runAction('status');
          return false;
        }
        openAiApiKey = enteredKey.trim();
        await saveHostFile(runner, aoLlmApiKeyFile, settings.pathValue, process.env, openAiApiKey);
      }

      const addonEnvironment: NodeJS.ProcessEnv = {
        ...process.env,
        PATH: settings.pathValue,
      };
      if (action === 'enable' && addon === 'setup-pah') {
        addonEnvironment.GALAXY_TOKEN_FILE = galaxyTokenFile;
      }
      if (action === 'enable' && addon === 'ao' && llmProvider) {
        addonEnvironment.AO_LLM_PROVIDER = llmProvider;
        if (llmProvider === 'external') {
          addonEnvironment.AO_LLM_MODEL = aoLlmModel;
          addonEnvironment.AO_LLM_BASE_URL = aoLlmBaseUrl;
          addonEnvironment.AO_LLM_API_KEY_FILE = aoLlmApiKeyFile;
          if (openAiApiKey) addonEnvironment.AO_LLM_API_KEY = openAiApiKey;
        }
      }

      const result = await service.runAddon(action, addon, {
        env: addonEnvironment,
        onStdout: chunk => {
          console.log(`[aap-demo] ${chunk.trimEnd()}`);
          void postDashboardMessage({ type: 'command-output', stream: 'stdout', text: cleanTerminalOutput(chunk) });
        },
        onStderr: chunk => {
          console.warn(`[aap-demo] ${chunk.trimEnd()}`);
          void postDashboardMessage({ type: 'command-output', stream: 'stderr', text: cleanTerminalOutput(chunk) });
        },
      });
      await postDashboardMessage({
        type: 'addon-result',
        action,
        addon,
        stdout: result.stdout,
        stderr: result.stderr,
      });
      const providerLabel = llmProvider === 'external'
        ? ' with OpenAI'
        : llmProvider === 'ollama'
          ? ' with Ollama'
          : llmProvider === 'none'
            ? ' with no AI'
            : '';
      if (showNotifications) {
        notifyInformation(
          `AAP Demo add-on ${addon}${action === 'enable' ? providerLabel : ''} ${action}d.`,
        );
      }
      await runAction('status');
      return true;
    } catch (error) {
      const message = formatCommandError(error);
      await postDashboardMessage({ type: 'command-error', action, addon, message });
      if (showNotifications) {
        notifyWarning(`AAP Demo add-on ${addon} failed: ${message}`);
      }
      await runAction('status');
      return false;
    }
  };

  const runAllAddons = async (addons: string[], aoLlmProvider?: AoLlmProvider): Promise<void> => {
    if (process.platform === 'win32') {
      await postDashboardMessage({
        type: 'addon-batch-result',
        succeeded: [],
        failed: addons,
        message: 'Deploy all add-ons is not available on Windows.',
      });
      return;
    }

    // AO links demo templates at install time. Reorder only a requested pair.
    const order = [...addons];
    const ao = order.indexOf('ao');
    const demos = order.indexOf('product-demos');
    if (ao >= 0 && demos > ao) {
      order.splice(demos, 1);
      order.splice(ao, 0, 'product-demos');
    }

    const succeeded: string[] = [];
    const failed: string[] = [];
    for (const addon of order) {
      if (addon === 'ao' && failed.includes('product-demos')) {
        failed.push(addon);
        await postDashboardMessage({
          type: 'command-error', action: 'enable', addon,
          message: 'Skipped AO because Product Demos failed. Retry Product Demos before enabling AO.',
        });
        continue;
      }
      const enabled = await runAddon(
        'enable',
        addon,
        addon === 'ao' ? aoLlmProvider : undefined,
        { showNotifications: false },
      );
      (enabled ? succeeded : failed).push(addon);
    }

    const message = failed.length
      ? `Deployed ${succeeded.length} of ${addons.length} add-ons. Failed or skipped: ${failed.join(', ')}. See command output for details.`
      : `Deployed all ${succeeded.length} add-ons.`;
    await postDashboardMessage({ type: 'addon-batch-result', succeeded, failed, message });
    if (failed.length) {
      notifyWarning(`AAP Demo add-ons: ${message}`);
    } else {
      notifyInformation(`AAP Demo add-ons: ${message}`);
    }
  };

  const openDashboard = extensionApi.commands.registerCommand('aap-demo.openDashboard', async () => {
    if (panel) {
      panel.reveal();
      // A revealed panel may have been hidden while the cluster changed.
      void runAction('status');
      return;
    }

    panel = extensionApi.window.createWebviewPanel('aap-demo.dashboard', 'AAP Demo Dashboard', {
      localResourceRoots: [extensionApi.Uri.joinPath(extensionContext.extensionUri, 'media')],
    });
    let initialized = false;
    let initializationTimer: ReturnType<typeof setTimeout> | undefined;
    const initializeDashboard = async (): Promise<void> => {
      if (initialized) return;
      initialized = true;
      await new Promise(resolve => setTimeout(resolve, 200));
      await postDashboardMessage({
        type: 'extension-setup-availability',
        setupAvailable: !localExtensionCheckout,
      });
      await refreshPrerequisites();
      if (pythonCliInstallMessage && pythonCliInstallMessage.type !== 'python-cli-install-complete') {
        await postDashboardMessage(pythonCliInstallMessage);
      }
      void runAction('status');
    };
    const messageSubscription = panel.webview.onDidReceiveMessage(async message => {
      if (isDashboardRequestMessage(message) && message.type === 'pah-token-response') {
        const resolveToken = pahTokenResolver;
        pahTokenResolver = undefined;
        resolveToken?.(message.token);
        return;
      }
      if (isDashboardRequestMessage(message) && message.type === 'subscription-credentials-response') {
        const pending = subscriptionCredentialsRequest;
        if (!pending || pending.id !== message.requestId) return;
        subscriptionCredentialsRequest = undefined;
        pending.resolve(
          message.username !== undefined && message.password !== undefined
            ? { username: message.username, password: message.password }
            : undefined,
        );
        return;
      }
      if (isDashboardRequestMessage(message) && message.type === 'pull-secret-response') {
        const resolvePullSecret = pullSecretResolver;
        pullSecretResolver = undefined;
        resolvePullSecret?.(message.pullSecret);
        return;
      }
      if (
        !isDashboardRequestMessage(message)
        && typeof message === 'object' && message !== null
        && (message as { type?: unknown }).type === 'deploy-all-addons'
      ) {
        await postDashboardMessage({
          type: 'addon-batch-result',
          succeeded: [],
          failed: [],
          message: 'The deploy all add-ons request was invalid and was ignored.',
        });
        return;
      }
      if (isDashboardRequestMessage(message)) {
        if (message.type === 'ready') {
          void initializeDashboard();
        } else if (message.type === 'install-cli') {
          await runInstall();
        } else if (message.type === 'check-python-cli') {
          if (process.platform === 'win32') await runWindowsPythonCliInstall();
        } else if (message.type === 'update-cli') {
          await runUpdate();
        } else if (message.type === 'request-pull-secret') {
          const enteredPullSecret = await requestPullSecret();
          if (enteredPullSecret === undefined) {
            await refreshPrerequisites();
            return;
          }
          if (!isValidPullSecret(enteredPullSecret.trim())) {
            notifyWarning(
              'The Red Hat pull secret must be valid JSON containing an auths object.',
            );
            await refreshPrerequisites();
            return;
          }
          try {
            await saveHostFile(
              runner,
              pullSecretFile,
              settings.pathValue,
              process.env,
              enteredPullSecret.trim(),
            );
          } catch (error) {
            const messageText = formatSubscriptionAttachmentError(error);
            await postDashboardMessage({ type: 'command-error', message: messageText });
            notifyWarning(`Could not save the Red Hat pull secret: ${messageText}`);
          }
          await refreshPrerequisites();
        } else if (message.type === 'setup-extension') {
          await runExtensionSetup();
        } else if (message.type === 'install-runtime') {
          await installExtensionRuntime();
        } else if (message.type === 'check-runtime') {
          await checkExtensionRuntime();
        } else if (message.type === 'open-crc-extension') {
          const navigationWithCatalog = extensionApi.navigation as NavigationWithExtensionsCatalog;
          try {
            if (typeof navigationWithCatalog.navigateToExtensionsCatalog === 'function') {
              await navigationWithCatalog.navigateToExtensionsCatalog({
                searchTerm: 'OpenShift Local',
              });
              return;
            }
            await extensionApi.navigation.navigateToResources();
          } catch (error) {
            console.error('[aap-demo] Could not open the Extensions catalog or Podman Desktop Resources:', error);
            notifyWarning(
              'Could not open the Extensions catalog. Open the Extensions catalog and search for OpenShift Local.',
            );
          }
        } else if (message.type === 'attach-subscription') {
          try {
            const subscriptionMessage = await attachSubscription(undefined, { explicit: true });
            if (subscriptionMessage) {
              const skipped = subscriptionMessage.includes('attachment skipped');
              await postDashboardMessage({
                type: 'command-output',
                stream: skipped ? 'stderr' : 'stdout',
                text: `${subscriptionMessage}\n`,
              });
              if (skipped) {
                notifyWarning(subscriptionMessage);
              } else {
                notifyInformation(subscriptionMessage);
              }
            }
          } catch (error) {
            const messageText = formatSubscriptionAttachmentError(error);
            await postDashboardMessage({
              type: 'command-error',
              action: 'attach-subscription',
              message: messageText,
            });
            notifyWarning(
              `Red Hat subscription attachment failed: ${messageText}`,
            );
          } finally {
            await postDashboardMessage({ type: 'attach-subscription-finished' });
          }
          await runAction('status');
        } else if (message.type === 'copy-text') {
          let copied = false;
          try {
            await extensionApi.env.clipboard.writeText(message.text);
            copied = true;
          } catch (error) {
            console.warn('[aap-demo] Could not copy text to the system clipboard', error);
          }
          await postDashboardMessage({ type: 'copy-result', requestId: message.requestId, copied });
        } else if (message.type === 'addon') {
          if (addonRunGuard.isBatchActive) {
            // Batch owns every add-on; release the webview's single-add-on pending state.
            await postDashboardMessage({ type: 'addon-finished', addon: message.addon });
            return;
          }
          if (!addonRunGuard.tryStartAddon(message.addon)) {
            if (addonRunGuard.activeLifecycleAction) {
              await postDashboardMessage({
                type: 'command-error',
                action: message.action,
                addon: message.addon,
                message: `AAP Demo ${addonRunGuard.activeLifecycleAction} is running; the ${message.addon} add-on request was ignored.`,
              });
            }
            await postDashboardMessage({ type: 'addon-finished', addon: message.addon });
            return;
          }
          try {
            await runAddon(message.action, message.addon, message.llmProvider);
          } finally {
            addonRunGuard.finishAddon(message.addon);
            await postDashboardMessage({ type: 'addon-finished', addon: message.addon });
          }
        } else if (message.type === 'deploy-all-addons') {
          if (!addonRunGuard.tryStartBatch()) {
            await postDashboardMessage({
              type: 'addon-batch-result',
              succeeded: [],
              failed: [],
              message: addonRunGuard.activeLifecycleAction
                ? `AAP Demo ${addonRunGuard.activeLifecycleAction} is running; deploy all add-ons was ignored.`
                : 'Another add-on run is already in progress; deploy all add-ons was ignored.',
            });
            return;
          }
          try {
            await runAllAddons(message.addons, message.aoLlmProvider);
          } finally {
            addonRunGuard.finishBatch();
            await postDashboardMessage({ type: 'addon-batch-finished' });
          }
        } else if (message.type === 'open-url') {
          try {
            await openExternalUrl(message.url, runner, settings.pathValue, process.env);
          } catch (error) {
            console.error(`[aap-demo] Could not open ${message.url}`, error);
            notifyWarning(`Could not open ${message.url}`);
          }
        } else if (message.type === 'pah-token-response') {
          return;
        } else if (message.type === 'pull-secret-response' || message.type === 'subscription-credentials-response') {
          return;
        } else {
          await runAction(message.action, message.idleState);
        }
      }
    });
    panel.webview.html = await renderWebviewHtml(panel, extensionContext);
    initializationTimer = setTimeout(() => void initializeDashboard(), 2_000);
    extensionContext.subscriptions.push(
      messageSubscription,
      panel.onDidDispose(() => {
        if (initializationTimer) clearTimeout(initializationTimer);
        pahTokenResolver?.(undefined);
        pahTokenResolver = undefined;
        pullSecretResolver?.(undefined);
        pullSecretResolver = undefined;
        subscriptionCredentialsRequest?.resolve(undefined);
        subscriptionCredentialsRequest = undefined;
        panel = undefined;
      }),
    );
  });
  extensionContext.subscriptions.push(openDashboard);

  for (const action of ['create', 'start', 'deploy', 'stop', 'destroy', 'status', 'diagnose', 'repair'] as const) {
    extensionContext.subscriptions.push(
      extensionApi.commands.registerCommand(`aap-demo.${action}`, () => runAction(action)),
    );
  }
  extensionContext.subscriptions.push(
    extensionApi.commands.registerCommand(
      'aap-demo.idle',
      (idleState: boolean = true) => runAction('idle', idleState),
    ),
    extensionApi.commands.registerCommand('aap-demo.installCli', () => runInstall()),
    extensionApi.commands.registerCommand('aap-demo.updateCli', () => runUpdate()),
  );

  await checkCrc(crcPath);
  if (configuration.get('openDashboardOnStartup', true)) {
    await extensionApi.commands.executeCommand('aap-demo.openDashboard');
  }
}

export function deactivate(): void {
  // Command and panel resources are owned by ExtensionContext subscriptions.
}
