[pp-00037] Build packaging and installer pipeline for Windows, macOS, Linux

## Description

Milestone M5. Implements packaging per Technical Specification v1.1 §11 (Tauri 2 builds) — unsigned but installable, with the signing story prepared for OQ4:

- Build pipeline produces Tauri bundles for **Windows (MSI/NSIS), macOS (.app/dmg), Linux (AppImage/deb)** on tagged RC and release builds.
- One-command local build and a CI job producing artifacts per platform; artifact naming/versioning consistent (semver from `package.json`/tauri.conf).
- Signing structure prepared: where certificates/config would plug in per platform, documented — actual signing is OQ4 territory, explicitly out of scope here.
- Smoke test: each artifact installs and boots on the target platform matrix available to the team (documented which platforms were verified manually).
- Icon/app metadata consistent (name PlotPin, version, identifiers); updater left out of scope (no auto-update in v1 — local-first tool).

Epic: release. Depends on [pp-00010] (scaffold), [pp-00034] (RC gate order).

*Source: Technical Specification v1.1 §11; Breakdown PP-053.*

## Acceptance Criteria

- [ ] CI produces installable artifacts for Windows, macOS, and Linux from a tagged build; artifact list documented per platform.
- [ ] Each artifact installs and launches on at least one available reference machine per platform (manual smoke results recorded in the issue/release notes).
- [ ] Version/identifier metadata consistent across platforms; build is reproducible from the tag.
- [ ] Signing integration points documented (cert placement, config hooks) per platform; OQ4 referenced as the owner of the final signing decision.
- [ ] Build docs updated: how to cut a build locally and via CI.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §11; Breakdown PP-053.*
