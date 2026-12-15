# Python CLI Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Windows setup update:** The accepted design was revised after local testing. Install the Python 3.13 runtime directly with `winget install --id Python.Python.3.13 --exact --source winget --interactive`; do not install Python Install Manager. Run all missing Windows setup commands in one visible PowerShell session and refresh the dashboard after a completion marker and readiness recheck.

**Goal:** Move the Podman Desktop extension's aap-demo install and update flow to the pipx-distributed Python CLI, including active Windows Python 3.13 installation when needed.

**Architecture:** Keep normal CLI invocation behind `AapDemoService` and the configured `aap-demo.cliPath`. Add a small setup planner that checks Windows Python 3.13, pipx, and aap-demo; runs every missing install command in a visible PowerShell terminal; and rechecks readiness after the terminal writes a completion marker. Install with pipx and update with `pipx upgrade aap-demo` only after confirming the default CLI is pipx-managed; never call `aap-demo update`, which can route a legacy checkout wrapper to `git pull`. Preserve old source checkouts and CLI data. Treat upstream issue #476 as the Fix SSL release gate: only use a documented CA recovery action present in the pipx-installed Python package, and verify trust before reporting success.

**Tech Stack:** TypeScript, Node.js 24+, Podman Desktop API, PowerShell, WinGet, Python 3.13, pipx, Vitest.

**Spec:** [2026-12-14-python-cli-integration-design.md](../specs/2026-12-14-python-cli-integration-design.md)

## Global Constraints

- The upstream CLI package requires Python `>=3.9`.
- On Windows, install Python 3.13 directly with `winget install --id Python.Python.3.13 --exact --source winget --interactive` when missing.
- Current pipx requires Python `>=3.11`.
- Install the released CLI with `pipx install aap-demo`; update it with `pipx upgrade aap-demo` after verifying the pipx package.
- Show Windows installation commands in a visible PowerShell terminal; do not install silently or elevate privileges.
- Keep `aap-demo.cliPath` supported. Deprecate `aap-demo.installLocation` without deleting its contents or moving CLI data.
- Keep Node.js `>=24`, Podman Desktop `>=1.12`, Linux/macOS execution, Flatpak host dispatch, and the current dashboard protocol working.
- Python setup is independent from CRC eligibility. CRC on Windows requires fully updated Windows 11 other than Home and installation on the local `C:` drive.
- `trust.install_ca` is a configuration switch, not a repair command. In the published PyPI build, `status` reports TLS trust without retrying installation; `deploy` includes trust but also performs a full deployment. The upstream `main` branch has `trust-ca`, but the published build does not. Follow [issue #476](https://github.com/RedHatOfficial/aap-demo/issues/476) as a Fix SSL release gate; do not use private Python APIs or `deploy` as a workaround.

---

## File Map

- Create `src/python-cli-setup.ts` for Python/pipx/CLI prerequisite state, ordered setup steps, and platform-specific pipx guidance.
- Create `src/python-cli-installer.ts` for visible Windows PowerShell stage launching and completion/retry reporting; keep the generic Node.js runtime installer focused on Node.js.
- Modify `src/executable-path.ts` to find Python and the pipx user application directory on Windows while preserving current user PATH precedence.
- Modify `src/prerequisites.ts` and `src/cli-readiness.ts` to remove source-installer-file gating; combine synchronous CLI prerequisites with the async Python/pipx setup probe in `src/extension.ts`.
- Modify `src/aap-demo-service.ts`, `src/status-parser.ts`, and `src/extension.ts` to match the Python CLI's pull-secret/key environment names, parse its status output, route package install and update through pipx, and preserve configured CLI invocation and the Flatpak host bridge. The Update button must not call `aap-demo update`.
- Resolve the Fix SSL integration against upstream issue #476 before replacing its `trust-ca` invocation: verify the pipx package includes a documented public recovery command and test its result. Keep Fix SSL migration gated until the release includes a supported action; do not substitute `trust.install_ca`, `status`, `deploy`, or private APIs.
- Modify `src/dashboard-protocol.ts`, `src/webview/dashboard.ts`, `src/webview/cli-ui.ts`, and `src/webview/index.html` for setup progress, completion, retry, and accurate pipx-based labels.
- Modify `package.json` to retain but deprecate the source-checkout setting; modify `README.md` and create `docs/windows-python-setup.md` for user instructions and CRC boundaries.
- Extend focused suites under `tests/`, especially `python-cli-setup.test.ts`, `python-cli-installer.test.ts`, `executable-path.test.ts`, `prerequisites.test.ts`, `cli-readiness.test.ts`, `aap-demo-service.test.ts`, `status-parser.test.ts`, `dashboard-protocol.test.ts`, and `cli-ui.test.ts`.

## Task 1: Define the Python CLI setup stages

**Files:**
- Create: `src/python-cli-setup.ts`
- Test: `tests/python-cli-setup.test.ts`

**Interfaces:**
- `PythonCliToolState` has booleans `pythonManager`, `python313`, `pipx`, and `aapDemo`.
- `PythonCliInstallStage` is `'python-manager' | 'python313' | 'pipx' | 'aap-demo'`.
- `PythonCliInstallStep` contains `stage`, an ordered `commands` array of `{ command, args }`, and `requiresFreshPowerShell`.
- `CommandProbe` is `(command: string, args: readonly string[]) => Promise<boolean>`.
- `inspectWindowsPythonCliTools(commandProbe: CommandProbe): Promise<PythonCliToolState>` probes the install manager, Python 3.13, pipx, and configured CLI without changing the machine.
- `nextWindowsPythonCliStep(state: PythonCliToolState): PythonCliInstallStep | undefined` returns only the first missing stage so the host can recheck before continuing.
- `pipxInstallGuidance(platform: NodeJS.Platform): string[]` returns manual pipx setup commands for supported POSIX platforms when pipx is absent.

- [ ] **Step 1: Add failing tests for ordered Windows stages**

```ts
it('returns the Python manager stage first when py is missing', () => {
  expect(nextWindowsPythonCliStep({
    pythonManager: false,
    python313: false,
    pipx: false,
    aapDemo: false,
  })).toEqual({
    stage: 'python-manager',
    commands: [{ command: 'winget', args: ['install', '9NQ7512CXL7T', '-e'] }],
    requiresFreshPowerShell: true,
  });
});
```

- [ ] **Step 2: Run the focused test and confirm the missing export fails**

Run: `npm test -- --run tests/python-cli-setup.test.ts`

Expected: FAIL because the new setup module does not exist yet.

- [ ] **Step 3: Add tests for the remaining ordered stages and completed setup**

Cover `py install 3.13`, `py -3.13 -m pip install --user pipx`,
`py -3.13 -m pipx ensurepath`, and `pipx install aap-demo`; verify a true state
for a prerequisite skips that step and a fully satisfied state returns
`undefined`. Verify a missing Python install manager sets
`requiresFreshPowerShell: true`, as does a PATH-changing pipx stage.
Test the read-only probe with a fake command callback: `py install --help`,
`py -3.13 --version`, `py -3.13 -m pipx --version`, and configured CLI
discovery determine the four state fields in order.

- [ ] **Step 4: Implement the pure setup planner and POSIX guidance**

Keep the planner free of filesystem and process calls. Use the exact Windows
commands above and provide pipx guidance based on the official pipx methods:
`brew install pipx` for macOS, `sudo apt install pipx` or `sudo dnf install
pipx` on Linux, and a manual fallback. End each path with `pipx ensurepath`.

- [ ] **Step 5: Run the setup planner tests**

Run: `npm test -- --run tests/python-cli-setup.test.ts`

Expected: PASS for each missing-stage and all-installed case.

- [ ] **Step 6: Commit the setup planner**

```bash
git add src/python-cli-setup.ts tests/python-cli-setup.test.ts
git commit -m "feat: plan pipx CLI setup stages"
```

## Task 2: Discover Python and pipx executables and report readiness

**Files:**
- Modify: `src/executable-path.ts`
- Modify: `src/prerequisites.ts`
- Modify: `src/cli-readiness.ts`
- Test: `tests/executable-path.test.ts`
- Test: `tests/prerequisites.test.ts`
- Test: `tests/cli-readiness.test.ts`
- Test: `tests/pull-secret.test.ts`

**Interfaces:**
- Keep `resolveExecutablePath(command, pathValue, options)` as the shared lookup API.
- Extend `ResolveExecutablePathOptions` only with an injectable Windows local-app-data path if the user-profile alias lookup needs a test seam.
- `pullSecretCandidates(configuredPath?: string, homeDirectory?: string)` keeps a configured path authoritative; otherwise it checks `<home>/.config/aap-demo/pull-secret.txt` before the existing `<home>/.aap-demo` candidates.
- Remove `PrerequisiteStatus.installScript`; keep the existing `cli`, `crc`, pull-secret, CPU, memory, and `ready` fields. The webview can offer Install whenever the configured CLI is unavailable.
- Change `shouldAutomaticallyInstallCli` to accept `pipxAvailable` instead of `installScriptAvailable`; preserve existing Flatpak auto-install only for the CLI package when host pipx is already installed. Do not bootstrap Python or pipx through a Flatpak status refresh.
- Add `$HOME/.config/aap-demo/pull-secret.txt` as the first default pull-secret candidate while retaining all existing `~/.aap-demo` candidates.

- [ ] **Step 1: Add failing Windows path-discovery tests**

Add cases proving `py.exe` is discoverable under the Python Install Manager
WindowsApps alias when that directory is not in the supplied PATH, and that
`aap-demo.exe` in `%USERPROFILE%\.local\bin` resolves ahead of fallback
locations while explicit configured paths still win.

- [ ] **Step 2: Run the focused executable-path suite and confirm failures**

Run: `npm test -- --run tests/executable-path.test.ts`

Expected: FAIL only for the new Python Install Manager alias case.

- [ ] **Step 3: Add failing prerequisite/readiness tests**

Verify a missing CLI still offers installation when there is no Git checkout or
`install.ps1`; verify an already installed CLI does not depend on
`aap-demo.installLocation`. Verify the Flatpak auto-install path requires
host-side pipx and does not bootstrap Python or pipx. Keep asynchronous Python
and pipx probes out of synchronous `checkPrerequisites`; `extension.ts` combines
the probe result with `PrerequisiteStatus`.

Add a pull-secret test proving the supplied default path
`$HOME/.config/aap-demo/pull-secret.txt` is detected before legacy candidates,
and that configured paths and old `~/.aap-demo` locations still work. Add an
optional `homeDirectory` parameter to `pullSecretCandidates` so this is tested
without reading the real user's files.

- [ ] **Step 4: Implement fallback lookup and replace source-installer readiness**

Keep existing fallback ordering and configured executable precedence. Add only
the Windows alias and pipx app paths required by the setup flow. Remove the
upstream installer-file existence check from `checkPrerequisites`. Add the
new Python CLI pull-secret candidate before existing legacy candidates.
`checkPrerequisites` remains synchronous and does not run Python or pipx probes.

- [ ] **Step 5: Run the focused discovery and readiness suites**

Run: `npm test -- --run tests/executable-path.test.ts tests/prerequisites.test.ts tests/cli-readiness.test.ts tests/pull-secret.test.ts`

Expected: PASS with current Linux/macOS fallback order and the new Windows
paths covered.

- [ ] **Step 6: Commit readiness and path discovery**

```bash
git add src/executable-path.ts src/prerequisites.ts src/cli-readiness.ts tests/executable-path.test.ts tests/prerequisites.test.ts tests/cli-readiness.test.ts tests/pull-secret.test.ts
git commit -m "feat: detect Python CLI prerequisites"
```

## Task 3: Replace checkout-based CLI install and update

**Files:**
- Modify: `src/aap-demo-service.ts`
- Modify: `src/extension.ts`
- Delete: `src/install-script.ts` after removing all CLI maintenance call sites
- Delete: `src/cli-checkout.ts` after removing all CLI maintenance call sites
- Modify: `package.json`
- Test: `tests/aap-demo-service.test.ts`
- Test: `tests/extension-activation.test.ts`
- Test: `tests/status-parser.test.ts`
- Delete: `tests/install-script.test.ts` after confirming its helpers have no remaining production callers
- Delete: `tests/cli-checkout.test.ts` after confirming extension source checkout tests live in their own suites
- Test: `tests/addon-ui.test.ts`

**Interfaces:**
- The dashboard's **Update aap-demo** command invokes `pipx upgrade aap-demo` through the host command resolver. Only enable it for a pipx-managed default CLI; custom paths and legacy wrappers do not use the package updater.
- Map extension `pullSecretPath` to `AAP_DEMO_PULL_SECRET`, which the Python CLI reads; do not send the obsolete Bash-only `PULL_SECRET_PATH` name.
- Map the extension's OpenAI key to Python's `AO_LLM_API_KEY`; for Flatpak, keep the key out of process arguments and carry it over stdin into the host-side command environment.
- Parse and test the Python CLI's `Tool:`, `Cluster:`, `AAP Deployments:`, `Credentials:`, `Addons:`, and `TLS:` status output before replacing the installer.
- Keep command IDs `aap-demo.installCli` and `aap-demo.updateCli` and the `aap-demo.cliPath` setting.
- Preserve Fix SSL through the documented recovery action shipped in the pipx package. Treat the action's success/failure result as authoritative; the `trust.install_ca` setting only controls lifecycle trust and cannot replace this action.
- Replace the `runCliMaintenance` source clone/pull path with package installation through `pipx install aap-demo` and package updates through `pipx upgrade aap-demo`.
- Keep `aap-demo.installLocation` in the extension manifest for compatibility, but change its description to say that packaged installs use pipx and existing source directories are not modified.

- [ ] **Step 1: Add a failing service test for `update`**

```ts
it('runs the Python CLI update action through the configured executable', async () => {
  await service.run('update');
  expect(executor.run).toHaveBeenCalledWith(
    'C:\\Users\\test\\.local\\bin\\aap-demo.exe',
    ['update'],
    expect.objectContaining({ env: expect.objectContaining({ PYTHONUTF8: '1' }) }),
  );
});
```

- [ ] **Step 2: Run the service suite and confirm `update` is rejected by the type**

Run: `npm test -- --run tests/aap-demo-service.test.ts`

Expected: FAIL at compile/runtime because `update` is not part of
`AapDemoAction` yet.

- [ ] **Step 3: Add install/update lifecycle characterization tests**

In `tests/extension-activation.test.ts`, assert install calls pipx with
`install aap-demo`, update invokes pipx with `upgrade aap-demo`, and neither
operation calls Git clone/pull or reads the old source installer's path. Add a
fixture containing an unrelated existing checkout and assert its files remain
untouched. Delete `tests/cli-checkout.test.ts` after confirming extension
source checkout coverage remains in `tests/extension-source-service.test.ts`
and `tests/extension-updater.test.ts`.

In `tests/aap-demo-service.test.ts`, assert configured pull secrets are forwarded
only as `AAP_DEMO_PULL_SECRET`; assert OpenAI keys reach the Python CLI as
`AO_LLM_API_KEY`, with the Flatpak variant supplied through stdin. In
`tests/status-parser.test.ts`, add a Python CLI status fixture with the labels
listed in the interface block and assert status, routes, credentials, add-ons,
and TLS trust parse to the existing dashboard model.
Also verify the exact pipx-installed Python CLI version supports the Fix SSL
recovery action before migrating that invocation. Keep this as an upstream
release gate tracked by #476; do not substitute `config set trust.install_ca`,
`status`, or a full `deploy`.

- [ ] **Step 4: Implement package-based maintenance and setting deprecation**

Add the `update` action and route the existing update command through
`AapDemoService`. Route package installation through host command execution so
Flatpak still uses `flatpak-spawn --host` and forwards PATH. Remove all CLI
source-checkout call sites, then delete the now-unused CLI source checkout
decision module, installer helpers, and their tests. Leave existing source
directories and user data in place. Keep
`aap-demo.installLocation` present but mark it deprecated in its description.
Change `withSettings` and the Flatpak environment allowlist to use
`AAP_DEMO_PULL_SECRET`. Change native and Flatpak add-on key handling to use
`AO_LLM_API_KEY`, preserving the existing stdin handoff for Flatpak. Keep the
extension's subscription credential file workflow outside the Python CLI
contract; do not claim the Python package reads
`REDHAT_SUBSCRIPTION_CREDENTIALS_FILE`.

- [ ] **Step 5: Run lifecycle, service, and settings suites**

Run: `npm test -- --run tests/aap-demo-service.test.ts tests/extension-activation.test.ts tests/status-parser.test.ts tests/addon-ui.test.ts`

Expected: PASS; update invokes `pipx upgrade aap-demo`, install uses pipx, and no
test expects a source checkout to be cloned or deleted for CLI installation.
Also verify Fix SSL invokes the documented recovery action included in the
pipx-installed Python package, and reports success only after trust is
verified. If the released package does not include the action, keep this
migration gate open and do not ship a broken Fix SSL invocation.

- [ ] **Step 6: Commit the CLI lifecycle migration**

```bash
git add -A -- src/aap-demo-service.ts src/extension.ts src/install-script.ts src/cli-checkout.ts package.json tests/aap-demo-service.test.ts tests/extension-activation.test.ts tests/status-parser.test.ts tests/install-script.test.ts tests/cli-checkout.test.ts tests/addon-ui.test.ts
git commit -m "feat: install aap-demo through pipx"
```

## Task 4: Run the visible staged Windows installer and wire dashboard states

**Files:**
- Create: `src/python-cli-installer.ts`
- Modify: `src/extension.ts`
- Modify: `src/dashboard-protocol.ts`
- Modify: `src/webview/dashboard.ts`
- Modify: `src/webview/cli-ui.ts`
- Modify: `src/webview/index.html`
- Test: `tests/python-cli-installer.test.ts`
- Test: `tests/dashboard-protocol.test.ts`
- Test: `tests/cli-ui.test.ts`
- Test: `tests/extension-activation.test.ts`

**Interfaces:**
- `createPythonCliTerminalLaunchSpec(step: PythonCliInstallStep): TerminalLaunchSpec` builds a visible PowerShell command for one setup step using the existing terminal-launch shape.
- `PythonCliInstaller` consumes `nextWindowsPythonCliStep`, `inspectWindowsPythonCliTools`, and a visible terminal launcher; it returns a typed stage result (`started`, `needs-refresh`, `complete`, or `failed`).
- Add dashboard messages `python-cli-install-progress`, `python-cli-install-needs-refresh`, `python-cli-install-complete`, and `python-cli-install-failed`, each carrying the current stage and a user-facing message.
- Preserve `install-cli` and `update-cli` messages and command IDs; update the button text/title to describe Python/pipx installation and `pipx upgrade aap-demo`.

- [ ] **Step 1: Add failing installer tests for each visible Windows stage**

Use a fake terminal launcher and fake command probe. Assert the missing manager
opens a visible PowerShell terminal with `winget install 9NQ7512CXL7T -e`, then
returns `needs-refresh`; after the manager is detected, assert the next terminal
runs `py install 3.13`; assert pipx bootstrap runs
`py -3.13 -m pip install --user pipx` followed by
`py -3.13 -m pipx ensurepath`; finally assert the released package is installed
with `pipx install aap-demo`. Make the probe report the prior stage as missing
and assert it is offered again. Assert a terminal launch failure is retryable
and never starts an elevated process.

- [ ] **Step 2: Run the installer suite and confirm the missing module fails**

Run: `npm test -- --run tests/python-cli-installer.test.ts`

Expected: FAIL because the staged installer has not been implemented.

- [ ] **Step 3: Add protocol and UI state tests**

Assert every new stage message passes `isDashboardMessage`, sets the status
summary, and restores the Install button after failure. Assert the button does
not depend on a Git checkout or `install.ps1`; assert Update is shown for an
available configured CLI even if the old checkout directory is absent.

- [ ] **Step 4: Implement visible terminal execution and fresh-shell checkpoints**

Reuse the existing `TerminalLaunchSpec` type and Windows Terminal approach, but
build a Python-specific PowerShell command (do not display the Node.js runtime
completion text). Run only the next missing stage at a time. Wait for the user to return and choose
**Check again** before probing and opening the next stage. Build the child
PowerShell PATH from current user and machine environment when required;
prepend the discovered pipx app directory to CLI child PATH rather than
mutating the extension process environment. If WinGet is unavailable or a
stage is declined, return exact manual instructions without disabling retry.

- [ ] **Step 5: Implement dashboard progress, refresh, completion, and failure states**

Handle the four typed messages in `dashboard.ts`. Replace stale strings such as
`Running install.sh...`, `clone or reuse`, and `Pull the latest checkout` with
pipx/Python wording. Keep unrelated extension-runtime (Node.js) states and
messages unchanged.

- [ ] **Step 6: Run installer, protocol, UI, and extension suites**

Run: `npm test -- --run tests/python-cli-installer.test.ts tests/dashboard-protocol.test.ts tests/cli-ui.test.ts tests/extension-activation.test.ts`

Expected: PASS for every stage, refresh transition, retry path, and existing
dashboard message behavior.

- [ ] **Step 7: Commit the Windows setup and dashboard flow**

```bash
git add src/python-cli-installer.ts src/extension.ts src/dashboard-protocol.ts src/webview/dashboard.ts src/webview/cli-ui.ts src/webview/index.html tests/python-cli-installer.test.ts tests/dashboard-protocol.test.ts tests/cli-ui.test.ts tests/extension-activation.test.ts
git commit -m "feat: install Python CLI prerequisites on Windows"
```

## Task 5: Document onboarding and verify the full extension contract

**Files:**
- Modify: `README.md`
- Create: `docs/windows-python-setup.md`

**Interfaces:**
- Documentation must show the extension install flow and the same shell commands used by `PythonCliInstaller`.
- Keep CRC, kubectl, and pull-secret instructions separate from Python installation.

- [ ] **Step 1: Add the Windows setup guide using the user-provided order**

Start with the Windows edition and CRC eligibility note, then follow the
supplied order: Python manager, Python 3.13, pipx, aap-demo, CRC/kubectl,
pull-secret, and cluster commands. Explain that the user opens a fresh
PowerShell session after installing the manager and again after
`pipx ensurepath`. Include these exact PowerShell commands:

```powershell
winget install 9NQ7512CXL7T -e
py install 3.13
py -3.13 --version
py -3.13 -m pip install --user pipx
py -3.13 -m pipx ensurepath
pipx install aap-demo
aap-demo version
```

Continue with downloading and extracting OpenShift Local, running its Windows
installer, selecting the MicroShift preset, and installing CRC on local `C:`.
Also mention the existing Podman Desktop OpenShift Local extension route. Then
include `winget install -e --id Kubernetes.kubectl` and the pull-secret copy
flow:

```powershell
New-Item -ItemType Directory -Force "$HOME\.config\aap-demo" | Out-Null
Copy-Item "$HOME\Downloads\pull-secret.txt" "$HOME\.config\aap-demo\pull-secret.txt"
kubectl version --client
```

Then document `kubectl version --client`, `aap-demo create`, `deploy`, and
`status`, the recommendation of about 8 processors and 24 GB of memory, and
that Python can be installed on Home while CRC cannot run there. Document that
the extension checks `$HOME/.config/aap-demo/pull-secret.txt` by default while
continuing to support its existing pull-secret paths and configured override.

- [ ] **Step 2: Link the guide from README and remove obsolete CLI checkout wording**

Update the CLI install section to explain **Install aap-demo** and
**Update aap-demo** through the Python package. Clarify that
`aap-demo.installLocation` is retained for compatibility but no longer selects
the pipx package location. Remove the sentence that says
`aap-demo.installLocation` controls the aap-demo CLI checkout; it now only
identifies a legacy source path left untouched by the installer. Keep the
separate extension-source checkout workflow intact.

- [ ] **Step 3: Run documentation and source-string review**

Run: `rg -n "install\.sh|powershell/install\.ps1|Git Bash is required|clone or reuse the aap-demo source|git pull.*aap-demo" README.md src tests package.json`

Expected: no user-facing CLI install/update copy or active CLI call site still
describes the retired source installer. Legacy references may remain only in
historical test fixtures or compatibility notes that explicitly label them as
legacy.

- [ ] **Step 4: Run the full automated verification suite**

Run: `npm run verify:local`

Expected: Vitest, TypeScript, and both production builds pass.

- [ ] **Step 5: Perform Windows installation smoke verification on a disposable profile**

On a fully updated Windows 11 non-Home test profile with no Python,
pipx, or aap-demo, run the extension's visible setup flow and confirm each
stage runs in order, the shell-refresh checkpoints work, and `aap-demo version`
and `aap-demo status` execute without Git Bash. Repeat with Python 3.13 and pipx
preinstalled and confirm completed stages are skipped. Do not create or mutate
a CRC cluster for this smoke check.

- [ ] **Step 6: Perform Linux/macOS and Flatpak regression checks**

Run `npm run verify:local` on Linux and macOS. In Flatpak, verify CLI install
and update use `flatpak-spawn --host`, retain PATH forwarding, and show pipx
guidance when the host is missing pipx. Record any unavailable native host
checks instead of treating mock tests as native evidence.

- [ ] **Step 7: Review scope and commit documentation and verification changes**

Confirm no checkout, pull-secret, AO credential, or cluster data migration was
added. Review `git diff --check` and the final diff for settings keys,
configured executable precedence, Flatpak host dispatch, and stale installer
copy. Then commit:

```bash
git add README.md docs/windows-python-setup.md
git commit -m "docs: explain Python CLI setup in Podman Desktop"
```

## Plan Self-Review

- **Spec coverage:** Python 3.13 install when absent (Tasks 1 and 4); pipx
  install and package lifecycle (Tasks 1 and 3); PATH refresh and executable
  discovery (Tasks 2 and 4); deprecated source-checkout setting and preserved
  data (Task 3); dashboard progress and errors (Task 4); CRC, kubectl,
  pull-secret lookup, Python CLI environment mappings, and deployment onboarding
  boundaries (Tasks 2, 3, and 5); upstream release-gated Fix SSL recovery behavior
  (Task 3); Linux, macOS, and Flatpak preservation
  (Tasks 2, 3, and 5).
- **Placeholder scan:** No `TBD`, `TODO`, or open implementation stub appears
  in the task steps. Commands, target files, and targeted test commands are
  named in each implementation task.
- **Interface consistency:** Task 1 defines `PythonCliToolState`,
  `PythonCliInstallStage`, `PythonCliInstallStep`, and its command probe; Task 2
  keeps synchronous host prerequisites separate from Python process probes;
  Task 4 consumes the planner and defines the dashboard messages used by the UI.
