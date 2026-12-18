import type { DashboardPythonCliInstallMessage } from '../dashboard-protocol';

type TextElement = Pick<HTMLElement, 'textContent'> | null;
type StatusDotElement = Pick<HTMLElement, 'className'> | null;
type CliButtonElement = Pick<HTMLButtonElement, 'disabled' | 'hidden' | 'title'> | null;

interface CliActionsUi {
  installCli: CliButtonElement;
  updateCli: CliButtonElement;
}

interface PythonCliInstallUi extends CliActionsUi {
  statusSummary: TextElement;
  checkPythonCli: CliButtonElement;
}

export interface CliMissingUi extends CliActionsUi {
  statusState: TextElement;
  statusDot: StatusDotElement;
  statusSummary: TextElement;
  toolVersion: TextElement;
}

export function renderCliActions(
  ui: CliActionsUi,
  cliAvailable: boolean,
  updateAvailable = false,
  installing = false,
): void {
  if (ui.installCli) {
    ui.installCli.hidden = cliAvailable;
    ui.installCli.disabled = installing;
    ui.installCli.title = 'Install aap-demo with Python and pipx';
  }
  if (ui.updateCli) {
    ui.updateCli.hidden = !cliAvailable || !updateAvailable || installing;
    ui.updateCli.title = 'Run pipx upgrade aap-demo';
  }
}

export function renderPythonCliInstall(ui: PythonCliInstallUi, message: DashboardPythonCliInstallMessage): void {
  const complete = message.type === 'python-cli-install-complete';
  const installing = !complete && message.type !== 'python-cli-install-failed';
  // Completion alone does not prove this is a pipx-managed default install.
  // Wait for refreshed prerequisites to decide whether Update is available.
  renderCliActions(ui, complete, false, installing);
  if (ui.statusSummary) ui.statusSummary.textContent = message.message;
  if (ui.checkPythonCli) {
    ui.checkPythonCli.hidden = message.type !== 'python-cli-install-needs-refresh' && !message.checkAgain;
    ui.checkPythonCli.disabled = false;
  }
}

export function handleCliMissing(ui: CliMissingUi, writeOutput: (text: string) => void, installing = false): void {
  if (ui.statusState) ui.statusState.textContent = 'CLI not installed';
  if (ui.statusDot) ui.statusDot.className = 'status-dot unknown';
  if (ui.toolVersion) ui.toolVersion.textContent = 'CLI: not installed';
  if (installing) return;

  if (ui.statusSummary) {
    ui.statusSummary.textContent = 'Install aap-demo in the Status box to get started.';
  }
  renderCliActions(ui, false, false);
  writeOutput(
    'The aap-demo CLI is missing. Use Install aap-demo in the Status box to install the package with pipx.',
  );
}
