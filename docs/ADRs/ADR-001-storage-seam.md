# PlotPin ADR-001 — Storage Seam: Rust core owns filesystem writes

- Status: Accepted
- Date: 2026-11-29
- Owners: pp-00012 (atomic write), pp-00013 (lock), pp-00014 (recovery/quarantine)
- Frozen sources: Tech Spec v1.1 §3.1, §4.1, §5.1–§5.5 (INV-1..4), §13; Architecture & Design Doc §3.1, §5.1–§5.4; `schemas/campaign.schema.v1.json` (normative grammar); Design Handoff Rev. 0.4 (D15/D17).

## Context

PlotPin is local-first and crash-safe (Tech Spec §5). Campaign data lives as
`campaign.json` plus local assets inside one campaign folder; there is no
database, no sync, and no network. The persistence problem is therefore not
"store rows" but "own every disk mutation so a crash or corrupt file can never
lose the last good campaign" (INV-1..INV-4). The architecture reserves exactly
two seams (§3.1); storage is one of them.

## Decision

The Storage Seam abstracts **all campaign disk I/O** behind one boundary:

- load + integrity/recovery decision (`load_campaign` / `StorageClient.load`),
- atomic save (`save_campaign` / `StorageClient.save`),
- backup rotation (`.bak` + `.bak.meta`, same-directory, single proven-hydratable slot),
- restore/recovery actions (`restore_campaign_backup`),
- campaign lock lifecycle (`lock` / `heartbeat` / `unlock` / `takeover`),
- asset-path probing / containment checks.

Tauri commands implement the atomic pipeline in the Rust core
(`tmp` → `fsync` tmp → rotate previous live file into `.bak` when it is proven
hydratable → rename tmp to `campaign.json` → `fsync` dir). The TypeScript side
exposes only `src/storage/StorageClient` (and its Tauri adapter) carrying JSON
strings, paths, and typed receipts/errors — no domain types cross IPC.

**Non-placement decision (geo/transform):** the Storage Seam owns bytes on disk,
not spatial meaning. It never computes or applies image-to-screen, geo, or
georeferencing transforms. Marker geometry remains source-image pixels in the
campaign document (Tech Spec §3 / §4.2, ADR-004); any future georef sidecar would
be stored as data, but its transform would still be forbidden from the storage
layer and, per ADR-004 / Tech Spec §3, from the render path.

This is exactly one seam: one owner, one atomic write discipline, one place to
audit containment and recovery. Storage code may depend on domain types only;
`domain/` imports nothing above it.

## Consequences

- INV-1..INV-4 are testable with native crash injection and process-level tests
  against the real core (`npm run test:core`, `npm run test:persistence`).
- TS stays thin and mockable (`InMemoryStorageClient` for unit tests); UI/store
  code cannot reach the filesystem except through `StorageClient`.
- The team maintains small, deliberately dumb Rust I/O code (no UI, no domain
  mutation logic).
- Cross-volume moves are impossible by construction because every path is derived
  from the campaign directory.

## Alternatives rejected

- **TypeScript via `tauri-plugin-fs`.** Rejected: no reliable fsync/dir-fsync
  guarantee across platforms, so INV-1 is not verifiable at the required level.
- **Hybrid split ownership (TS decides, Rust writes / mixed lock handling).**
  Rejected: two owners for one atomic operation creates race and audit gaps.
- **Direct filesystem access from UI/store modules.** Rejected: bypasses the
  single containment/validation/recovery boundary and makes INV-2/INV-3
  unenforceable by construction.

## Amendment — 2026-12-04 (pp-00012): GUI-free core crate

- **Decision:** the pipeline lives in `src-tauri/core` as the workspace member
  `plotpin-core`, with one public function
  `save_campaign(dir: &Path, json: &str) -> Result<SaveReceipt, CoreError>`.
  The Tauri command is a thin, branch-free adapter in
  `src-tauri/src/commands/save_campaign.rs`.
- **Why:** `cargo test -p plotpin-core` and `cargo clippy -p plotpin-core` run
  without WebKit/GTK, so INV-1/INV-2 can be CI gates instead of manual checks.
  It also turns "Rust core → serde/jsonschema only" into a Cargo boundary rather
  than a convention.
- **Seam unchanged:** the TypeScript `StorageClient` interface, the JSON-only
  IPC payload and the ownership of writes are exactly as decided above.
- **Test seam:** a private `FsOps` trait plus an injected clock. Both are
  `pub(crate)`/test-only, so the production surface keeps no test hooks.
