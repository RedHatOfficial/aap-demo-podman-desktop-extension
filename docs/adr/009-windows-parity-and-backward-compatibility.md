# ADR-009: Native Windows parity with backward compatibility

- Status: Proposed
- Date: 2026-10-15
- Baseline: `98f2880`
- Design: [Windows parity design](../superpowers/specs/2026-10-15-windows-parity-design.md)
- Plan: [Windows parity implementation plan](../superpowers/plans/2026-10-15-windows-parity.md)
- Related: [ADR-001](001-cli-installation-and-resource-settings.md),
  [ADR-004](004-flatpak-host-bridge-and-secret-handling.md),
  [ADR-005](005-noninteractive-ca-trust.md),
  [ADR-006](006-route-copy.md),
  [ADR-007](007-flatpak-host-execution.md), and
  [ADR-008](008-persistent-status.md)

## Context

The Linux/macOS work merged October 12–15 improves CLI readiness and recovery,
host execution, certificate trust, status persistence, route copying and browser
navigation, dashboard layout and portal controls. Windows already shares most
dashboard code and has native installer and command-shim support, but it needs
platform-specific validation and targeted fixes to achieve the same behavior.

No dedicated Windows ADR exists. ADR-001 describes shared installation and
resources; ADR-004 already records Windows cmd/bat execution alongside Flatpak
secret handling. This decision adds a Windows compatibility boundary without
replacing those decisions or describing planned work as implemented.

The pulled baseline also tracks a developer-specific macOS `node_modules` link.
On this Windows checkout it is a text file, and the test command fails because
Vitest is unavailable. A portable dependency setup and measured baseline are
prerequisites to evaluating regressions; there is currently no passing Windows
baseline or evidence establishing full parity.

## Decision

### Extend platform adapters and retain the shared dashboard

Use the upstream native PowerShell installer and its verified installed launcher
for Windows. Inspect and record the upstream CLI revision, arguments, environment
contract, action support, trust workflow and credential persistence before making
dependent changes. Missing upstream functionality requires a separate companion
change; the extension must not silently emulate it or claim it exists.

Keep Windows path handling, PATH casing normalization, cmd/bat invocation, visible
trust terminal and credential ACL logic inside Windows branches. Do not add a WSL
or Git Bash dependency to native actions. Preserve existing supported configured
launchers and Bash helper APIs; native discovery must not override user settings.

Keep Linux native and Flatpak execution, macOS terminal launching, and the shared
dashboard protocol and behavior intact. New optional adapter parameters must keep
existing call sites valid. Keep Node.js >=24, Podman Desktop >=1.12, CPU minimum 8
and memory minimum 16384 MiB.

### Treat existing behavior as a compatibility contract

Preserve settings keys and defaults, command IDs, configured paths, tool search
precedence, CLI argument/environment mappings, source and data locations, saved
credentials, source-update safeguards, local-folder and OCI workflows, and package
output. Preserve user PATH before fallbacks and existing Linux/macOS fallback order.
Do not combine this work with dependency upgrades, data migrations or unrelated
shared-code refactoring.

Normal actions and add-ons retain their current trust suppression. Linux/macOS
repair and explicit trust-ca retain their existing environment exceptions; checking
the Windows repair contract must not change those other platforms. Fix SSL terminal
launch is distinct from successful trust completion. Recovery guidance must match
the operating system, preserve storage and report browser trust success only when
the command output establishes it.

Preserve POSIX file modes, Flatpak host access and stdin secret handoff. Add native
Windows private-file ACL enforcement only to requested Windows writes; do not
rewrite parent-directory permissions, relocate credentials or invalidate readable
saved keys. On write failure preserve the previous token and fail explicitly.
Validate redirected Windows profile paths before imposing parent-junction rules.
Any unresolved conflict between secure writes and an existing supported location
requires design review, rather than an insecure fallback or silent loss of support.

### Require evidence before shared changes and release

Repair the tracked dependency entry without following its link or deleting its
external target. Use the existing lockfile and establish test, typecheck, build
and Python results on Windows, macOS and Linux before shared production changes.
Introduce the three-platform CI matrix at this baseline stage.

Add characterization tests for current shared behavior before changing it. Each
implementation task must pass its targeted tests and the full cross-platform
regression gate. Compare results with the recorded baseline; pre-existing failures
need separate reproduction and triage. Newly failing existing checks block the
task. Do not weaken assertions, discard tests or expand platform skips to hide a
regression. Review shared-code diffs for compatibility before merging.

Require native Podman Desktop smoke evidence for Linux native, Linux Flatpak,
macOS and Windows, including configured CLI use, lifecycle and add-ons, clipboard
and browser integration, status navigation, certificate recovery and developer
workflows. Use designated disposable environments for state-changing checks.
Missing native results keep the parity gate open. Compare with the same supported
upstream CLI revision before evaluating any separate CLI upgrade.

If a task introduces a regression, fix or revert that task before proceeding.
Rollback must not delete user data, reset upstream checkouts or automatically
undo certificate changes. Passing CI is necessary but does not substitute for
native trust-store, clipboard, browser or VM checks.

## Alternatives considered

- A separate Windows dashboard would duplicate existing behavior and increase
  future drift. Keep one dashboard and isolate operating-system differences.
- A WSL/Git Bash backend would add filesystem, credential and VM boundaries to
  native workflows. Retain existing helper compatibility without making that
  backend a prerequisite.
- Broad shared refactoring would enlarge the regression surface. Make only
  changes supported by reproduced defects and compatibility tests.

## Consequences

Windows can gain parity through independently reviewable changes while existing
platform behavior has explicit protection. The work requires access to all three
operating systems, a separate upstream CLI inspection and native smoke testing;
an extension-only mock suite cannot establish complete compatibility.

This ADR records a proposed decision, not an implementation or a guarantee that
future code has no defects. Accept it when the design is approved; declare parity
only after the implementation plan's baseline comparisons and acceptance gates
are satisfied.
