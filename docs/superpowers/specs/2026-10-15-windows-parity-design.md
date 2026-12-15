# Windows parity design

Date: 2026-10-15. Status: proposed for review; implementation is not authorized by this document.

Architecture decision: [ADR-009: Native Windows parity with backward compatibility](../../adr/009-windows-parity-and-backward-compatibility.md) (proposed).

## Scope and evidence

Bring native Windows Podman Desktop to functional parity with the Linux/macOS
changes merged during October 12–15, 2026. Repository baseline: `98f2880`.
Use merge dates to select scope: the UXD merge includes work authored October 9.
Include earlier host-bridge and secret-handling behavior where this week's work
depends on it. This is an extension plan; upstream CLI changes require a separately
reviewable change in the aap-demo repository if its PowerShell implementation lacks
an action or environment contract.

- PR #24 / `901d855`: dashboard action groups, add-on ordering/colors, provider
  settings, credential spacing and feedback, local development documentation.
- PR #30 / `3b5545d`: host execution, tool discovery, configured paths and readiness.
- PR #27 / `62c61c2`: missing CLI recovery and the platform-specific mock CLI.
- PR #28 / `0404a0c`: polling independent of dashboard lifetime, refresh on reveal.
- PR #32 / `f1f22d8`: exact route copy, validated host clipboard replies, browser open.
- PR #29 / `ff9e7b6`: CA trust recovery, safe saved paths, interactive macOS repair.
- PR #35 / `98f2880`: distinguish the portal add-on controls.

## Requirements

1. Support native Windows execution through the upstream PowerShell installation
   and its installed launcher. Do not introduce WSL, Flatpak, or a Git Bash runtime
   dependency for native CLI actions. Preserve Linux and macOS execution.
2. Keep Node.js >=24, Podman Desktop >=1.12, CRC CPU minimum 8, and memory minimum
   16384 MiB. Retain configured paths and the nested source checkout convention.
3. Installation, update, readiness, version detection, lifecycle actions and add-ons
   must resolve the same CLI. Honor Windows PATH casing, PATHEXT, spaces, Unicode,
   and the upstream installed launcher location; discover cached `oc.exe`.
4. Normal dashboard actions must avoid surprise interactive trust prompts. Explicit
   Fix SSL must provide a visible native terminal when user interaction is needed,
   with terminal launch reported separately from completed certificate trust.
   On Windows, repair must use the verified upstream noninteractive contract, or
   explicitly explain the required terminal action rather than hang on invisible
   input. Preserve existing Linux/macOS repair and explicit trust-ca behavior,
   including their current environment overrides.
5. CA recovery guidance must match Windows, macOS or Linux. Preserve the actual
   saved certificate path and existing cluster storage. Never infer browser trust
   success from a system-import failure alone.
6. Routes and credentials use the host clipboard with truthful success/failure
   feedback. Route links open the validated exact URL in the default browser.
7. Status polling survives dashboard closure; reveal refreshes immediately and
   disposal stops timers. Preserve all UXD layout and portal-label changes.
8. AO external/local provider settings, saved-key reuse and PAH token reuse work
   natively. Secrets never appear in command arguments, settings, or logs. Windows
   credential writes must use restrictive ACLs rather than treating chmod as an
   NTFS access boundary. Retain POSIX and Flatpak safeguards.
9. Fresh Windows checkout, dependency installation, mock workflow, local setup,
   extension update, watch and build must work without developer-specific paths.
10. Automated checks run on Windows, macOS and Linux; native Podman Desktop smoke
    evidence is required before declaring full parity. Mock tests do not establish
    certificate-store, browser, clipboard, Hyper-V or real CLI compatibility.
11. Existing supported functionality is a release constraint. Preserve configured
    paths, settings keys/defaults, command IDs, dashboard messages, CLI arguments,
    tool search precedence, source/data directories and stored credentials. Existing
    working Windows configurations remain supported; native PowerShell support
    must not remove existing Bash helpers or replace a user's configured launcher.
12. Characterize current behavior before shared code changes; compare every task
    against a recorded baseline on Linux, macOS and Windows. Any newly failing
    existing check blocks that task. Pre-existing failures require separate evidence
    and triage; they cannot be renamed, skipped or accepted as new regressions.
13. Windows PATH normalization, terminal dispatch and ACL enforcement run only in
    the Windows branch. Preserve POSIX permissions and Flatpak host-file/secret
    semantics. Do not migrate credentials, rewrite parent-directory permissions,
    change dependency versions or refactor shared code without demonstrated need.

## Approach and alternatives

Recommended: extend the existing platform adapters and preserve shared dashboard
code. Prove the upstream Windows launcher/action contract first, then fix native
execution and trust handling, followed by shared feature regression coverage.
This keeps UI behavior identical while making operating-system differences explicit.

A separate Windows dashboard would duplicate the newly merged behavior and create
ongoing divergence. A WSL/Git Bash execution backend would add filesystem, VM and
credential boundaries that the existing native PowerShell installer avoids. Neither
is included in this scope.

## Current gaps and uncertainties

- `node_modules` is tracked as a mode-120000 link to
  `/Users/cferman/Documents/GitHub/aap-demo-podman-desktop-extension/node_modules`.
  On this Windows checkout it is a text file. Node 26.8.1 and npm 11.19.0 are
  installed; `npm test -- --reporter=dot` fails because `vitest` is unavailable.
  No test-pass baseline has been established.
- CI runs only on Ubuntu. Existing `.cmd` tests cover a simple shim but not the
  argument/path cases needed to establish native Windows behavior.
- `canInvokeCli` ignores its injected platform on the local resolver call;
  prerequisites also omit it in executable resolution. CRC cache discovery tests
  only the extensionless `oc`; fallback paths mix Unix and Windows locations.
- `CommandRunner` has Windows `.cmd` handling already. Its quoting and early
  shell rejection require real Windows round-trip tests before changing them.
- Fix SSL terminal launch is macOS-only. The combined storage/trust error helper
  emits Flatpak and RHEL commands without checking the host platform.
- Native token writing uses mode/chmod, which does not establish a private Windows
  DACL. Saved AO keys are read locally and passed via child environment; upstream
  Windows persistence behavior has not been examined in this checkout.
- The Python helper invokes bare npm and deliberately errors when opening Windows
  Podman Desktop. The watcher already has a Windows branch; verify shutdown rather
  than assume it needs replacement.
- The upstream CLI is a separate repository. Verify its actual installed launcher,
  action names, trust behavior and key storage before selecting terminal commands.

## Boundaries and approval

Deliver a proposed implementation plan now, with the upstream contract inspection
as its first execution checkpoint. Do not run installers, change certificate stores,
write real credentials, mutate a cluster, or implement application changes as part
of planning. Review this design and the plan before execution. The eventual native
smoke test uses an explicitly selected disposable environment; destructive lifecycle
checks require that environment to be designated for cleanup.
