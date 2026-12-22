# ADR-012: Keep product-demo add-ons unavailable on Windows until their Python port

- Status: Implemented for CLI 2.0.0rc5 and later

The rc5 package ships native Python installers for Product Demos, its base,
and its domain add-ons. The extension now checks the CLI version when listing
and enabling them. The original restriction below remains for older and
unrecognized versions.

- Date: 2026-12-15
- Related: [ADR-009](009-windows-parity-and-backward-compatibility.md) and
  [aap-demo issue #442](https://github.com/RedHatOfficial/aap-demo/issues/442)

## Context

The `aap-demo` Python CLI 2.0.0rc4 still routes `product-demos` and its domain
add-ons through bundled Bash installers. The Windows extension cannot reliably
run those installers with the Windows package data paths. Upstream issue #442
tracks the migration of `product-demos-base`, `product-demos`, and
`product-demo-*` to native Python.

## Decision

Keep `product-demos` and `product-demo-*` out of the Windows extension until
the upstream Python port is released. Filter these add-ons from the Windows
dashboard and reject enable requests with a message linking to issue #442.
Continue to show and run them on Linux and macOS. Do not depend on a Windows
Bash path workaround for Product Demos.

## Consequences

Windows users cannot start the Bash-based Product Demos installers from the
Podman Desktop extension and can follow issue #442 for progress. Linux and
macOS behavior is unchanged. Remove this Windows gate after the Python-backed
add-ons are released and verified through the extension.
