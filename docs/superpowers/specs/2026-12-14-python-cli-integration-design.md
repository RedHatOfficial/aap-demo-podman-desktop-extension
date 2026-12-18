# Python CLI Integration Design

Date: 2026-12-14. Status: approved direction; Python CLI Fix SSL compatibility is tracked by upstream issue #476.

## Goal

Update the Podman Desktop extension to install, discover, run, and update the
pure-Python `aap-demo` CLI through pipx, including a guided Python 3.13 setup on
Windows.

## Current context

The extension currently clones the `aap-demo` source repository and runs its
platform installer. Windows uses the upstream PowerShell installer, with Git
and Bash still involved in the legacy CLI path. The upstream Python project
publishes the `aap-demo` package and declares Python `>=3.9`. An installed
legacy checkout wrapper may still respond to version checks while routing its
`update` command to `git pull`, so the extension must update the package through
pipx directly. The extension already has
CLI discovery, a dashboard install/update flow, configured `aap-demo.cliPath`,
and platform-aware host command execution.

The published PyPI Python package exposes the `trust.install_ca` setting, but
that setting only enables trust during supported lifecycle operations; it is
not itself a repair command. In the published build, `status` reports TLS
trust but does not retry CA installation, while `deploy` performs trust as
part of a full deployment. Current upstream `main` contains `aap-demo
trust-ca`, but the published PyPI build does not. Upstream #476 tracks shipping
a supported CA recovery action in the Python package and reconciling the
documentation with released behavior.

## Ingress CA recovery compatibility

Treat [upstream issue #476](https://github.com/RedHatOfficial/aap-demo/issues/476)
as a release gate for **Fix SSL** compatibility. Before completing the CLI
migration, verify the pipx-installed package exposes a documented public
existing-cluster CA recovery action and a result the extension can verify. Use
that action through the configured `aap-demo.cliPath`. Do not treat
`trust.install_ca` as a standalone command, assume `status` installs trust in
the published build, use `deploy` as a repair workaround, or call private
Python APIs. Python installation, package update, and ordinary lifecycle
commands can proceed independently while the upstream issue is open.

The Python CLI is the supported installation contract for this work:

- Install the released CLI with `pipx install aap-demo`.
- Update it with `pipx upgrade aap-demo`; do not invoke an executable's
  `update` command from the extension.
- Offer Update only when readiness confirms the default CLI belongs to pipx.
  A legacy wrapper alone follows the install flow, and a custom `cliPath` does
  not expose the extension's package updater.
- Keep the extension's configured `aap-demo.cliPath` setting supported.
- Do not remove an existing source checkout or relocate a user's CLI data.
- Deprecate the extension's `aap-demo.installLocation` source-checkout setting
  with clear UI/documentation; do not use it to install the packaged CLI.

## Windows installation flow

The extension should actively install missing Python, pipx, and `aap-demo`
prerequisites after the user selects **Install aap-demo**. Run all missing
installation commands in one visible PowerShell session so users can see
progress and answer WinGet or installer prompts. Do not install silently or
elevate privileges. Refresh the dashboard automatically after the session
reports completion.

1. Check the host prerequisites separately. Python can be installed on Windows
   Home, but OpenShift Local/CRC requires a fully updated Windows 11 edition
   other than Home and must be installed on the local `C:` drive.
2. If Python 3.13 is missing, open a visible PowerShell terminal and install
   the runtime directly with WinGet:

   ```powershell
   winget install --id Python.Python.3.13 --exact --source winget --interactive
   ```

   Refresh PowerShell's PATH and verify the interpreter before continuing:

   ```powershell
   py -3.13 --version
   ```

3. If pipx is missing, bootstrap it and add its application directory to the
   user's PATH:

   ```powershell
   py -3.13 -m pip install --user pipx
   py -3.13 -m pipx ensurepath
   ```

   Refresh PowerShell's PATH before any command that depends on the PATH update.
4. If the package is missing, install it through pipx:

   ```powershell
   pipx install aap-demo
   ```

The terminal writes a completion result for the extension. Recheck the Python
runtime and pipx-managed CLI before reporting success; surface command failures
and let the user retry, skipping prerequisites that completed successfully.
On Windows, invoke pipx through `py -3.13 -m pipx` and run the aap-demo package
through the pipx venv's signed `python.exe -m aap_demo` entry point instead of
executing generated `.exe` shims that Smart App Control may block.

   The extension must account for the host process having a stale PATH after
   installation: discover the pipx app directory and include it in child
   command environments, or clearly request the necessary Podman Desktop
   restart when the executable cannot be resolved.

The flow must check each prerequisite and skip completed steps. It must report
install failure and preserve user files. A legacy executable collision must
produce explicit recovery guidance; the extension must not delete an existing
CLI shim or checkout automatically.

## Cross-platform CLI lifecycle

Use the pipx package as the CLI distribution on Windows, macOS, and Linux.
Platform-specific guidance should help users obtain pipx when it is missing,
using the supported package-manager or manual paths. The Windows 3.13 bootstrap
above is the dedicated extension-run installation path described by this
design.

After installation, use the configured CLI executable for normal dashboard
actions. The **Update aap-demo** action invokes `pipx upgrade aap-demo` through
the native host or Flatpak host bridge. It never invokes the executable's
`update` command, which could still perform a Git pull for a legacy wrapper.
Hide the action until the default executable is verified as pipx-managed; for
a custom executable, report that its package manager must perform updates.

Preserve the existing data directory and settings mappings for pull-secret,
CRC resources, AO credentials, and configured CLI path. Keep Linux, macOS,
Flatpak host dispatch, Windows native command invocation, and the existing
dashboard protocol working.

## Onboarding and prerequisite boundaries

Update extension documentation to place Python/pipx before the first
`aap-demo` command and retain the rest of the supplied onboarding flow:

- OpenShift Local installed through its supported Windows installer, using the
  MicroShift preset and local `C:` drive where applicable.
- `kubectl` installed and verified.
- Red Hat pull secret stored at `$HOME\.config\aap-demo\pull-secret.txt` (or
  configured in Podman Desktop settings).
- Cluster creation, AAP deployment, and status inspection through the extension.
- The project machine recommendation of about 8 processors and 24 GB memory.

The extension installs only the Python CLI toolchain. It does not install CRC,
`kubectl`, create the cluster, or download/store the Red Hat pull secret without
the existing user-facing flow. CRC platform restrictions are explained
independently from Python setup.

## Failure behavior

- If WinGet is unavailable, show the manual Python 3.13 install instructions.
  If an install command fails or is declined, report the failure and leave it
  available for retry.
- After commands change PATH, refresh it in the running PowerShell process.
  Do not claim setup succeeded until the extension rechecks the runtime and CLI.
- If Python, pipx, or the CLI is missing or too old, identify the missing
  prerequisite and give the exact next command.
- If the CLI command resolves to a legacy or custom installation that cannot
  perform `update`, preserve it and show the supported migration command or
  setup path.
- Keep Python-install success distinct from CRC eligibility and cluster
  readiness.

## Acceptance criteria

1. A clean Windows profile can use one visible PowerShell session to install
   Python 3.13, pipx, and the published `aap-demo` package without Git Bash.
   The user only needs to respond to installer prompts.
2. A profile with Python 3.13 and pipx already present can install the CLI
   without repeating completed setup stages.
3. The extension discovers the pipx-installed command after a PATH change or
   gives a precise restart instruction; lifecycle commands and add-ons use the
   Python CLI correctly.
4. The extension's update action runs `pipx upgrade aap-demo` only for a
   verified pipx-managed default install, including through the Flatpak host
   bridge. It never runs the executable's `update` command.
5. Existing CLI data, pull-secret, credentials, configured `cliPath`, and
   unrelated source checkout files are preserved.
6. Linux, macOS, and Flatpak execution remain supported with platform-specific
   pipx guidance and no regression in the dashboard protocol.
7. Windows onboarding distinguishes Python installation from CRC's Windows 11
   edition and local-drive requirements and retains kubectl and pull-secret
   guidance.
8. Fix SSL uses a documented CA recovery action present in the pipx-installed
   Python package and reports success only after verifying trust. The
   `trust.install_ca` setting is not treated as a repair command.

## Out of scope

- Changing the upstream `aap-demo` package or its Python install contract.
- Installing CRC, `kubectl`, Git, Podman Desktop, or Python dependencies used
  inside the local cluster.
- Automatically migrating or deleting legacy CLI checkouts, launchers, user
  configuration, or cluster state.
- Changing the extension's Node.js or Podman Desktop engine requirements.

## References

- [aap-demo package metadata](https://github.com/RedHatOfficial/aap-demo/blob/main/pyproject.toml)
- [aap-demo installation guide](https://github.com/RedHatOfficial/aap-demo/blob/main/README.md)
- [aap-demo on PyPI](https://pypi.org/project/aap-demo/)
- [ADR-015: Ingress CA Trust via User Certificate Stores](https://github.com/RedHatOfficial/aap-demo/blob/main/docs/adr/015-ingress-ca-user-store-trust.md)
- [Python for Windows](https://docs.python.org/3/using/windows.html)
- [pipx installation guide](https://pipx.pypa.io/latest/how-to/install-pipx.html)
- [OpenShift Local/CRC installation requirements](https://crc.dev/docs/installing/)
- [Upstream Python package CA recovery issue #476](https://github.com/RedHatOfficial/aap-demo/issues/476)
- [Earlier standalone trust-ca request #439](https://github.com/RedHatOfficial/aap-demo/issues/439)
