# ADR-011: Keep EDA Playground unavailable on Windows until its Python port

- Status: Accepted
- Date: 2026-12-15
- Related: [ADR-009](009-windows-parity-and-backward-compatibility.md) and
  [aap-demo issue #443](https://github.com/RedHatOfficial/aap-demo/issues/443)

## Context

The current `aap-demo` EDA Playground add-on still runs a bundled Bash installer
and requires Unix command-line utilities, including `base64`. Windows does not
provide the same shell-tool environment, so the Podman Desktop extension cannot
reliably enable this add-on there. Upstream issue #443 tracks the native Python
port.

## Decision

Keep `eda-playground` out of the Windows extension until the upstream Python
port is available. Filter it from the Windows dashboard add-on list and reject
Windows enable requests with a message linking to issue #443. Continue to show
it on Linux and macOS. Do not treat a Windows Bash or `base64` workaround as
the supported path for this add-on.

## Consequences

Windows users cannot start the Bash installer from the Podman Desktop
extension, and can follow issue #443 for the port. Linux and macOS behavior is
unchanged. Remove the Windows filter and enable guard after the Python-backed
add-on is released and verified through the extension.
