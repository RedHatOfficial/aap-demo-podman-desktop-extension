import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AddonRunGuard } from '../src/addon-run-guard';
import { findKeycloakConsoleUrl } from '../src/dashboard-protocol';
import {
  getAddonTogglePresentation,
  getAddonsToDeploy,
  getPendingAddonPresentation,
  isAddonPending,
  isValidAddonName,
  renderableAddons,
  sortAddons,
} from '../src/webview/addon-ui';

const dashboardHtml = readFileSync(resolve(__dirname, '../src/webview/index.html'), 'utf8');
const dashboardSource = readFileSync(resolve(__dirname, '../src/webview/dashboard.ts'), 'utf8');
const extensionSource = readFileSync(resolve(__dirname, '../src/extension.ts'), 'utf8');
const packageJson = readFileSync(resolve(__dirname, '../package.json'), 'utf8');
const containerfile = readFileSync(resolve(__dirname, '../Containerfile'), 'utf8');
const readme = readFileSync(resolve(__dirname, '../README.md'), 'utf8');

describe('findKeycloakConsoleUrl', () => {
  it('selects a safe route whose hostname identifies Keycloak', () => {
    expect(findKeycloakConsoleUrl([
      'https://controller-aap-lab.apps-crc.testing',
      'https://keycloak-aap-lab.apps-crc.testing',
    ])).toBe('https://keycloak-aap-lab.apps-crc.testing/');
  });

  it('does not mistake a Keycloak path or unrelated hostname for the console', () => {
    expect(findKeycloakConsoleUrl([
      'https://aap-lab.apps-crc.testing/keycloak',
      'https://notkeycloak-aap-lab.apps-crc.testing',
    ])).toBeUndefined();
  });

  it('ignores unsafe URLs', () => {
    expect(findKeycloakConsoleUrl([
      'javascript:alert(1)',
      'file:///keycloak',
    ])).toBeUndefined();
  });
});

describe('getAddonTogglePresentation', () => {
  it('uses a green enabled toggle that disables the add-on when clicked', () => {
    expect(getAddonTogglePresentation('fleet', 'enabled')).toEqual({
      className: 'addon-toggle enabled',
      action: 'disable',
      label: 'fleet',
      ariaLabel: 'Disable fleet',
    });
  });

  it('uses a red disabled toggle that enables the add-on when clicked', () => {
    expect(getAddonTogglePresentation('fleet', 'disabled')).toEqual({
      className: 'addon-toggle disabled',
      action: 'enable',
      label: 'fleet',
      ariaLabel: 'Enable fleet',
    });
  });

  it('labels the portal add-on as the Helm path without changing its command name', () => {
    expect(getAddonTogglePresentation('portal', 'disabled')).toEqual({
      className: 'addon-toggle disabled',
      action: 'enable',
      label: 'portal (Helm)',
      ariaLabel: 'Enable portal (Helm)',
    });
  });

  it('labels the portal operator add-on as amd64 only without changing its command name', () => {
    expect(getAddonTogglePresentation('portal-operator', 'disabled')).toEqual({
      className: 'addon-toggle disabled',
      action: 'enable',
      label: 'portal operator (amd64 only)',
      ariaLabel: 'Enable portal operator (amd64 only)',
    });
  });

  it('does not offer a toggle for an unknown state', () => {
    expect(getAddonTogglePresentation('fleet', 'unknown')).toBeUndefined();
  });

  it('sorts add-ons alphabetically without mutating the status array', () => {
    const addons = [{ name: 'portal' }, { name: 'ao' }, { name: 'fleet' }];

    expect(sortAddons(addons).map(addon => addon.name)).toEqual(['ao', 'fleet', 'portal']);
    expect(addons.map(addon => addon.name)).toEqual(['portal', 'ao', 'fleet']);
  });

  it('selects only visible disabled add-ons for batch deployment', () => {
    expect(getAddonsToDeploy([
      { name: 'portal', state: 'enabled' },
      { name: 'ao', state: 'disabled' },
      { name: 'fleet', state: 'disabled' },
      { name: 'local-cache', state: 'disabled' },
      { name: 'mystery', state: 'unknown' },
    ])).toEqual(['ao', 'fleet']);
  });

  it('hides internal add-ons but keeps Fleet available in the dashboard', () => {
    const addons = [
      { name: 'portal' },
      { name: 'product-demo-satellite' },
      { name: 'local-cache' },
      { name: 'fleet' },
      { name: 'mcp-server' },
    ];

    expect(renderableAddons(addons).map(addon => addon.name)).toEqual(['fleet', 'mcp-server', 'portal']);
    expect(addons.map(addon => addon.name)).toEqual([
      'portal',
      'product-demo-satellite',
      'local-cache',
      'fleet',
      'mcp-server',
    ]);
  });

  it('keeps detailed add-on descriptions out of the dashboard page', () => {
    expect(dashboardHtml).toContain('<h2>Addons <span class="heading-note">(green means enabled and grey means disabled)</span></h2>');
    expect(dashboardHtml).not.toContain('<p class="muted">green means enabled and grey means disabled</p>');
    expect(dashboardHtml).not.toContain('Optional capabilities for the local AAP environment.');
    expect(dashboardHtml).not.toContain('Automation Orchestrator using an OpenAI-compatible provider');
    expect(dashboardHtml).not.toContain('MCP server');
    expect(dashboardHtml).not.toContain('portal operator (amd64 only)</strong>');
    expect(dashboardHtml).not.toContain('Add-on actions');
  });

  it('provides a platform-gated Deploy all control and AO provider choice', () => {
    expect(dashboardHtml).toContain('id="addon-bulk-actions" hidden');
    expect(dashboardHtml).toContain('id="deploy-all-addons"');
    expect(dashboardHtml).toContain('id="addon-bulk-ao-provider"');
    expect(dashboardSource).toContain('supportsDeployAllAddons');
    expect(extensionSource).toContain("supportsDeployAllAddons: process.platform !== 'win32'");
    expect(extensionSource).toContain("if (process.platform === 'win32')");
  });

  it('keeps prerequisites inside the Status card', () => {
    const statusStart = dashboardHtml.indexOf('<div class="status" id="status">');
    const statusEnd = dashboardHtml.indexOf('<div class="actions lifecycle-actions">', statusStart);

    expect(dashboardHtml.slice(statusStart, statusEnd)).toContain('<h2>Status</h2>');
    expect(dashboardHtml.slice(statusStart, statusEnd)).toContain('id="prerequisite-list"');
    expect(dashboardHtml).not.toContain('<h3>Prerequisites</h3>');
    expect(dashboardHtml).not.toContain('<section class="card" id="prerequisites">');
  });

  it('labels lifecycle controls as VM actions', () => {
    expect(dashboardHtml).toContain('data-action="start">Start VM</button>');
    expect(dashboardHtml).toContain('data-action="stop">Stop VM</button>');
    expect(packageJson).toContain('"title": "AAP Demo: Start VM"');
    expect(packageJson).toContain('"title": "AAP Demo: Stop VM"');

    const lifecycleHtml = dashboardHtml.slice(dashboardHtml.indexOf('<div class="actions lifecycle-actions">'));
    const deployPosition = lifecycleHtml.indexOf('data-action="deploy"');
    const startPosition = lifecycleHtml.indexOf('data-action="start"');
    const stopPosition = lifecycleHtml.indexOf('data-action="stop"');
    expect(deployPosition).toBeGreaterThan(-1);
    expect(startPosition).toBeGreaterThan(deployPosition);
    expect(stopPosition).toBeGreaterThan(startPosition);
  });

  it('includes the CLI setup controls in the dashboard', () => {
    expect(dashboardHtml).toContain('id="install-cli"');
    expect(dashboardHtml).toContain('Install aap-demo');
    expect(dashboardHtml).toContain('id="check-python-cli"');
    expect(dashboardHtml).toContain('id="update-cli"');
    expect(dashboardHtml).toContain('Update aap-demo');
    expect(dashboardHtml).not.toContain('id="update-extension"');
    expect(dashboardHtml).not.toContain('Update extension');
  });

  it('offers pull-secret setup beside extension updates when the secret is missing', () => {
    expect(dashboardHtml).toContain('id="pull-secret-setup"');
    expect(dashboardHtml).toContain('Add pull secret');
    expect(dashboardSource).toContain("postToHost({ type: 'request-pull-secret' })");
    expect(dashboardSource).toContain('pullSecretSetup.hidden = prerequisites.pullSecret.exists');
    expect(extensionSource).toContain("message.type === 'request-pull-secret'");
  });

  it('shows the CLI version beside the aap-demo CLI prerequisite', () => {
    expect(dashboardSource).toContain('prerequisites.cli.version');
    expect(dashboardSource).toContain('aap-demo CLI');
    expect(extensionSource).toContain('cliVersion: currentCliVersion');
  });

  it('blocks deployment with guidance when CPU or memory prerequisites are invalid', () => {
    expect(extensionSource).toContain('!prerequisites.cpus.valid');
    expect(extensionSource).toContain('!prerequisites.memory.valid');
    expect(extensionSource).toContain("type: 'deploy-prerequisites'");
    expect(extensionSource).toContain('aap-demo.cpus');
    expect(extensionSource).toContain('aap-demo.memory');
    expect(dashboardHtml).toContain('id="deploy-prerequisites-dialog"');
    expect(dashboardHtml).toContain('id="deploy-prerequisites-message"');
    expect(dashboardSource).toContain("message.type === 'deploy-prerequisites'");
  });

  it('shows CLI recovery guidance directly in the prerequisite list', () => {
    expect(dashboardSource).toContain(
      'Select Install aap-demo to set up the Python CLI with pipx.',
    );
  });

  it('keeps detailed command errors out of the one-line status summary', () => {
    expect(dashboardSource).toContain("statusSummary.textContent = `${actionLabel} failed. See command output for recovery steps.`;");
  });

  it('cleans terminal control sequences before streaming command output', () => {
    expect(extensionSource).toContain("import { cleanTerminalOutput } from './terminal-output'");
    expect(extensionSource).toContain('cleanTerminalOutput(chunk)');
  });

  it('offers local extension setup and runtime recovery actions', () => {
    expect(dashboardHtml).toContain('id="setup-extension"');
    expect(dashboardHtml).toContain('id="install-runtime"');
    expect(dashboardHtml).toContain('id="check-runtime"');
    expect(dashboardSource).toContain("type: 'setup-extension'");
    expect(dashboardSource).toContain("type: 'install-runtime'");
    expect(dashboardSource).toContain("type: 'check-runtime'");
    expect(extensionSource).toContain("message.type === 'setup-extension'");
    expect(extensionSource).toContain("message.type === 'install-runtime'");
    expect(extensionSource).toContain("message.type === 'check-runtime'");
  });

  it('explains the one-time OCI-to-local extension switch after setup', () => {
    expect(dashboardSource).toContain("message.type === 'extension-setup-complete'");
    expect(dashboardSource).toContain('Extensions → Local Extensions');
    expect(dashboardSource).toContain('does not remove the OCI extension');
  });

  it('shows Node.js/npm install guidance and a re-check action', () => {
    expect(dashboardSource).toContain("message.type === 'runtime-required'");
    expect(dashboardSource).toContain("message.type === 'runtime-install-unavailable'");
    expect(dashboardSource).toContain("message.reason === 'outdated'");
    expect(dashboardSource).toContain('runtimeManualGuide.hidden = false');
    expect(dashboardSource).toContain("addExternalLink(runtimeManualGuide, 'https://nodejs.org/en/download/')");
    expect(dashboardSource).toContain('Check again');
    expect(dashboardSource).toContain('Node.js 24 or newer');
  });

  it('documents Git as a prerequisite for local setup', () => {
    expect(readme).toContain('winget install --id Git.Git -e');
  });

  it('tells users to restart the source action if the extension host restarted', () => {
    expect(dashboardSource).toContain('start setup again');
    expect(dashboardSource).not.toContain('update-extension');
  });

  it('explains how to install OpenShift Local from the Podman Desktop catalog', () => {
    expect(dashboardSource).toContain("type: 'open-crc-extension'");
    expect(dashboardSource).toContain('Install with Podman Desktop');
    expect(dashboardSource).not.toContain('Open the Extensions catalog and search for OpenShift Local.');
    expect(dashboardSource).not.toContain('Additional provider information is available under Extensions');
    expect(dashboardSource).not.toContain('https://podman-desktop.io/docs/openshift/openshift-local');
    expect(extensionSource).toContain("message.type === 'open-crc-extension'");
    expect(extensionSource).toContain('navigateToExtensionsCatalog');
    expect(extensionSource).toContain("searchTerm: 'OpenShift Local'");
    expect(extensionSource).toContain('extensionApi.navigation.navigateToResources()');
    expect(extensionSource).toContain('Open the Extensions catalog and search for OpenShift Local.');
    expect(extensionSource).not.toContain('Additional provider information is available under Extensions');
    expect(extensionSource).toContain('isOpenShiftLocalExtensionAvailable()');
    expect(extensionSource).toContain('extensionApi.extensions.onDidChange');
    const crcCheck = extensionSource.slice(
      extensionSource.indexOf('async function checkCrc'),
      extensionSource.indexOf('export async function activate'),
    );
    expect(crcCheck).not.toContain('showWarningMessage');
  });

  it('shows Podman Desktop management when CRC is available through the OpenShift Local extension', () => {
    expect(dashboardSource).toContain("prerequisites.crc.path ?? 'Managed by Podman Desktop'");
  });

  it('handles CLI updates through the extension host and removes the extension updater', () => {
    expect(extensionSource).toContain("message.type === 'update-cli'");
    expect(extensionSource).toContain("registerCommand('aap-demo.updateCli'");
    expect(extensionSource).not.toContain("message.type === 'update-extension'");
    expect(extensionSource).not.toContain("registerCommand('aap-demo.updateExtension'");
    expect(packageJson).not.toContain('aap-demo.updateExtension');
  });

  it('renders prerequisites before checking CLI status', () => {
    const initializer = extensionSource.slice(
      extensionSource.indexOf('const initializeDashboard'),
      extensionSource.indexOf('const messageSubscription'),
    );

    expect(initializer.indexOf("type: 'prerequisites'")).toBeLessThan(
      initializer.indexOf("runAction('status')"),
    );
  });

  it('rechecks prerequisites after a status refresh', () => {
    const statusAction = extensionSource.slice(
      extensionSource.indexOf("if (action === 'status')"),
      extensionSource.indexOf("type: 'command-result'", extensionSource.indexOf("if (action === 'status')")),
    );

    expect(statusAction).toContain('await refreshPrerequisites()');
  });

  it('checks prerequisites with the same augmented PATH used for commands', () => {
    const prerequisiteRefresh = extensionSource.slice(
      extensionSource.indexOf('const getPrerequisites'),
      extensionSource.indexOf('const statusBar'),
    );

    expect(prerequisiteRefresh).toContain('settings.pathValue');
  });

  it('groups lifecycle actions before destroy', () => {
    expect(dashboardHtml).toContain('<div class="actions lifecycle-actions">');
    expect(dashboardHtml).toContain('<div class="action-group middle-actions">');
    expect(dashboardHtml).toContain('<div class="action-group destroy-actions">');
  });

  it('shows the Ansible Automation Platform logo in the dashboard header', () => {
    expect(dashboardHtml).toContain('<img src="./assets/ansible-logo.png" alt="Ansible Automation Platform logo"');
  });

  it('does not expose a broken extension details link from the dashboard', () => {
    expect(dashboardHtml).not.toContain('id="readme-link"');
    expect(dashboardHtml).not.toContain('Documentation');
    expect(dashboardSource).not.toContain('open-extension-info');
    expect(extensionSource).not.toContain('open-extension-info');
  });

  it('orders lifecycle actions as deploy, VM controls, diagnostics, then destroy', () => {
    const actionOrder = [
      'data-action="deploy"',
      'data-action="start"',
      'data-action="stop"',
      'data-action="diagnose"',
      'data-action="repair"',
      'id="idle-toggle"',
      'data-action="destroy"',
    ].map(marker => dashboardHtml.slice(dashboardHtml.indexOf('<div class="actions lifecycle-actions">')).indexOf(marker));

    expect(actionOrder.every(index => index >= 0)).toBe(true);
    expect(actionOrder).toEqual([...actionOrder].sort((left, right) => left - right));
    expect(dashboardHtml).toContain('column-gap: 22px');
    expect(dashboardHtml).toContain('row-gap: 14px');
    expect(dashboardHtml).toContain('.middle-actions [data-action="start"] { margin-left: 18px; }');
  });

  it('includes a hidden Fix SSL action for untrusted ingress certificates', () => {
    expect(dashboardHtml).toContain('data-action="trust-ca"');
    expect(dashboardHtml).toContain('id="fix-ssl"');
    expect(dashboardSource).toContain('shouldShowFixSsl');
  });

  it('hides Fix SSL when a status refresh fails', () => {
    expect(dashboardSource).toContain("message.action === 'status'");
    expect(dashboardSource).toContain('fixSslButton.hidden = true');
  });

  it('declares and packages the extension icon for Podman Desktop', () => {
    expect(packageJson).toContain('"icon": "icon.png"');
    expect(packageJson).toContain('"activationEvents": ["onStartupFinished"]');
    expect(containerfile).toContain('COPY icon.png /extension/icon.png');
  });

  it('packages the README shown in extension details', () => {
    expect(containerfile).toContain(
      'COPY --from=build /extension-source/README.md /extension/README.md',
    );
  });

  it('packages the release notes linked from the README', () => {
    expect(containerfile).toContain(
      'COPY --from=build /extension-source/RELEASE_NOTES.md /extension/RELEASE_NOTES.md',
    );
  });

  it('keeps repository development instructions out of extension details', () => {
    expect(readme).not.toContain('## Development');
    expect(readme).not.toContain('npm run typecheck');
    expect(readme).not.toContain('TESTING.md');
    expect(readme).toContain('## Troubleshooting');
  });

  it('documents the local image versus local-folder installation paths', () => {
    expect(readme).toContain('do not enter a `localhost/...` image');
    expect(readme).toContain('## Local development');
    expect(readme).toContain('local-folder workflow');
    expect(readme).toContain('reachable registry');
  });

  it('documents what each add-on does in extension details', () => {
    expect(readme).toContain('## Add-ons');
    expect(readme).toContain('AO with OpenAI');
    expect(readme).toContain('AO with Ollama');
    expect(readme).toContain('AO no AI');
    expect(readme).toContain('MCP server');
    expect(readme).toContain('portal (Helm)');
    expect(readme).toContain('portal operator (amd64 only)');
  });

  it('documents OCI-to-local setup and manual local extension builds', () => {
    expect(readme).toContain('### Set up a local extension checkout from the OCI extension');
    expect(readme).toContain('Set up local extension updates');
    expect(readme).toContain('aap-demo.extensionInstallLocation');
    expect(readme).toContain('Extensions → Local Extensions');
    expect(readme).toContain('npm run dev:local');
    expect(readme).toContain('npm run dev:watch');
  });

  it('keeps the legacy CLI install location as a deprecated setting', () => {
    const manifest = JSON.parse(packageJson);
    const installLocation = manifest.contributes.configuration.properties['aap-demo.installLocation'];
    expect(installLocation.default).toBe('~/.aap-demo/aap-demo');
    expect(installLocation.description).toMatch(/deprecated/i);
    expect(installLocation.description).toContain('pipx');
  });

  it('sets the OpenShift Local CPU minimum to eight in Podman Desktop settings', () => {
    const manifest = JSON.parse(packageJson);
    expect(manifest.contributes.configuration.properties['aap-demo.cpus'].minimum).toBe(8);
  });

  it('declares a separate local extension source checkout setting', () => {
    expect(packageJson).toContain('"aap-demo.extensionInstallLocation"');
    expect(packageJson).toContain('"default": "~/.aap-demo-podman-desktop-extension"');
  });

  it('adds space below the Addons section', () => {
    expect(dashboardHtml).toContain('.addons-card { margin-bottom: 14px; }');
    expect(dashboardHtml).toContain('<section class="card addons-card">');
  });

  it('keeps credential passwords in a readonly input while toggling visibility', () => {
    expect(dashboardSource).toContain("document.createElement('input')");
    expect(dashboardSource).toContain("password.type = 'password'");
    expect(dashboardSource).toContain("password.value = credential.password");
    expect(dashboardSource).toContain("password.type = visible ? 'password' : 'text'");
    expect(dashboardSource).toContain("value.className = 'credential-value'");
    expect(dashboardHtml).toContain('.credential-value {');
    expect(dashboardHtml).toContain('padding-right: 8px');
  });

  it('groups Keycloak logins under a collapsed disclosure', () => {
    expect(dashboardSource).toContain("status.credentials.filter(credential => credential.namespace === 'Keycloak (aap-lab)')");
    expect(dashboardSource).toContain("document.createElement('details')");
    expect(dashboardSource).toContain("credentials?.querySelector<HTMLDetailsElement>('.credential-group')?.open ?? false");
    expect(dashboardSource).toContain('keycloakGroup.open = keycloakGroupWasOpen');
    expect(dashboardSource).toContain('Keycloak (aap-lab) — ${keycloakCredentials.length} logins');
    expect(dashboardSource).toContain('keycloakGroup.append(summary, keycloakRows)');
    expect(dashboardHtml).toContain('.credential-group summary { cursor: pointer;');
  });

  it('shows a Keycloak console link beside the collapsed login group', () => {
    expect(dashboardSource).toContain('findKeycloakConsoleUrl(status.routes)');
    expect(dashboardSource).toContain("keycloakLink.textContent = 'Open Keycloak'");
    expect(dashboardSource).toContain('addExternalLink(keycloakLink, keycloakUrl)');
    expect(dashboardHtml).toContain('.credential-group-layout {');
  });

  it('copies credentials with a browser clipboard fallback', () => {
    expect(dashboardSource).toContain("import { copyText } from './clipboard'");
    expect(dashboardSource).toContain('let copied = await copyText(value)');
    expect(dashboardSource).toContain('void copyValue(copy, credential.password)');
    expect(dashboardSource).toContain("copied ? 'Copied' : 'Copy failed'");
  });

  it('reuses the saved OpenAI key through the CLI environment', () => {
    expect(extensionSource).toContain('readAoOpenAiKey(runner, aoLlmApiKeyFile, settings.pathValue, process.env)');
    expect(extensionSource).toContain('saveHostFile(runner, aoLlmApiKeyFile, settings.pathValue, process.env, openAiApiKey)');
    expect(extensionSource).toContain('addonEnvironment.AO_LLM_API_KEY = openAiApiKey');
  });

  it('prompts for and saves the PAH offline token before enabling setup-pah', () => {
    expect(extensionSource).toContain("addon === 'setup-pah'");
    expect(extensionSource).toContain('hasHostFile(runner, galaxyTokenFile, settings.pathValue, process.env)');
    expect(dashboardHtml).toContain('https://console.redhat.com/ansible/automation-hub/token');
    expect(dashboardHtml).toContain("Click 'Load token' button");
    expect(dashboardHtml).toContain('Podman Desktop may ask you to confirm opening the Red Hat sign-in page.');
    expect(dashboardHtml).toContain('Open the Red Hat Automation Hub token page');
    expect(dashboardSource).toContain('addExternalLink(pahTokenLink');
    expect(dashboardSource).toContain('safeExternalUrl(url)');
    expect(dashboardSource).toContain('writeOutput');
    expect(extensionSource).toContain('saveHostFile(runner, galaxyTokenFile, settings.pathValue, process.env, enteredToken.trim())');
    expect(extensionSource).toContain('password: true');
    expect(extensionSource).toContain("type: 'pah-token-request'");
    expect(dashboardHtml).toContain('id="pah-token-dialog"');
    expect(dashboardHtml).toContain('id="pah-token-input"');
    expect(dashboardSource).toContain('pah-token-response');
    expect(dashboardSource).toContain('pahTokenInput');
  });

  it('prompts for a missing pull secret before deploying AAP', () => {
    expect(extensionSource).toContain("action === 'deploy'");
    expect(extensionSource).toContain('checkPrerequisites');
    expect(extensionSource).toContain("type: 'pull-secret-request'");
    expect(extensionSource).toContain('pullSecretFile');
    expect(extensionSource).toContain('enteredPullSecret.trim()');
    expect(extensionSource).toContain("type === 'pull-secret-response'");
    expect(dashboardHtml).toContain('https://console.redhat.com/openshift/install/pull-secret');
    expect(dashboardHtml).toContain('The pull secret lets OpenShift Local authenticate to Red Hat registries');
    expect(dashboardHtml).toContain('Click the Download pull secret button');
    expect(dashboardHtml).toContain('id="pull-secret-dialog"');
    expect(dashboardHtml).toContain('id="pull-secret-input"');
    expect(dashboardSource).toContain('pull-secret-response');
    expect(dashboardSource).toContain('pullSecretInput');
  });

  it('checks the current AAP license before asking for Red Hat credentials', () => {
    expect(extensionSource).toContain('getControllerSubscriptionStatus(controller, requestJson)');
    expect(extensionSource).toContain('if (currentSubscription.licensed)');
    expect(extensionSource).toContain('runSubscriptionAttachFlow(');
    expect(extensionSource).not.toContain('ensureWindowsSubscriptionCredentials');
  });

  it('only attaches after a deploy when the CLI reported a missing subscription', () => {
    expect(extensionSource).toMatch(
      /action === 'deploy' && containsMissingSubscriptionWarning\(`\$\{result\.stdout\}\\n\$\{result\.stderr\}`\)/,
    );
  });
});

describe('pending add-on state', () => {
  it('marks add-ons pending when running individually or in an active batch', () => {
    expect(isAddonPending('ao', new Set(['ao']), new Set())).toBe(true);
    expect(isAddonPending('eda', new Set(['ao']), new Set())).toBe(false);
    expect(isAddonPending('eda', new Set(), new Set(['eda', 'fleet']))).toBe(true);
  });

  it('presents a disabled-style amber pending label', () => {
    const pending = getPendingAddonPresentation('portal');
    expect(pending.className).toBe('addon-toggle pending');
    expect(pending.label).toBe('\u23F3 portal (Helm)');
    expect(pending.ariaLabel).toBe('portal (Helm) is busy');
    expect(dashboardHtml).toContain('button.addon-toggle.pending');
  });

  it('never offers add-on names the host would reject in a batch', () => {
    expect(isValidAddonName('mcp-server')).toBe(true);
    expect(isValidAddonName('-bad')).toBe(false);
    expect(isValidAddonName('bad name')).toBe(false);
    expect(getAddonsToDeploy([
      { name: 'fleet', state: 'disabled' },
      { name: 'bad name', state: 'disabled' },
    ])).toEqual(['fleet']);
  });

  it('host guard serializes add-on and batch runs', () => {
    const guard = new AddonRunGuard();
    expect(guard.tryStartAddon('ao')).toBe(true);
    expect(guard.tryStartAddon('ao')).toBe(false);
    expect(guard.tryStartAddon('eda')).toBe(true);
    expect(guard.tryStartBatch()).toBe(false);
    guard.finishAddon('ao');
    guard.finishAddon('eda');
    expect(guard.tryStartBatch()).toBe(true);
    expect(guard.isBatchActive).toBe(true);
    expect(guard.tryStartBatch()).toBe(false);
    expect(guard.tryStartAddon('ao')).toBe(false);
    guard.finishBatch();
    expect(guard.tryStartAddon('ao')).toBe(true);
  });

  it('clears pending state from finally-posted host messages', () => {
    expect(extensionSource).toMatch(/finally \{\s*addonRunGuard\.finishAddon[\s\S]*?type: 'addon-finished'/);
    expect(extensionSource).toMatch(/finally \{\s*addonRunGuard\.finishBatch[\s\S]*?type: 'addon-batch-finished'/);
  });
});
