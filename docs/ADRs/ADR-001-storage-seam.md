# PlotPin ADR-001 — Storage Seam: Rust core owns filesystem writes

- Status: Accepted
- Date: 2026-11-29
- Context: Tech Spec §5 + Architecture Doc §3.1 / §5.2
- Decision: Tauri commands (`load_campaign`, `save_campaign`, lock/unlock,
  `probe_asset`) implement the atomic pipeline in Rust
  (tmp → fsync → rotate `.bak` → rename → fsync dir).
  The TypeScript `StorageClient` (`src/storage/`) is the only door to disk
  and carries JSON strings + paths only — no domain types cross IPC.
- Consequences: INV-1..4 testable with native crash injection;
  TS stays thin and mockable (`InMemoryStorageClient` for unit tests).
  Team maintains ~300 lines of deliberately dumb Rust (I/O only).
- Rejected: TS via `tauri-plugin-fs` (no fsync/dir-fsync guarantee,
  INV-1 unverifiable); hybrid split ownership (two owners, one atomic op).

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
