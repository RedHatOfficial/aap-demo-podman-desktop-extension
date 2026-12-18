# Testing the AAP Demo Podman Desktop extension

This guide covers automated checks and local testing through Podman Desktop.
The dashboard must be opened from the installed local extension; opening
`src/webview/index.html` directly with `file://` does not provide the Podman
Desktop host bridge.

## Prerequisites

- Podman Desktop 1.12 or newer
- Node.js 24 or newer, unless building the OCI image
- `aap-demo` installed and usable from the shell
- OpenShift Local (CRC) installed
- A Red Hat pull secret at a known path
- At least 16 GiB available to the CRC environment

For a full live smoke test, create or use a disposable AAP Demo environment.
Do not destroy an environment that contains data you need.

## Automated checks

From this directory:

```bash
npm ci
npm test
npm run typecheck
npm run build
```

The test suite is non-destructive. It does not create or destroy a cluster.

## Mock the CLI for dashboard testing

To exercise dashboard status, lifecycle actions, and add-on toggles without
starting an AAP Demo cluster, set `aap-demo.cliPath` in Podman Desktop to this
repository's `scripts/mock-aap-demo.sh` (Linux/macOS) or
`scripts/mock-aap-demo.cmd` (Windows). The mock CLI stores simulated state in
the system temporary directory; reset it by running the selected script with
the `reset` argument.

The mock reports a local simulator version and fake controller details. Create,
start, deploy, stop, destroy, idle, diagnose, repair, and add-on commands only
change that simulated state. They never call CRC, Podman, or AAP. Prerequisite
checks still inspect the real host, so missing CRC or pull-secret warnings may
remain visible. Keep one real Podman Desktop smoke check to confirm the host
webview bridge works.

## Test the latest Python CLI checkout

To test Python CLI changes, use the latest `aap-demo` source checkout, not the
RC4 build. From the root of that checkout, create a virtual environment and
install the checkout in editable mode so the CLI runs that source:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -e .
```

For an existing `.venv`, activate it and rerun `python -m pip install -e .`
after updating the checkout.

In Podman Desktop, open **Settings → Extensions → AAP Demo** and set
`aap-demo.cliPath` to the absolute path of that checkout's executable. From
the `aap-demo` checkout, print the path to copy into the setting with
`command -v aap-demo` after activating `.venv`.

Then stop and restart the AAP Demo extension from **Extensions → Local
Extensions**, and reopen its dashboard so it reads the new setting.

## Build and open locally

Build the extension outputs from this repository:

```bash
npm ci
npm run build
```

To add this local build to Podman Desktop for testing:

1. Run `npm run dev:local` from this repository. This builds `dist/` and
   `media/` and prints the repository path.
2. In Podman Desktop, open **Settings → Preferences → Extensions** and enable
   **Development mode**.
3. Open **Extensions → Local Extensions** and select **Add a local folder
   extension...**.
4. Select this repository:

   ```text
   <repository-root>
   ```

5. Start the extension, confirm it is **ACTIVE**, and open the AAP Demo
   dashboard. After rebuilding, stop and start the local extension to reload
   the new backend and webview files.

Podman Desktop does not provide a supported CLI for registering an arbitrary
local extension folder, so the folder-selection step is manual.

### Repeat the local workflow with Python

The repository includes a dependency-free Python helper for the repeatable
parts of local extension development:

```bash
python3 scripts/podman_extension.py verify --install
python3 scripts/podman_extension.py build --open
python3 scripts/podman_extension.py local
```

Use `build` when only the compiled extension assets need refreshing. Use
`verify` before sharing a change; it runs `npm test`, `npm run typecheck`, and
`npm run build`. The optional `--install` flag runs `npm ci` when
`node_modules` is missing. Use `python3 scripts/podman_extension.py watch --open`
for continuous rebuilds while iterating.

The helper validates the required extension manifest fields and opens Podman
Desktop, but the local folder still must be selected once under
**Extensions → Local Extensions**. It does not uninstall or replace an
existing OCI extension image.

Use `local` to build the checkout and open Podman Desktop for the replacement
workflow. If an older OCI AAP Demo extension is installed, remove it from
**Extensions → Installed**, then choose **Add a local folder extension...** and
select this repository. Podman Desktop does not expose supported automation
for those extension-management UI operations, so the helper deliberately
leaves them as visible, user-confirmed steps.

## Build an OCI extension image

To build the extension without installing npm on the host, use the standalone
container build script from the repository root:

```bash
./build-image.sh
```

Pass a different image name as the first argument when needed.

This uses the extension `Containerfile` and defaults to:

```text
localhost/aap-demo-podman-extension:dev
```

The script prints the image name and confirms that the image contains the
compiled extension assets. Do not paste a `localhost/...` tag into Podman
Desktop's **Extensions → Install custom...** dialog unless the image is
available through Podman Desktop's active engine. Otherwise the dialog may
attempt `https://localhost/v2/` and fail with an auth or self-signed
certificate error. For local source testing, use the local-folder workflow
above. Use **Install custom...** for an image pushed to a reachable registry;
the extension still calls the host `aap-demo` and CRC executables at runtime.

## Install the Quay-hosted image

The `Publish image to Quay` workflow publishes the OCI image to Quay:

```text
quay.io/aapdemo/podman-desktop:latest
```

Publishes from `main` also receive a date-based CalVer tag in `YYYY.MM.DD`
format.

In Podman Desktop, open **Extensions → Install custom...**, enter that image
name, and install it. The Quay repository must be public, or Podman must be
authenticated to Quay before installation. Use
`:feature-podman-desktop-addon` to test this feature branch image; `:latest`
is reserved for `main`. Configure the repository secrets `QUAY_USERNAME` and
`QUAY_PASSWORD` for GitHub Actions publishing.

### Updating an installed image

For a local folder extension, run `npm run build`, then disable and re-enable
the extension to reload the rebuilt files. For the Quay-hosted OCI extension,
disable/re-enable only restarts the image already installed. To pull a newly
published image, uninstall it from **Extensions → Installed**, then reinstall
it through **Extensions → Install custom...** using the desired image tag.

Prefer a commit-specific or version-specific tag when verifying an image. The
mutable `:latest` and `:main` tags may not force Podman Desktop to pull a new
image when the extension is only disabled and re-enabled.

## Local development without manually rebuilding

For the npm-only workflow, install dependencies once and start the local
watcher:

```bash
npm ci
npm run dev:watch
```

Use `npm run dev:local` when you only need a one-time build plus the local
extension setup steps. Use `npm run verify:local` before sharing a change; it
runs tests, typecheck, and the production build.

Start the continuous compiler:

```bash
npm run watch
```

Keep this terminal open. It rebuilds the extension host output in `dist/` and
the webview output in `media/` whenever source files change.

In Podman Desktop:

1. Open **Settings → Preferences → Extensions**.
2. Enable **Development mode**.
3. Open **Extensions → Local Extensions**.
4. Select **Add a local folder extension...**.
5. Choose this directory:

   ```text
   /path/to/aap-demo-podman-desktop-extension
   ```

6. Start the extension and confirm it is **ACTIVE**.
7. Confirm the dashboard opens automatically. It should also appear in the
   navigation sidebar after Podman Desktop restarts.
8. Set `aap-demo.openDashboardOnStartup` to `false`, restart Podman Desktop,
   and confirm the dashboard stays closed until opened from the status item or
   Command Palette.

If the `aap-demo` CLI is missing, the Status box shows **Install aap-demo**.
Click it to clone or update the repository in `~/.aap-demo` and run its
`install.sh`. Set `aap-demo.installLocation` in Podman Desktop settings to use
another directory. The install output appears under **Command output**. The
selected location must be empty or an existing aap-demo Git checkout; the
extension will not overwrite an unrelated directory.

When the CLI is already available, the Status box shows **Update aap-demo**.
That action pulls the configured Git checkout with `git pull --ff-only`, reruns
`install.sh`, streams its output, and refreshes the dashboard. The same action
is available as **AAP Demo: Update aap-demo CLI** in the Command Palette.

This does not update the Podman Desktop extension image itself. For the custom
Quay image, update the extension from **Extensions → Installed** and
**Extensions → Install custom...**. Podman Desktop does not expose a supported
extension self-update API to an installed extension.

When running from the cloned local checkout, the Status box also shows
**Update extension**. It pulls the extension checkout, runs `npm ci`, and
builds the backend and webview. Stop and start the local extension afterward to
load the rebuilt files. The button is hidden when the extension is running
from an OCI image.

For the temporary custom-OCI development bridge, open the dashboard from the
OCI extension and choose **Set up local extension updates**. This clones and
builds the extension source at `~/.aap-demo-podman-desktop-extension` by
default; set `aap-demo.extensionInstallLocation` to override the path. The
action does not uninstall or replace the OCI extension. Once setup succeeds,
remove the OCI extension under **Extensions → Installed**, then add the cloned
folder under **Extensions → Local Extensions**. After that one-time switch,
use **Update extension** from the local extension and stop/start it to load
the rebuilt files.

Setup requires Git, Node.js 24+, and npm. If Node.js/npm are missing or Node.js
is outdated, the dashboard offers a visible terminal install using DNF on RHEL
derivatives, Homebrew on macOS, or WinGet on Windows. Finish the command in
that terminal, return to Podman Desktop, and choose **Check again**. If no
supported package manager or terminal is available—or a RHEL package only
provides Node.js older than 24—install the runtime manually, restart Podman
Desktop, and click **Set up local extension updates** or **Update extension**
again. This is a development-only workflow; catalog-distributed users should
not need it.

After backend changes, stop and start the local extension if the extension host
does not reload. After webview changes, close and reopen the dashboard. If the
dashboard still shows old markup, confirm the watch terminal rebuilt the files
and reload the local extension.

### Opening the dashboard

The dashboard is hosted by Podman Desktop and must be opened through the
extension host:

- Click the `AAP Demo: ...` status item at the bottom of the Podman Desktop
  window; or
- Press **F1**, search for **AAP Demo: Open Dashboard**, and press **Enter**.

Opening `src/webview/index.html` directly with `file://` does not provide the
Podman Desktop host bridge, so dashboard buttons and status updates will not
work there.

## Manual smoke test

### Dashboard and status

1. Open the AAP Demo dashboard from Podman Desktop.
2. Confirm the **Status** box shows the cluster state, infrastructure, and
   last-updated time.
3. Confirm prerequisites appear inside the Status box:
   - CRC executable and resolved path;
   - configured CPU count and minimum;
   - pull-secret path and existence;
   - available memory and the minimum.
4. When CRC is not detected, click **Install with Podman Desktop**. Confirm
   Podman Desktop opens the OpenShift Local extension page. The user must
   confirm installing that extension, then use its dashboard's **Install**
   flow for CRC binaries; return to AAP Demo and refresh prerequisites.
5. Click **Refresh status** and confirm the timestamp and command output update.

When `aap-demo` is unavailable, confirm that Refresh status and lifecycle actions
show an actionable missing-CLI message and the **Install aap-demo** action rather
than a portal or child-process error. After installing the CLI, retry Refresh
status without restarting Podman Desktop.

On macOS, this can be reproduced safely when `aap-demo` is provided through a
symlink: temporarily remove the symlink from `PATH`, refresh status, and confirm
that the failed **aap-demo CLI** prerequisite includes the inline instruction to
select **Install aap-demo**. Restore the symlink afterward.

Navigate away from the dashboard, wait for a status refresh, and confirm the
bottom AAP Demo status item remains visible and reflects the latest cluster
state. Reopen the dashboard and confirm its details refresh normally.

Repeat the reopen check on each available host OS (macOS, Linux, and Windows):
stop and start the local extension after rebuilding, open the dashboard, navigate
away, change or refresh the AAP Demo state, and reopen the dashboard. The status
should refresh immediately on reveal; the status bar should continue polling
while the dashboard is closed. The automated status-persistence tests use
platform-neutral paths and should pass unchanged on all three operating systems.

On Windows, set `aap-demo.cliPath` to the installed `.cmd` file both with and
without surrounding quotes, then confirm Refresh status succeeds and the CLI
receives the `status` argument.

### Lifecycle actions

Use a disposable environment for state-changing tests.

1. Confirm the controls are grouped and ordered as **Start**, **Stop**;
   **Deploy AAP**, **Diagnose**, **Repair**, **Set idle**; then **Destroy cluster**,
   with visible spacing between the groups.
2. Click **Create cluster** when no cluster exists and confirm streamed output.
3. Click **Deploy AAP** after the cluster is ready.
4. Refresh status and confirm routes, credentials, and add-ons appear.
5. Use **Diagnose** and confirm command output is shown.
6. Use **Repair** after a recoverable cluster issue and confirm command output
   reports the repair steps and any problem pods restarted.
7. Test **Set idle** and confirm it changes to **Wake AAP**.
8. Use **Destroy cluster** only when cleanup is explicitly intended.

For a Flatpak installation, confirm Deploy can find a host-installed `getcap`
under `/usr/sbin` and does not report the utility as missing.

If the cluster already exists and should be preserved, limit the test to
**Refresh status**, **Diagnose**, and read-only dashboard checks.

### Add-ons

1. Confirm add-ons are displayed alphabetically.
2. Confirm enabled add-ons are green and disabled add-ons are grey.
3. Confirm the helper text says `green means enabled and grey means disabled`.
4. Click an add-on toggle and confirm it becomes temporarily unavailable while
   the command runs.
5. Refresh status and confirm the add-on state changed.

### Routes and credentials

1. Confirm each AAP route has its own **Copy** button.
2. Click the route link itself and confirm it still opens the exact URL in the
   default browser.
3. Click a route's **Copy** button and confirm it copies that route's exact URL
   and briefly reports **Copied**.
4. Temporarily deny or disable clipboard access and confirm the same button
   reports **Copy failed**, not **Copied**.
5. Confirm credentials are masked initially and that the value, **Show**/**Hide**,
   and **Copy** controls have space from the card's right edge.
6. Use **Show**/**Hide** to reveal and re-mask a credential.
7. Use credential **Copy** and confirm it reports **Copied** on success and
   **Copy failed** when clipboard access fails.

## Troubleshooting

### Manifest metadata error

The selected folder must contain the extension `package.json` with `name`,
`displayName`, `version`, `publisher`, and `description`. Select the
`podman-desktop-extension` folder, not the repository parent or `src` folder.

### `spawn ... ENOENT`

Podman Desktop may have a smaller `PATH` than your terminal. Set the full path
in **Settings → Extensions → AAP Demo**:

```text
aap-demo.cliPath = /Users/cferman/.local/bin/aap-demo
```

Alternatively, use the configured path supported by your installation and
restart the local extension.

### Status says not running even though CRC is running

Check the CLI and CRC directly from a terminal:

```bash
aap-demo status
crc status -o json
```

Then verify `aap-demo.crcPath` points to the actual CRC executable and refresh
the dashboard.

### Changes are not visible

Confirm `npm run watch` is still running, then:

1. Check that `dist/extension.js` or `media/index.html` has a recent timestamp.
2. Stop and start the local extension from the Extensions page.
3. Reopen AAP Demo Dashboard.

### Host bridge unavailable

Do not test by opening the HTML file directly. Open the dashboard from the
active Podman Desktop extension so the `acquirePodmanDesktopApi()` bridge is
available.

## Cleanup

Stop the watcher with `Ctrl-C` when finished. Stop the local extension from the
Podman Desktop Extensions page if it should no longer run.
