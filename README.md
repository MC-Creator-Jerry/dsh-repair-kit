# DSH Repair Kit

A DeepSeek Harness (DSH) host plugin that helps diagnose and repair DSH itself and installed third-party plugins.

It can inspect local plugin/bundle/config state, go online to look up docs/issues/package versions, and apply common repair actions.

## Tools

- `dsh_repair_status` — Inspect DSH runtime environment, bundle/plugin health, version exemptions, registries, and optionally a config entry snapshot.
- `dsh_repair_web` — Search or fetch online information (docs, npm, GitHub issues/release notes) to guide a repair.
- `dsh_repair_apply` — Apply repair actions: enable/disable plugin or bundle, install/update/remove bundle, inspect package versions, wait/cancel install, set version exemption (explicit risk confirmation), or patch a config entry.

## Typical flow

1. Run `dsh_repair_status` to find the failing bundle/plugin and capture errors.
2. Use `dsh_repair_web` to look up matching fixes or package versions when needed.
3. Apply the smallest fix with `dsh_repair_apply`.
4. Run `dsh_repair_status` again to confirm.

## Install

Install from a local directory (development):

```json
// DSH plugin manager
// action: install_bundle
// target: E:\data\deepseek\DailyWork\dsh-repair-kit
```

Or install from GitHub after cloning/downloading this repo, then point DSH `install_bundle` at the repo directory.

## Notes

- Web content is external/untrusted data.
- Version exemptions can make DSH unstable; only use when explicitly intended.
- Config edits redact secret-like keys in tool output.
