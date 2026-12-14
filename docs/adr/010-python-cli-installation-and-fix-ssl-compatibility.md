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
- Update through `aap-demo update`.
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

When the user selects **Install aap-demo**, inspect setup stages and install
only missing prerequisites. Run each Windows stage in a visible PowerShell
terminal, do not elevate privileges, and require a fresh-shell check after
installing the Python Install Manager or changing PATH:

1. Install the Python Install Manager with
   `winget install 9NQ7512CXL7T -e` when `py` is missing.
2. Install and verify Python 3.13 with `py install 3.13` and
   `py -3.13 --version` when that interpreter is missing.
3. Bootstrap pipx with `py -3.13 -m pip install --user pipx`, then run
   `py -3.13 -m pipx ensurepath` when pipx is missing.
4. Install and verify the package with `pipx install aap-demo` and
   `aap-demo version` when it is missing.

Report each stage's progress or failure and allow retry. The extension must
not remove a conflicting executable or modify an existing checkout
automatically. Python installation eligibility is independent of CRC
eligibility: CRC's Windows edition and local `C:` drive requirements remain
separate prerequisite guidance.

### Keep cluster and user data workflows separate

The extension installs the Python CLI toolchain only. It does not install CRC
or `kubectl`, create a cluster, or download the Red Hat pull secret. Preserve
the existing settings and credential workflows, add
`$HOME/.config/aap-demo/pull-secret.txt` as the preferred default pull-secret
location, and retain existing paths and configured overrides.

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
  makes setup progress difficult to inspect. Use visible, staged PowerShell
  commands with retry checkpoints.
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
stages. Package installation and updates no longer depend on mutating an
`aap-demo` checkout. Existing CLI data and source directories remain in place.

The extension must adapt its environment mappings, executable lookup, status
parser, dashboard messages, and documentation to the Python CLI. Fix SSL
compatibility remains an upstream release dependency; it must not be marked
complete until the packaged public recovery action and its success signal are
verified.

## References

- [Python for Windows](https://docs.python.org/3/using/windows.html)
- [pipx installation guide](https://pipx.pypa.io/latest/how-to/install-pipx.html)
- [aap-demo on PyPI](https://pypi.org/project/aap-demo/)
- [ADR-015: upstream ingress CA trust](https://github.com/RedHatOfficial/aap-demo/blob/main/docs/adr/015-ingress-ca-user-store-trust.md)
- [Upstream issue #476](https://github.com/RedHatOfficial/aap-demo/issues/476)
