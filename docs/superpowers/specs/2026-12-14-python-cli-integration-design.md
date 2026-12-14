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
publishes the `aap-demo` package, declares Python `>=3.9`, and provides
`aap-demo update` to upgrade the pipx installation. The extension already has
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
- Update it with `aap-demo update`, which delegates to `pipx upgrade aap-demo`.
- Keep the extension's configured `aap-demo.cliPath` setting supported.
- Do not remove an existing source checkout or relocate a user's CLI data.
- Deprecate the extension's `aap-demo.installLocation` source-checkout setting
  with clear UI/documentation; do not use it to install the packaged CLI.

## Windows installation flow

The extension should actively install missing Python, pipx, and `aap-demo`
prerequisites after the user selects **Install aap-demo**. Run installation
commands in a visible PowerShell terminal so users can see progress and answer
WinGet or installer prompts. Do not install silently or elevate privileges.

1. Check the host prerequisites separately. Python can be installed on Windows
   Home, but OpenShift Local/CRC requires a fully updated Windows 11 edition
   other than Home and must be installed on the local `C:` drive.
2. If the Python install manager is missing, open a visible PowerShell terminal
   and run:

   ```powershell
   winget install 9NQ7512CXL7T -e
   ```

   The user closes and reopens PowerShell before continuing so the `py`
   launcher is available. The extension provides **Check again** between
   stages and proceeds only after a fresh prerequisite check succeeds.
3. If Python 3.13 is missing, install it and verify the interpreter:

   ```powershell
   py install 3.13
   py -3.13 --version
   ```

4. If pipx is missing, bootstrap it and add its application directory to the
   user's PATH:

   ```powershell
   py -3.13 -m pip install --user pipx
   py -3.13 -m pipx ensurepath
   ```

   Start a fresh PowerShell process before any command that depends on the PATH
   update. The extension should also resolve the configured pipx app directory
   directly so its own older PATH does not prevent CLI discovery.
5. If the package is missing, install and verify the CLI:

   ```powershell
   pipx install aap-demo
   aap-demo version
   ```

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
actions. The **Update aap-demo** action invokes the CLI's `update` command so
the Python package owns its upgrade behavior. A configured custom executable
that is not a pipx installation should show the CLI's actionable error rather
than having the extension clone or rewrite a separate checkout.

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

- If WinGet is unavailable, show the manual Python install-manager and Python
  instructions. If an install command fails or is declined, report the failed
  stage and leave it available for retry.
- If a stage changes PATH, explain that a fresh PowerShell session is required
  and provide **Check again**; do not claim the runtime is available until a
  fresh check succeeds.
- If Python, pipx, or the CLI is missing or too old, identify the missing
  prerequisite and give the exact next command.
- If the CLI command resolves to a legacy or custom installation that cannot
  perform `update`, preserve it and show the supported migration command or
  setup path.
- Keep Python-install success distinct from CRC eligibility and cluster
  readiness.

## Acceptance criteria

1. A clean Windows profile can use the extension's visible install flow to
   install Python 3.13, pipx, and the published `aap-demo` package without
   Git Bash. The user only needs to respond to installer prompts and refresh
   the PowerShell session at the documented checkpoints.
2. A profile with Python 3.13 and pipx already present can install the CLI
   without repeating completed setup stages.
3. The extension discovers the pipx-installed command after a PATH change or
   gives a precise restart instruction; lifecycle commands and add-ons use the
   Python CLI correctly.
4. The extension's update action calls `aap-demo update` and reports success or
   the CLI's actionable failure.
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
