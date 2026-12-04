[pp-00012] Implement Storage Seam atomic write pipeline (tmp, fsync, rename)

## Description

Milestone M1, the heart of the null-data-loss guarantee. Implements the Storage Seam per Technical Specification v1.1 §5.1 — the TS client over the Tauri/Rust FS layer performing the atomic write procedure exactly as specified:

1. Serialize full campaign state → `campaign.json.tmp` (same directory).
2. `fsync` the tmp file.
3. Rename `campaign.json.tmp` → `campaign.json` (atomic, same volume; cross-volume moves forbidden).
4. Before overwrite: rotate previous live file into the `.bak` slot (details in [pp-00014]).
5. `fsync` the containing directory (POSIX; on Windows rely on rename atomicity + `.bak`).

Save triggers: explicit save, debounced autosave (2 s idle), app close. Invalid state never reaches the writer (validation aborts before any file is touched — co-implements INV-2 with [pp-00011]).

Critical test surface:
- **INV-1**: a crash at any instruction during save leaves either the old or the new complete, valid `campaign.json` — verified via crash-injection property tests.
- **INV-2**: saving invalid state is impossible.

Epic: persistence. Depends on [pp-00011]; blocks [pp-00013] and [pp-00014]; releases M2 feature work.

*Source: Technical Specification v1.1 §5.1, §5.3 (INV-1, INV-2); Breakdown PP-012.*

## Acceptance Criteria

- [x] Save executes the five-step procedure in order; a unit/integration test asserts tmp→rename ordering and fsync calls (mocked FS layer or Tauri test harness — approach documented).
  → `OR1–OR10` (operation order on a real temp dir with a recording `FsOps`), `FM1–FM14`; approach in `docs/design/persistence-testing.md`.
- [x] Crash-injection property test (INV-1): for a coverage set of crash points, a killed save leaves a complete valid file (old or new), verified by reloading with the loader.
  → `FM1–FM14` (deterministic matrix) plus `PE11–PE13` (real `abort()` per boundary, surviving file reloaded with `parseCampaignJson`).
- [x] Writer refuses invalid documents (INV-2) — coordinated test with the [pp-00011] guard.
  → `SV2`/`SV3` (TS writer guard refuses before IPC), `SC17`/`CN16` (core refusal performs zero filesystem operations), `PE4`/`PE5` (end to end).
- [x] Autosave debounce (2 s), explicit save, and close-triggered save are all wired to the same atomic pipeline.
  → `AS1–AS14`, `SV6–SV11`; the store/`dispatch` wiring itself is pp-00019 by design.
- [x] Cross-volume move attempts are rejected by construction (same-directory constraint asserted/tested).
  → `PA1–PA4`: every path is derived from the campaign folder, so a cross-volume rename cannot be expressed.

## Definition of Done

- [x] All acceptance criteria met.
- [x] INV-1 and INV-2 tests are part of the default CI suite (not skipped on any platform).
  → `gates` runs `npm run test:core` and `npm run test:persistence`; no `#[ignore]`/`skip`; only the symlink cases are `cfg(unix)`, and the `cfg(windows)` branch is compile-checked.
- [x] Build green; related documentation/index updated (if the repo keeps one).
  → `docs/design/persistence-testing.md` (new), `docs/design/persistence-design.md` §11, `docs/ADRs/ADR-001-storage-seam.md` amendment, `README.md`, `CHANGELOG.md`.

## Outcome

- **Core:** `src-tauri/core` (`plotpin-core`), one public function `save_campaign(dir, json)`, private `FsOps` + clock injection, `SaveGate` for in-process serialization.
- **Adapter:** `src-tauri/src/commands/save_campaign.rs`, branch-free, registered in `main.rs`.
- **TS seam:** `src/storage/{errors,StorageClient,TauriStorageClient}.ts` (bytes only), `src/store/{autosaveScheduler,campaignSaver}.ts` (timing + orchestration).
- **Known gaps (recorded, not hidden):** the Tauri IPC transport and non-Linux runtime evidence — see `docs/design/persistence-testing.md` §3.

*Source: Technical Specification v1.1 §5.1, §5.3; Breakdown PP-012.*
