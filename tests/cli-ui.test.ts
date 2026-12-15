import { describe, expect, it } from 'vitest';
import { handleCliMissing, renderCliActions, renderPythonCliInstall } from '../src/webview/cli-ui';

describe('handleCliMissing', () => {
  it('reveals the install action and reports that the CLI is missing', () => {
    const ui = {
      statusState: { textContent: 'Running' },
      statusDot: { className: 'status-dot running' },
      statusSummary: { textContent: 'Cluster ready' },
      toolVersion: { textContent: 'CLI: unknown' },
      installCli: { hidden: true, disabled: true, title: '' },
      updateCli: { hidden: false, disabled: false, title: '' },
    };
    const output: string[] = [];

    handleCliMissing(ui, message => output.push(message));

    expect(ui.installCli.hidden).toBe(false);
    expect(ui.installCli.disabled).toBe(false);
    expect(ui.installCli.title).toMatch(/Python.*pipx/);
    expect(ui.updateCli.hidden).toBe(true);
    expect(ui.statusState.textContent).toBe('CLI not installed');
    expect(ui.statusSummary.textContent).toBe('Install aap-demo in the Status box to get started.');
    expect(ui.toolVersion.textContent).toBe('CLI: not installed');
    expect(output[0]).toContain('pipx');
  });
});

describe('CLI setup actions', () => {
  const makeUi = () => ({
    statusSummary: { textContent: '' },
    installCli: { hidden: true, disabled: false, title: '' },
    updateCli: { hidden: true, disabled: false, title: '' },
    checkPythonCli: { hidden: true, disabled: false, title: '' },
  });

  it('offers Update only when the configured CLI is pipx-managed', () => {
    const ui = makeUi();
    renderCliActions(ui, false);
    expect(ui.installCli).toMatchObject({ hidden: false, disabled: false, title: expect.stringMatching(/Python.*pipx/) });
    expect(ui.updateCli.hidden).toBe(true);
    renderCliActions(ui, true, false);
    expect(ui.installCli.hidden).toBe(true);
    expect(ui.updateCli.hidden).toBe(true);
    renderCliActions(ui, true, true);
    expect(ui.updateCli).toMatchObject({ hidden: false, title: expect.stringContaining('pipx upgrade') });
  });

  it('shows Check again only for an open terminal and restores Install after a failed stage', () => {
    const ui = makeUi();
    renderPythonCliInstall(ui, { type: 'python-cli-install-progress', stage: 'pipx', message: 'Opening PowerShell' });
    expect(ui.statusSummary.textContent).toBe('Opening PowerShell');
    expect(ui.installCli.disabled).toBe(true);
    expect(ui.checkPythonCli.hidden).toBe(true);
    renderPythonCliInstall(ui, { type: 'python-cli-install-needs-refresh', stage: 'pipx', message: 'Open a fresh PowerShell' });
    expect(ui.statusSummary.textContent).toBe('Open a fresh PowerShell');
    expect(ui.checkPythonCli).toMatchObject({ hidden: false, disabled: false });
    renderPythonCliInstall(ui, { type: 'python-cli-install-failed', stage: 'pipx', message: 'Retry setup' });
    expect(ui.statusSummary.textContent).toBe('Retry setup');
    expect(ui.installCli).toMatchObject({ hidden: false, disabled: false });
    expect(ui.checkPythonCli.hidden).toBe(true);
    renderPythonCliInstall(ui, { type: 'python-cli-install-complete', stage: 'aap-demo', message: 'CLI ready' });
    expect(ui.statusSummary.textContent).toBe('CLI ready');
    expect(ui.installCli.hidden).toBe(true);
    expect(ui.updateCli.hidden).toBe(true);
  });
});
