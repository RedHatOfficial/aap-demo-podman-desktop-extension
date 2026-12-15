# ADR-010: Python CLI installation and Fix SSL compatibility

- Status: Accepted
- Date: 2026-12-14
- Design: [Python CLI integration design](../superpowers/specs/2026-12-14-python-cli-integration-design.md)
- Plan: [Python CLI integration implementation plan](../superpowers/plans/2026-12-14-python-cli-integration.md)
- Related: [ADR-001](001-cli-installation-and-resource-settings.md),
  [ADR-004](004-flatpak-host-bridge-and-secret-handling.md),
  [ADR-005](005-noninteractive-ca-trust.md), and
  [upstream issue #476](https://github.com/RedHatOfficial/aap-demo/issues/476)

## Context

The extension's current CLI maintenance flow clones or reuses an `aap-demo`
source checkout and runs its installer. The upstream project is moving to a
Python CLI distributed through pipx. On Windows, Python is not included by
default, so the extension needs a visible setup flow that installs Python when
it is missing and then installs pipx and `aap-demo`.

The new CLI changes executable discovery, install and update behavior,
environment variable names, and status output. Existing extension settings,
user data, source checkouts, CRC setup, and pull-secret handling must remain
usable. In addition, the dashboard's **Fix SSL** action currently invokes
`aap-demo trust-ca`. The `trust.install_ca` setting is a configuration switch,
not a standalone repair action. The published Python package does not include
the `trust-ca` command currently present on upstream `main`, and its `status`
command reports trust without reapplying it. Upstream issue #476 tracks a
supported recovery action in the pipx package and consistent documentation.

## Decision

### Use the pipx-distributed Python CLI

Install and update the published Python package through pipx on supported
platforms:

- Install with `pipx install aap-demo`.
- Update with `pipx upgrade aap-demo`; do not invoke `aap-demo update` from the
  extension because a legacy checkout wrapper can route that command to `git pull`.
- Offer the Update button only after confirming the default `aap-demo` command
  is installed in pipx. A legacy wrapper alone requires package installation,
  and a custom `aap-demo.cliPath` has no extension-managed update action.
- Keep `aap-demo.cliPath` as the configured executable override.
- Deprecate `aap-demo.installLocation` for CLI installation without deleting,
  moving, or rewriting an existing checkout or user data.
- Keep normal CLI actions behind `AapDemoService`, preserving native host
  execution and the Flatpak host bridge.

The Python CLI's environment and output contracts must be reflected in the
extension. In particular, map the configured pull-secret path to
`AAP_DEMO_PULL_SECRET`, map the AO model key to `AO_LLM_API_KEY`, and support
the Python CLI's status output while preserving the dashboard model and
configured executable precedence.

### Install missing Windows prerequisites visibly

When the user selects **Install aap-demo**, inspect setup state and install
only missing prerequisites in one visible PowerShell session. Install the
Python 3.13 runtime directly with
`winget install --id Python.Python.3.13 --exact --source winget --interactive`
when `py -3.13` is unavailable. Then verify Python, bootstrap pipx with
`py -3.13 -m pip install --user pipx`, run
`py -3.13 -m pipx ensurepath` when needed, and install `aap-demo` through
`py -3.13 -m pipx`. Refresh PATH between commands that depend on newly
installed tools. On Windows, do not execute pipx's or aap-demo's generated
`.exe` console shims; invoke pipx with `py -3.13 -m pipx` and invoke aap-demo
with the pipx venv's signed `python.exe -m aap_demo` entry point. This avoids
Smart App Control blocks on unsigned generated launchers.

Report progress and failures in the visible terminal and dashboard. After the
terminal reports completion, recheck Python and the pipx-managed CLI before
marking setup complete. Allow retry; completed prerequisites are skipped. Do
not elevate privileges, remove conflicting executables, or modify an existing
checkout automatically. Python installation eligibility is independent of
CRC eligibility: CRC's Windows edition and local `C:` drive requirements
remain separate prerequisite guidance.

### Keep cluster and user data workflows separate

The extension installs the Python CLI toolchain only. It does not install CRC
or `kubectl`, create a cluster, or download the Red Hat pull secret. Preserve
the existing settings and credential workflows, add
`$HOME/.config/aap-demo/pull-secret.txt` as the preferred default pull-secret
location, and retain existing paths and configured overrides.

### Attach an AAP subscription through supported controller APIs

Before offering subscription attachment, check the controller's license
status. Hide the action when the controller already reports a valid
subscription, and show the verified subscription status in the dashboard.

Expose `aap-demo.subscriptionManifestPath` as a file-path preference for a
complete Red Hat subscription manifest ZIP. When configured, upload that
manifest to the controller config endpoint as base64 JSON and verify the
resulting license through the controller config API. When the path is empty,
prompt for Red Hat account credentials and use the controller's public
subscriptions and attach endpoints. Do not put usernames or passwords in
ordinary extension preferences: store them with Podman Desktop's
`ExtensionContext.secrets` API, migrate the legacy default credential file, and
retain the protected-file fallback if secret storage is unavailable.

When the installed Python CLI advertises `--auto-attach-subscription`, save the
login through the CLI's credential-store command and pass that public deploy
flag. Detect the capability before using it; do not assume every published CLI
version supports it. Subscription manifest paths and account credentials remain
separate inputs.

### Gate Fix SSL on a released public recovery action

Do not treat `trust.install_ca` as a command, assume `status` installs trust
in the published package, use a full `deploy` as a repair workaround, or call
private Python APIs. Before completing the Fix SSL migration, verify the
pipx-installed package contains a documented public action that can retry CA
installation for an existing cluster and exposes a result the extension can
verify. Track the upstream release and documentation contract in issue #476.
Python installation, package updates, and ordinary lifecycle integration can
proceed independently of this Fix SSL gate.

## Alternatives considered

- **Continue cloning and installing a source checkout:** This preserves the
  legacy distribution path and keeps Git/Bash requirements on Windows. Use the
  Python package and pipx as the distribution contract instead.
- **Install Python and pipx silently:** This hides package-manager prompts and
  makes setup progress difficult to inspect. Use a visible PowerShell session
  that installs missing components in sequence and reports completion.
- **Use `trust.install_ca` or `status` as the Fix SSL action:** The setting
  enables lifecycle trust, while the published package's `status` only reports
  trust. Neither is a verified standalone repair action.
- **Run `deploy` from Fix SSL:** This performs deployment work beyond
  certificate recovery and is not an appropriate repair shortcut.
- **Call upstream Python internals directly:** Private APIs are not a stable
  integration contract. Wait for the public package action tracked by #476.

## Consequences

Users can install the Python toolchain from the extension on Windows without
Git Bash, while users with Python or pipx already installed skip completed
steps. Package installation and updates use pipx directly and no longer
depend on mutating an `aap-demo` checkout or invoking a legacy wrapper's
`update` command. Existing CLI data and source directories remain in place.

Subscription attachment works without writing Red Hat credentials into
extension preferences. Users can choose a manifest ZIP path or use saved
account credentials, and the dashboard reports the controller's verified
license state. CLI-specific auto-attachment remains gated on the installed
package's advertised public option.

The extension must adapt its environment mappings, executable lookup, status
parser, dashboard messages, and documentation to the Python CLI. Fix SSL
compatibility remains an upstream release dependency; it must not be marked
complete until the packaged public recovery action and its success signal are
verified.

## References

- [Python for Windows](https://docs.python.org/3/using/windows.html)
- [pipx installation guide](https://pipx.pypa.io/latest/how-to/install-pipx.html)
- [aap-demo on PyPI](https://pypi.org/project/aap-demo/)
- [Red Hat AAP subscription management](https://docs.redhat.com/en/documentation/red_hat_ansible_automation_platform/2.5/html/configuring_automation_execution/assembly-controller-subscription-management)
- [Ansible Controller license module](https://docs.ansible.com/projects/ansible/13/collections/awx/awx/license_module.html)
- [ADR-015: upstream ingress CA trust](https://github.com/RedHatOfficial/aap-demo/blob/main/docs/adr/015-ingress-ca-user-store-trust.md)
- [Upstream issue #476](https://github.com/RedHatOfficial/aap-demo/issues/476)
