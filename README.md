# AAP Demo

[![Quay status](https://quay.io/repository/aapdemo/podman-desktop/status)](https://quay.io/repository/aapdemo/podman-desktop/status)

Run and manage a local Ansible Automation Platform demo environment from
Podman Desktop. The extension wraps the `aap-demo` CLI with a dashboard for
cluster lifecycle, prerequisites, routes, credentials, diagnostics, and optional
add-ons.

## Quick install

In Podman Desktop, open **Extensions → Install custom...**, select **OCI
Image**, and enter:

```text
quay.io/aapdemo/podman-desktop:latest
```

Images published from `main` also receive a Calendar Versioning tag in
`YYYY.MM.DD` format.

Select **Install**. Before creating a cluster, complete the requirements below.

For local development, do not enter a `localhost/...` image in **Install
custom...** unless that image is available through the Podman engine selected
by Podman Desktop. If it is not, Podman Desktop treats the name as a registry
reference and may report an auth or certificate error for `https://localhost`.
Use the local-folder workflow instead: run `npm run dev:local`, then select
the repository under **Extensions → Local Extensions → Add a local folder
extension...**. The OCI image workflow is intended for an image pushed to a
reachable registry.

## Requirements

The `aap-demo` CLI is a Python package installed and updated with pipx. On
Windows, the guided setup installs Python 3.13 when needed. On macOS and Linux,
use the Python version supported by your host; current pipx requires Python
3.11 or newer, while `aap-demo` supports Python 3.9 or newer. Install pipx using
the host's package manager or the
[official pipx instructions](https://pipx.pypa.io/stable/installation/), then
run `pipx ensurepath` and restart the terminal or Podman Desktop so it sees the
updated PATH. The dashboard's **Install aap-demo** action shows platform
specific pipx guidance when pipx is missing. For the guided Windows setup, see
[Windows Python setup](docs/windows-python-setup.md).

## OpenShift Local (CRC) requirements

AAP Demo runs on OpenShift Local (CRC). Install the **OpenShift Local** extension
in Podman Desktop, then open that extension's dashboard and use its **Install**
flow to install the CRC binaries. If AAP Demo does not detect CRC, use
**Install with Podman Desktop** in the dashboard's **Status** box; confirm the
extension installation in Podman Desktop, finish installing CRC from its
dashboard, then refresh AAP Demo's prerequisites. AAP Demo does not install CRC
or accept Podman Desktop prompts on your behalf. See the
[OpenShift Local installation guide](https://podman-desktop.io/docs/openshift/openshift-local).

You also need a Red Hat pull secret. AAP Demo first looks for
`~/.config/aap-demo/pull-secret.txt`, then checks its existing
`~/.aap-demo/pull-secret.txt`, `pull-secret.json`, and `pull-secret` paths. To
use another file, set `aap-demo.pullSecretPath`.

CRC requires at least **8 CPUs** and **16 GiB of memory**. The project
recommends having about **8 processors and 24 GiB of memory available**; AAP
Demo defaults to allocating **8 CPUs** and **24 GiB**. Configure
`aap-demo.cpus` and `aap-demo.memory` if needed.

## Use AAP Demo

Open the dashboard by clicking the **AAP Demo** item at the bottom of Podman
Desktop, or press **F1** and run **AAP Demo: Open Dashboard**.

Use it to create, start, deploy, stop, destroy, diagnose, repair, and inspect
the cluster. Add-ons are listed alphabetically; green means enabled and gray
means disabled.

## Add-ons

Use add-ons to turn on optional capabilities after AAP is deployed.

- **AO with OpenAI** deploys Automation Orchestrator and configures it to use an
  OpenAI-compatible API endpoint and model.
- **AO with Ollama** deploys Automation Orchestrator and configures it to use a
  local Ollama provider.
- **AO no AI** deploys Automation Orchestrator without connecting an AI
  provider.
- **MCP server** exposes the local AAP instance through an MCP endpoint for
  compatible clients.
- **portal (Helm)** deploys the Self-Service Portal through the Helm path.
- **portal operator (amd64 only)** enables the portal operator path. This add-on
  is only intended for amd64 local environments.

## Local development

Install dependencies, then run the local watcher:

```bash
npm ci
npm run dev:watch
```

The command prints the Podman Desktop local-extension setup steps and rebuilds
the backend and webview as files change. Use `npm run dev:local` for a one-time
build, or `npm run verify:local` before sharing changes.

### Set up a local extension checkout from the OCI extension

When developing from the installed OCI image, open the AAP Demo dashboard and
choose **Set up local extension updates** in the **Status** box. This action:

1. Checks for Git, Node.js 24 or newer, and npm.
2. Clones the official extension repository, or fast-forwards an existing
   checkout whose `origin` is the official repository.
3. Runs `npm ci` and the production build in that checkout.

The default checkout is `~/.aap-demo-podman-desktop-extension`. Override it with
`aap-demo.extensionInstallLocation`. The action never overwrites a non-Git
directory, silently installs packages, elevates privileges, or uninstalls the
OCI extension. If Node.js or npm is missing, the dashboard offers a visible
terminal-based install when a supported package manager is available; review
and run that command yourself, then choose **Check again**.

After setup succeeds, remove the OCI extension from **Extensions → Installed**
and add the reported checkout under **Extensions → Local Extensions**. This
one-time switch is manual because Podman Desktop does not provide a supported
API for an extension to replace itself. Once the local extension is running,
pull source changes in the checkout with Git. Run `npm run dev:local` for a
one-time build or `npm run dev:watch` while developing. Stop and start the local
extension afterward so Podman Desktop loads the rebuilt backend and webview.

The extension source checkout is independent of the packaged `aap-demo` CLI.
`aap-demo.extensionInstallLocation` controls this development checkout.
`aap-demo.installLocation` is a deprecated compatibility setting; it does not
select the pipx package location, and the CLI installer leaves any existing
source directory untouched. This workflow is intended for development and is
not required for catalog-distributed installations.

## Install the aap-demo CLI

If the CLI is missing and pipx is available, click **Install aap-demo** in the
**Status** box to install the Python package with pipx. You can also run
**AAP Demo: Install aap-demo CLI** from the F1 Command Palette. On Windows, the
guided setup can install Python 3.13 and pipx first. On macOS and Linux, follow
the displayed pipx guidance, open a fresh terminal or restart Podman Desktop,
then retry the install action.

## Updating

Select **Update aap-demo** in the Status box to install the extension’s tested
CLI version, `2.0.0rc5`, through pipx. The same version is used for repairs.
Windows supports native Product Demos starting with this version. EDA Playground
still requires Bash in this release, and AMCE requires a Unix control node.
The button is available when the default CLI is confirmed to belong to pipx;
legacy checkout wrappers and custom `aap-demo.cliPath` executables are not
used as package updaters.

See the [release notes](RELEASE_NOTES.md) for recent changes and improvements.

For the OCI extension image, disabling and re-enabling the extension only
restarts the installed image; it does not guarantee a fresh pull of a changed
tag. To install a newly published image, uninstall the extension from
**Extensions → Installed**, then install the desired OCI tag again.

## Troubleshooting

- If CRC is not detected, install it through the OpenShift Local extension in
  Podman Desktop.
- If Podman Desktop is installed as a Flatpak, host commands and credential
  files require `flatpak-spawn --host`. The extension does not fall back to
  writing host credentials inside the sandbox.
- **Fix SSL** appears only when the configured CLI advertises its `trust-ca`
  recovery command. The currently published Python package does not expose
  that command; upstream release support is tracked in
  [aap-demo issue #476](https://github.com/RedHatOfficial/aap-demo/issues/476).
  The `trust.install_ca` setting controls CA installation during deployment;
  setting it does not provide a standalone repair command.
- If the CLI is not found after installation, restart Podman Desktop.
- On Windows, install Git for Windows if prompted: `winget install --id Git.Git -e`.

When enabling AO with OpenAI, the API key is passed to the host-side CLI
through standard input rather than process arguments. A key already saved in
the configured AO key file is reused without another prompt.

The AAP Demo status item continues refreshing while the dashboard is hidden or
you navigate to another Podman Desktop page. Reopen the dashboard to see the
latest details.

The extension does not install CRC or accept Podman Desktop prompts on your
behalf.
