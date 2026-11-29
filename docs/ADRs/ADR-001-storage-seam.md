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
