# Windows parity implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver native Windows parity for the Linux/macOS work merged October 12–15, 2026, with cross-platform regression checks.

**Architecture:** Preserve the shared dashboard and extend the existing host, executable, command and terminal adapters. Keep native Windows execution aligned with the upstream PowerShell CLI. Treat Linux Flatpak behavior as regression coverage, not a Windows backend.

**Tech Stack:** TypeScript, Node.js >=24, Vitest, Vite, Podman Desktop API 1.12, Windows PowerShell, cmd launchers, Python unittest, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-10-15-windows-parity-design.md` (proposed; review before execution).

**ADR:** [ADR-009: Native Windows parity with backward compatibility](../../adr/009-windows-parity-and-backward-compatibility.md) (proposed).

## Global constraints

- Support native Windows execution through the upstream PowerShell installation and its installed launcher.
- Do not introduce WSL, Flatpak, or a Git Bash runtime dependency for native CLI actions.
- Keep Node.js >=24, Podman Desktop >=1.12, CRC CPU minimum 8, and memory minimum 16384 MiB.
- Secrets never appear in command arguments, settings, or logs.
- Native Podman Desktop smoke evidence is required before declaring full parity.
- This document authorizes no implementation, installation, certificate changes or live cluster mutations.
- Follow existing public interfaces unless a task explicitly introduces a new one; keep each task independently reviewable and commit after its checks pass.
- Existing supported functionality is a release constraint.
- Any newly failing existing check blocks that task.
- Windows PATH normalization, terminal dispatch and ACL enforcement run only in the Windows branch.

## Compatibility contract and per-task regression gate

Before Tasks 2–7 modify shared behavior, add characterization tests for these
existing contracts. Tests must pass against the repaired baseline before they
serve as protection for an implementation change:

- `tests/command-runner.test.ts`: Linux/macOS direct executable spawning, exact
  argument arrays, stdin, streaming and exit errors; existing Windows cmd/bat
  launchers and explicit executable paths. Normalize PATH only for Windows child
  environments, never mutate `process.env` globally or sanitize POSIX PATH casing.
- `tests/executable-path.test.ts`, `tests/cli-readiness.test.ts` and
  `tests/prerequisites.test.ts`: retain user PATH before fallbacks, existing fallback
  order on Linux/macOS (including Homebrew, sbin, CRC cache and user bins), quoted
  configured paths and missing custom-path errors. Keep executable symlink support;
  credential symlink restrictions must not leak into executable discovery.
- `tests/aap-demo-service.test.ts`, `tests/host-command.test.ts`,
  `tests/host-file.test.ts` and `tests/ao-key.test.ts`: preserve Flatpak host dispatch,
  non-secret environment forwarding, stdin-only Flatpak secret handoff, missing
  bridge failure, POSIX file modes and saved credential reuse. For Linux/macOS,
  `repair` and `trust-ca` retain their existing trust-variable exceptions; ordinary
  actions and add-ons retain `AAP_DEMO_TRUST_CA=false`. Assert both an unset caller
  variable and an explicitly supplied value for the exception actions.
- `tests/install-script.test.ts`, `tests/cli-checkout.test.ts`,
  `tests/extension-source-service.test.ts` and `tests/extension-updater.test.ts`:
  retain Bash installation on Linux/macOS, existing Windows Bash helper APIs,
  native Windows installation, nested checkout reuse, refusal of unrelated folders,
  official origin/upstream validation and fast-forward-only updates. Never reset
  a checkout, relocate CLI data or silently switch a configured launcher.
- `tests/trust-ca-terminal.test.ts`, `tests/command-error.test.ts`,
  `tests/ssl-ui.test.ts` and dashboard suites: preserve macOS terminal launch,
  Linux recovery commands, resource/storage warnings, shared UI interactions,
  clipboard message correlation and default-browser behavior. Correct misleading
  guidance only with fixtures proving the relevant platform and output evidence.
- `tests/test_podman_extension.py`: preserve Linux/macOS npm and launch behavior,
  existing subcommands/flags, dry-run behavior, error codes and build output paths.
  New Windows options must be additive. Preserve OCI packaging and publishing.

Every implementation task ends with this gate in addition to its targeted tests:

- [ ] Run `npm run verify:local` and
  `python -m unittest discover -s tests -p test_podman_extension.py` on the task
  commit on Linux, macOS and Windows. Establish all three runners in Task 1;
  Task 7 completes workflow-specific coverage. Record failures and skipped tests
  by platform against the same baseline CLI version.
- [ ] Run any new test intended to characterize existing behavior against the
  baseline as well. A baseline test failure is not proof of a new regression;
  reproduce and classify it before proceeding. Do not weaken existing assertions,
  remove tests, update snapshots wholesale or expand platform skips to get green.
- [ ] Review the diff for settings/defaults, public command IDs, dashboard protocol,
  package manifests/lockfiles, file locations, CLI arguments and platform branches.
  Require compatibility review for every shared production-code change. Any changed
  behavior beyond the stated Windows fix must be removed or separately reviewed.
- [ ] If a new regression appears, fix or revert the task commit before continuing.
  Reverts cover extension source only; never roll back by deleting user data,
  resetting upstream checkouts or undoing certificate changes automatically.

Do not merge with missing platform results or unresolved new regressions. Full
parity also requires the native acceptance checks in Task 8; CI alone is insufficient.

## Coverage and order

Task 1 establishes a usable checkout and records the upstream Windows contract.
Tasks 2–3 cover execution, install/readiness and host tool discovery (#20/#26).
Task 4 covers CA trust and recovery (#22). Task 5 covers secrets and provider
behavior inherited from host support. Task 6 proves shared status, route, clipboard,
UXD and portal behavior (#19/#21/#24/#35). Task 7 completes developer workflow and
cross-platform CI. Task 8 is the native acceptance gate.

Prefer these as separate reviewable commits or PRs in dependency order. Tasks 4,
5 and 6 depend on Task 3; Task 7 validates the combined results. Do not release an
intermediate commit as full Windows parity.

## Task 1: Restore portable dependency setup and verify the upstream contract

**Files:** Remove tracked `node_modules` entry; modify `.gitignore` if its existing
ignore is insufficient; create `docs/windows-cli-contract.md` and
`docs/windows-parity-validation.md`; extend `.github/workflows/test.yml` with the
three-platform matrix and Python setup described in Task 7 before application changes.

**Interfaces:** Produces an evidence-backed CLI contract for Tasks 2–5: launcher
filename/location/type, installer arguments, supported actions, environment names,
UTF-8 output, trust interaction, saved-key path and Windows ACL behavior.

- [ ] Inspect `git ls-files -s node_modules`, `git check-ignore --no-index node_modules`,
  and `Get-Item node_modules -Force`. Record that the current tracked link targets
  a specific macOS home directory; do not recursively remove an existing dependency
  directory or follow its target.
- [ ] Remove only the tracked link/file via `git rm -- node_modules`; ensure
  `.gitignore` contains `/node_modules`. Run `npm ci`, then `npm test`,
  `npm run typecheck`, and `npm run build`. Record individual failures and reproduce
  relevant failures before changing application code. A fresh checkout must install
  a real dependency directory with no external link target.
- [ ] Establish the same dependency-link-only repaired baseline on Linux and macOS
  with the existing lockfile, Node 24 and Python 3.12, and add the three-platform CI
  matrix now. Record full test/typecheck/build and Python results in the validation
  document, including test counts, skips and baseline failures. Do not mix dependency
  upgrades with this repair. Missing runners or unexplained baseline failures block
  shared production-code changes; inspection and test design may continue.
- [ ] Read a separate upstream aap-demo checkout at a recorded commit. Inspect
  `powershell/install.ps1` and the launcher and action implementations it installs.
  Do not execute its installer during this inspection. Use:

  ```powershell
  git -C <upstream-checkout> rev-parse HEAD
  rg -n 'trust-ca|AAP_DEMO_TRUST_CA|OPENAI_API_KEY|AO_LLM|GALAXY_TOKEN_FILE|CRC_CPUS|CRC_MEMORY|PULL_SECRET_PATH|aap-demo.cmd|aap-demo.ps1' <upstream-checkout>/powershell
  ```

  `<upstream-checkout>` is the executor-selected separate CLI source checkout,
  never the extension repository. In the contract document record source file and
  line references, actual launcher path, supported action spellings and exit codes.
  Also record `--version`, repair interaction, AO/PAH key persistence and whether
  the same CLI launches successfully without Git Bash installed.
- [ ] Compare every `AapDemoAction` and `runAddon` argument in
  `src/aap-demo-service.ts` against that implementation. If upstream lacks an action,
  environment mapping or secure persistence, write a concrete companion-repository
  change proposal in the contract document and stop the affected task at this
  checkpoint. Do not silently emulate an unsupported action or claim parity.
- [ ] Commit the portable checkout fix and contract document separately from
  application changes: `chore: restore portable dependency installation`.

## Task 2: Prove Windows launcher argument and environment handling

**Files:** Modify `src/command-runner.ts`; extend `tests/command-runner.test.ts`
and `tests/mock-cli.test.ts`; keep `scripts/mock-aap-demo.cmd` and
`scripts/mock-aap-demo.mjs` unless the tests demonstrate a launcher defect.

**Interfaces:** Retain `CommandRunner.run(command, args, options): Promise<CommandResult>`.
Preserve streaming, stdin, child exit codes and captured output.

- [ ] Add a Windows-only native integration test that creates a temporary directory
  named `AAP Demo space ü`, writes a `.cmd` wrapper invoking `process.execPath` and
  a JS fixture printing `JSON.stringify(process.argv.slice(2))`, and compares parsed
  stdout with the original arguments. Cases: plain action, spaces, Unicode,
  empty string, `&`, `|`, `<`, `>`, `(`, `)`, `^`, an embedded quote and trailing
  backslashes. The wrapper forwards `%*`; both script and wrapper paths have spaces.
  Also test uppercase `.CMD`, a `.bat` launcher, stdin and nonzero exit code.

  ```ts
  const args = ['status', 'two words', 'ü', '', 'a&b', 'a|b', '(x)', 'a^b'];
  const result = await new CommandRunner().run(shimPath, args);
  expect(JSON.parse(result.stdout)).toEqual(args);
  ```

  In this test `shimPath` is the temporary wrapper just described. Keep explicit
  rejection tests for `%`, `!` and control characters with the current policy;
  unsupported input must fail clearly before process launch.
- [ ] Add a regression test rejecting `{ shell: true }` for `.cmd` and `.exe`
  commands alike. Add child-environment tests for a Windows `Path` inherited from
  the parent plus an explicitly augmented `PATH`: the child must receive the intended
  directories exactly once and find Node/npm from them.
- [ ] Run `npm test -- tests/command-runner.test.ts tests/mock-cli.test.ts` on
  Windows. Preserve the failing output as the pre-fix evidence.
- [ ] Put shell-option rejection before extension dispatch. Fix only demonstrated
  cmd quoting defects using the native round-trip tests as the contract; keep
  direct executable spawning and explicit cmd arguments (`/d /s /c`). Normalize
  Windows environment PATH casing only in a Windows-specific branch at this
  boundary without losing caller overrides or other environment entries.
  Do not add `shell: true` for dynamic commands or put secrets into script text.
- [ ] Run the targeted tests and the upstream installed launcher's read-only
  version/status probes when available. A `.ps1` contract needs an explicit
  PowerShell `-File` invocation, not direct spawn; implement it in the existing CLI
  resolution boundary only if Task 1 proves no installed cmd/exe launcher exists.
- [ ] Commit: `fix: preserve Windows launcher arguments and environment`.

## Task 3: Unify Windows discovery, readiness and installation

**Files:** Modify `src/executable-path.ts`, `src/cli-readiness.ts`,
`src/prerequisites.ts`, `src/install-script.ts`, `src/extension.ts` and
`src/cli-version.ts` as needed. Extend matching test files plus
`tests/extension-activation.test.ts` and `tests/cli-checkout.test.ts`.

**Interfaces:** Preserve `ResolveExecutablePathOptions`, `canInvokeCli(...)`,
`resolveConfiguredExecutable(...)` and `checkPrerequisites(...)`. Extend
`crcCacheExecutableDirectories(homeDirectory?, platform?)` with an optional final
platform argument so existing consumers remain valid.

- [ ] Add real temporary filesystem tests on Windows for a PATHEXT `.CMD` launcher,
  quoted absolute path, `~` expansion, a home containing spaces/Unicode and cached
  `.crc/cache/<bundle>/oc.exe`. Add Windows-only assertions that the augmented PATH
  excludes Unix fallback directories. Use `path.win32` or the selected platform's
  path operations for pure platform-injected tests; do not split a simulated
  semicolon PATH with the host Linux delimiter.
- [ ] Add the readiness regression below and a prerequisites equivalent. Construct
  `directory` and `launcher` as native temporary paths with a nonempty `.cmd` file:

  ```ts
  expect(await canInvokeCli(launcher, directory, {}, 'win32')).toBe(true);
  expect(await canInvokeCli(path.join(directory, 'missing.cmd'), directory, {}, 'win32'))
    .toBe(false);
  ```

  Add install/update activation tests asserting `powershell/install.ps1 -Quiet`
  is selected on Windows; Bash is not probed; unrelated directories are refused;
  existing and nested source checkouts are reused; absent installer after sync
  gives an actionable error; custom missing paths are not silently replaced.
- [ ] Run `npm test -- tests/executable-path.test.ts tests/cli-readiness.test.ts tests/prerequisites.test.ts tests/install-script.test.ts tests/cli-checkout.test.ts tests/extension-activation.test.ts`.
- [ ] Forward the chosen platform into executable resolution consistently. Separate
  Windows fallback directories from Unix ones, include `oc.exe` in Windows cache
  discovery, and add the actual upstream launcher directory verified by Task 1.
  Ensure install completion re-resolves the CLI before version/status checks.
  Keep automatic repair restricted to the existing Flatpak rule; Windows status
  must not repeatedly launch an installer. Remove Windows user hints claiming Bash
  is necessary specifically for the native installer, while retaining Git for
  cloning/updating and keeping existing Bash helpers and their applicable hints.
  Add fallback locations after user-specified PATH entries; preserve Linux/macOS
  fallback contents and order exactly. Do not replace or reinterpret a configured
  launcher simply because a newer native launcher is discoverable.
- [ ] Run the targeted suite plus `tests/cli-version.test.ts` and
  `tests/aap-demo-service.test.ts`. Confirm all consumers choose the same configured
  executable and forward CPU, memory and pull-secret paths without shell expansion.
- [ ] Commit: `fix: align Windows CLI readiness and installation`.

## Task 4: Add native Windows certificate trust recovery

**Files:** Modify `src/trust-ca-terminal.ts`, `src/command-error.ts`,
`src/extension.ts`, `src/aap-demo-service.ts` if required by the verified repair
contract, `tests/trust-ca-terminal.test.ts`, `tests/command-error.test.ts`,
`tests/aap-demo-service.test.ts`, `tests/extension-activation.test.ts`, and
`docs/adr/005-noninteractive-ca-trust.md`.

**Interfaces:** Retain `createTrustCaTerminalLaunchSpec(cliPath, pathValue, platform?)`
and `launchTrustCaInTerminal(...)`. Add optional `platform: NodeJS.Platform` to
`formatCommandError(error, platform = process.platform)` so recovery tests do not
depend on the runner host. Preserve all existing callers.

- [ ] Add launch-spec tests for Windows with a CLI path containing spaces and an
  apostrophe. Assert a visible PowerShell terminal invokes the configured launcher
  with `trust-ca`, receives augmented PATH/UTF-8 settings and stays open to show
  failure. Use a direct PowerShell process with `-NoExit` and an encoded command
  to avoid requiring `wt.exe`; the script uses `&` with quoted literal arguments.
  Preserve macOS AppleScript tests and Linux behavior.
- [ ] Add action tests asserting Windows Fix SSL sends `trust-ca-terminal-opened`
  only after launch, launch rejection sends `command-error`, and terminal opening
  never sends a successful trust result. Normal actions continue to suppress trust
  prompts; only Windows repair follows the Windows contract from Task 1. Preserve
  Linux/macOS repair and trust-ca environment exceptions exactly. Cancellation and
  missing launchers produce recovery text rather than hanging the extension.
- [ ] Add platform-parameterized trust/storage fixtures, including a Windows CA
  path `C:\Users\Demo User\CA ü\crc-ingress-ca.crt`, CRLF/ANSI output, a quoted
  path and failed import without browser-success output. Windows output must contain
  neither `sudo`, `/etc/pki`, Flatpak nor Keychain advice. Preserve PVC warnings.
- [ ] Run `npm test -- tests/trust-ca-terminal.test.ts tests/command-error.test.ts tests/aap-demo-service.test.ts tests/extension-activation.test.ts`.
- [ ] Extend the terminal adapter and explicit Fix SSL action branch for Windows.
  Quote PowerShell literals by doubling apostrophes; pass secret-free terminal
  script through UTF-16LE `-EncodedCommand`. Preserve PATH and report the terminal
  result accurately. Do not unconditionally elevate or silently modify machine
  trust. For error recovery, point to the verified configured launcher `trust-ca`
  command in PowerShell and retain the exact saved path as diagnostic context.
  Restrict Linux system-store commands to Linux. Emit browser-success text only
  when the output contains explicit success evidence. Update ADR-005 to match the
  actual per-action policy; its blanket statement currently differs from service
  exceptions for repair and trust-ca.
- [ ] Rerun targeted tests and `tests/ssl-ui.test.ts`; commit:
  `feat: provide native Windows Fix SSL recovery`.

## Task 5: Secure native token storage and verify AO/PAH parity

**Files:** Modify `src/host-file.ts`, create `src/windows-file-access.ts` and
`tests/windows-file-access.test.ts`, extend `tests/host-file.test.ts`,
`tests/ao-key.test.ts`, `tests/aap-demo-service.test.ts` and activation fixtures;
update `docs/adr/004-flatpak-host-bridge-and-secret-handling.md`.

**Interfaces:** New `restrictWindowsFileAccess(filePath: string): Promise<void>`
uses an internally invoked native PowerShell ACL operation; it accepts a path,
never secret contents. `saveHostFile(...)` keeps its async signature.

- [ ] On Windows, write a temporary token and inspect its DACL from PowerShell
  using `Get-Acl` and the current user's SID. Assert inheritance is disabled and
  no unrelated principal receives read access. Test overwrite, spaces/Unicode,
  failure to apply ACL, symlink/junction rejection and empty-token reuse checks.
  Mock ACL failure for a deterministic cross-platform test; native link tests may
  skip only when the OS denies link creation and must report that reason.
- [ ] Add service tests proving `OPENAI_API_KEY` is present only in the child
  environment on Windows, absent from arguments and output messages, with configured
  `AO_LLM_PROVIDER`, model, base URL and key-file path. Test external/local providers,
  saved-key reuse, input cancellation and PAH token reuse via activation fixtures.
  Use synthetic keys. Never depend on a real account or token.
- [ ] Run `npm test -- tests/host-file.test.ts tests/windows-file-access.test.ts tests/ao-key.test.ts tests/aap-demo-service.test.ts tests/extension-activation.test.ts`.
- [ ] Create a temporary file in the destination directory, restrict access before
  writing secret bytes, then replace the destination, exclusively in the native
  Windows branch. Leave the POSIX writer and Flatpak command unchanged. In the ACL adapter use
  `[System.Security.Principal.WindowsIdentity]::GetCurrent().User` and a protected
  `FileSecurity` granting that SID FullControl; pass the path as data, not an
  interpolated shell fragment. Reject unsafe destination links/reparse points;
  explicitly test supported Windows redirected profile paths before deciding to
  reject parent junctions. A blanket ancestor-junction rejection must not silently
  disable previously working profile locations. An unresolved security/compatibility
  conflict blocks this task for design review; do not fall back to an insecure write.
  On ACL failure fail closed, delete only the temporary file and retain the old
  token. Do not rewrite directory ACLs, migrate existing files or change existing
  token contents or paths. Reuse readable saved credentials; apply the new write
  policy only when a Windows write is requested. Test atomic replacement on Windows.
- [ ] Confirm upstream AO persistence provides equivalent Windows ACL protection.
  If Task 1 found it missing, land the companion CLI change before accepting this
  requirement; changing this extension's PAH writer cannot secure a file written
  independently by the CLI. Document which component owns each credential file.
- [ ] Rerun targeted tests; commit: `fix: protect Windows credential files`.

## Task 6: Prove the shared dashboard behavior on Windows

**Files:** Extend `tests/extension-activation.test.ts`,
`tests/fixtures/podman-desktop-api.ts`, `tests/status-persistence.test.ts`,
`tests/route-copy.test.ts`, `tests/clipboard.test.ts`, `tests/external-open.test.ts`,
`tests/addon-ui.test.ts` and `tests/mock-cli.test.ts`. Modify `src/extension.ts`,
`src/webview/dashboard.ts`, `src/webview/index.html` or `src/external-open.ts` only
where behavioral tests establish a gap.

**Interfaces:** Preserve the existing dashboard protocol and validated clipboard
response correlation. Retain `openExternalUrl(...)` and `getExternalOpenCommand(...)`.

- [ ] Extend the existing API fixture with panel visibility/disposal and controlled
  clipboard/browser failures. Use fake timers with the mock CLI to assert polling
  continues after panel disposal, reveal requests immediate status, a second panel
  does not add a second poller and extension disposal clears its timer.
- [ ] Add behavioral checks for route Copy and credential Copy: exact text,
  successful host acknowledgement, rejection, malformed response and unrelated
  correlation IDs. Copy must not open the browser; feedback must show `Copied`
  only for a successful matching reply, otherwise `Copy failed`.
- [ ] Exercise the real backend URL helper with a recording executor. On Windows
  assert `rundll32.exe` receives the exact validated HTTPS URL including query and
  fragment as one argument; invalid protocols never invoke the executor. Keep
  the existing Windows opener unless native browser testing demonstrates a defect.
- [ ] Extend mock CLI lifecycle coverage to deploy, idle/wake, diagnose, repair,
  trust-ca, add-on enable/disable and UTF-8/CRLF status parsing. Assert enabled
  add-ons are green, disabled grey, sorting is alphabetical, AO provider settings
  are singular, portal controls are distinct, busy controls are disabled and
  credential visibility/spacing remain correct. Preserve the UXD control grouping.
- [ ] Run `npm test -- tests/extension-activation.test.ts tests/status-persistence.test.ts tests/route-copy.test.ts tests/clipboard.test.ts tests/external-open.test.ts tests/addon-ui.test.ts tests/mock-cli.test.ts tests/status-parser.test.ts`.
  Fix only reproduced defects, rerun, and commit:
  `test: cover Windows dashboard feature parity`.

## Task 7: Complete Windows development workflow and operating-system CI

**Files:** Modify `scripts/podman_extension.py`, `tests/test_podman_extension.py`,
`.github/workflows/test.yml`, `TESTING.md`, `README.md`; extend
`tests/extension-source-service.test.ts` and `tests/runtime-installer.test.ts`.
Change `scripts/watch.mjs` only for a demonstrated startup/shutdown failure.

**Interfaces:** Keep Python CLI subcommands and existing npm scripts. Allow an
explicit Podman Desktop executable path for `--open`; absent discovery should print
the manual UI instructions and preserve successful build status.

- [ ] Add Python mocked-subprocess tests for Windows npm resolution and `--open`:
  use `shutil.which('npm.cmd')` and a deliberate command processor invocation for
  fixed npm subcommands, or invoke the discovered Node executable with npm's actual
  JS entry point. Never pass user-controlled strings to a general shell. Test
  discovery failure prints actionable manual steps without failing a completed
  build; an explicitly invalid executable path reports that input error.
- [ ] Add extension-source tests for `npm.cmd` version/ci/build, Node <24,
  missing npm, spaces in checkout paths, official-origin checks and configured
  upstream validation. Confirm existing WinGet terminal behavior handles missing
  `wt.exe` with clear manual guidance or a direct visible PowerShell fallback.
- [ ] Run `python -m unittest discover -s tests -p test_podman_extension.py` and
  `npm test -- tests/extension-source-service.test.ts tests/runtime-installer.test.ts`.
  Implement the verified Python changes and test the watcher manually in a path
  with spaces; Ctrl-C must stop both compiler children without leaving a process.
- [ ] Verify and complete the matrix introduced in Task 1; retain the Ubuntu job's
  existing checks and workflow triggers. The runner configuration is:

  ```yaml
  strategy:
    fail-fast: false
    matrix:
      os: [ubuntu-latest, macos-latest, windows-latest]
  runs-on: ${{ matrix.os }}
  ```

  Keep checkout/setup-node, Node 24, npm ci, test, typecheck and build. Add
  `actions/setup-python@v5` with Python `3.12` and the Python unittest command above.
  Run pure Flatpak construction tests everywhere using injected platform/path
  dependencies; mark only actual POSIX subprocess tests platform-specific. Do not
  hide Windows path failures by skipping entire suites. Ensure symlink privileges
  are accounted for explicitly in native credential tests.
- [ ] Document Windows PowerShell examples, native CLI installation, launcher and
  CRC settings, mock `.cmd` selection, Python commands, WinGet recovery and the
  local-folder reload flow. Correct the old default checkout path and Linux-only
  installer descriptions in TESTING.md. Keep OCI installation manual and separate
  from source update; no unsupported self-registration API is introduced.
- [ ] Run `npm run verify:local` and the Python tests on Windows, then require all
  three CI matrix jobs to pass. Commit:
  `ci: verify Windows macOS and Linux development workflows`.

## Task 8: Native Windows acceptance and regression evidence

**Files:** Update `TESTING.md` with results or link an attached run record in
`docs/windows-parity-validation.md`. Record OS/build, Podman Desktop version,
Node/npm versions, CRC version, upstream CLI commit and extension commit.

- [ ] From a fresh Windows checkout in a path with spaces, run `npm ci`,
  `npm run verify:local` and Python tests. Register the built local extension using
  the documented Podman Desktop UI; point cliPath at the absolute mock `.cmd`.
- [ ] In actual Podman Desktop, exercise mock lifecycle actions and AO toggles;
  navigate away/reopen; confirm live status, action grouping, portal labels,
  credential masking, Copy/Copied/failure feedback, and route browser navigation.
  Check clipboard contents explicitly. A successful recording executor test does
  not prove clipboard or browser integration.
- [ ] With the native installed CLI, verify read-only version/status, CRC and cached
  oc discovery, custom pull-secret path and prerequisites. In a separately designated
  disposable environment, check install/update, create/start/deploy/stop, idle/wake,
  diagnose/repair and add-ons. Use explicit cleanup authorization before destroy.
  Do not submit synthetic tokens to a real account.
- [ ] Invoke Fix SSL deliberately: confirm a visible PowerShell window, correct
  native trust workflow, cancellation/failure handling, no silent elevation and
  correct post-refresh state. Record which certificate store changed and the
  browser restart outcome; do not infer success from terminal launch.
- [ ] Verify AO/PAH credential file DACLs and reuse without logging their contents.
  Verify local setup/update and Node/npm recovery, reload and watcher shutdown.
- [ ] Repeat the existing install/update, configured CLI, status/reopen, lifecycle,
  AO/PAH, clipboard/browser, local-folder/OCI and runtime-recovery smoke workflows
  on Linux native, Linux Flatpak and macOS. Use the same supported upstream CLI
  revision as the baseline before evaluating a separate companion CLI upgrade.
  Include macOS Fix SSL, Linux recovery guidance and native Windows existing
  configured launchers. Compare results with the Task 1 baseline and record any
  intentional diagnostic-text corrections with their output fixtures. Mark unavailable
  native smoke checks as not run and keep the full-parity gate open until recorded.
- [ ] Commit the validation record: `docs: record native Windows parity validation`.

## Plan review and handoff

The design requirements map to Tasks 1–8: native contract (1), execution (2),
discovery/install (3), trust (4), credentials/providers (5), shared UI (6), local
development/CI (7), end-to-end evidence (8). No upstream behavior is assumed to be
implemented merely because the extension already exposes an action.
The added compatibility requirements apply to every task through the per-task
regression gate. No claim of zero regressions can be made from this plan alone;
that claim requires the recorded baseline comparisons, passing platform checks,
compatibility review and native smoke results at execution time.

Review the proposed design and this plan before application changes. At execution,
choose task-by-task subagent-driven development or inline executing-plans; use an
isolated branch/worktree and preserve this `main` checkout as the pulled baseline.
