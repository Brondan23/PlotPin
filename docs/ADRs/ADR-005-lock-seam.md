# PlotPin ADR-005 — Campaign Lock Seam: single-writer with token ownership

- Status: Accepted
- Date: 2026-12-04
- Context: Tech Spec §5.5 + Architecture Doc §5.2 (single-writer lock)
- Decision: The campaign lock is a **single JSON file** (`campaign.lock`)
  inside the campaign directory. Its schema is fixed:

  ```
  {
    "host": "machine",
    "pid": 123,
    "startedAt": "2026-...Z",
    "lastHeartbeat": "2026-...Z",
    "token": "uuid-v4"
  }
  ```

  The lock is owned exclusively by the Rust core (`src-tauri/core/src/lock.rs`)
  and surfaced through four Tauri commands (`lock_campaign`, `heartbeat_campaign`,
  `unlock_campaign`, `takeover_campaign`). The TypeScript `StorageClient`
  (`src/storage/`) never touches the lock file directly — it calls these commands
  and treats `CoreError::LockHeld` as a typed, actionable error.
- Consequences:
  - INV-1 (crash safety) extends to lock paths: a crash at any point in
    `create_lock`, `refresh_heartbeat`, `release_lock`, or `takeover` leaves the
    previous lock file or a new valid one — never a partial write. The atomic
    rewrite uses tmp → rename + fsync (same discipline as the save pipeline).
  - Staleness is dual-clock: **monotonic** `Instant` for same-process checks
    (protects against suspend/resume false staleness) and **wall-clock**
    `now − lastHeartbeat > 24 h` for cross-process checks (the only option when
    the owning process is gone). The monotonic-clock path is the effective
    "host matches AND PID is dead" check for same-process cases; the cross-process
    PID-dead branch is **not separately implemented** — the 24 h wall-clock
    timeout serves as the fallback (a crashed process's lock stays live up to
    24 h, a documented trade-off).
  - Load **inspects and reports** the lock (`none | live | stale | unreadable`) and
    never acquires, takes over or deletes it; a live lock is not an error. The
    read-only open and the stale **takeover prompt** (in-app modal, never
    automatic) are enforcement work tracked in pp-00013. The lock is removed only
    on clean close if its token still matches.
  - Token-scoped clean close: `release_lock` removes the file only when the
    caller's token matches the on-disk token. A stale or wrong token is a no-op,
    not an error.
  - Heartbeat interval: **60 s**. The owner refreshes `lastHeartbeat` on this
    cadence; a missed heartbeat beyond 24 h marks the lock stale for the next
    opener.
- Rejected:
  - **OS-level file locking** (flock/LockFileEx): not portable across the
    platforms Tauri targets, and invisible to the recovery UI (no host/PID/token
    to display).
  - **Lock directory** (mkdir-based): atomic on POSIX but not on Windows, and
    still needs a sidecar for host/PID/token metadata.
  - **Wall-clock only** staleness: a laptop lid close for >24 h would mark a
    live lock stale on resume. The dual-clock rule prevents this.
  - **Automatic takeover** on stale: a stale lock is evidence, not permission.
    The user must confirm via the in-app modal.

## Test seam

`create_lock_with`, `refresh_heartbeat_with`, `takeover_with`, and
`release_lock_with` accept an injected `FsOps` and clock. Both are
`pub(crate)`/test-only, so the production surface keeps no test hooks.
Crash-injection tests live in `src-tauri/core/src/lock/lock_tests.rs` (split
out of `lock.rs` to keep each file single-purpose) and extend the INV-1
harness from pp-00012: they inject a failure at each shared commit boundary
(`remove-stale-tmp`, `create-tmp`, `write-tmp`, `sync-tmp`,
`rename-tmp-to-live`, `sync-dir`) and assert the invariant: the previous lock
file is intact or a new complete one is present — never a partial lock file.
The token-guarded `release_lock` unlink shares the `remove-stale-tmp` boundary
name with commit-tmp cleanup, so an injected failure at that name cannot by
itself say which path hit it; the release round-trip, token-mismatch and
injected-unlink tests pin the path down. Lock steps no longer carry
lock-specific names in the crash vocabulary; lock write errors keep a `lock-`
prefix (`lock-create-tmp`, `lock-sync-dir`, …) so they stay distinguishable
from campaign-save failures.