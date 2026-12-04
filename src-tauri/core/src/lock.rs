//! Campaign lock (pp-0013).
//!
//! One deep public interface: [`create_lock`], [`refresh_heartbeat`], [`takeover`],
//! [`release_lock`]. All filesystem access is through the injected [`FsOps`] trait
//! so the whole module is testable without a real disk.
//!
//! The lock file is `campaign.lock` containing JSON:
//! ```json
//! { "host": "machine", "pid": 123, "startedAt": "2026-...Z", "lastHeartbeat": "2026-...Z", "token": "uuid" }
//! ```
//! A lock is stale when **now - lastHeartbeat > STALE_AFTER** (24 h). A stale lock
//! can be taken over atomically; a live lock blocks the caller with
//! [`CoreError::LockHeld`].

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use crate::error::CoreError;
use crate::fs_ops::{FsOps, StdFs};

const LOCK_FILE: &str = "campaign.lock";
const LOCK_TMP: &str = "campaign.lock.tmp";
const STALE_AFTER_SECS: i64 = 24 * 60 * 60; // 24 hours

/// Result of a successful lock acquisition or takeover.
#[derive(Debug, Serialize)]
pub struct LockOwnership {
    /// The token that proves ownership of the lock.
    pub token: String,
    /// Whether the lock was created fresh (true) or taken over from a stale lock (false).
    pub fresh: bool,
}

/// Internal representation of the lock record.
#[derive(Debug, Serialize, Deserialize)]
struct LockRecord {
    host: String,
    pid: u32,
    started_at: String,
    last_heartbeat: String,
    token: String,
    /// Monotonic instant of the last heartbeat in the current process.
    /// Not serialized — recreated when the lock is refreshed by the owning process.
    #[serde(skip, default)]
    heartbeat_instant: Option<Instant>,
}

impl LockRecord {
    fn new(
        host: impl Into<String>,
        pid: u32,
        token: impl Into<String>,
        now: &dyn Fn() -> OffsetDateTime,
    ) -> Self {
        let instant = rfc3339(now());
        Self {
            host: host.into(),
            pid,
            started_at: instant.clone(),
            last_heartbeat: instant,
            token: token.into(),
            heartbeat_instant: Some(Instant::now()),
        }
    }

    fn update_heartbeat(&mut self, now: &dyn Fn() -> OffsetDateTime) {
        self.last_heartbeat = rfc3339(now());
        self.heartbeat_instant = Some(Instant::now());
    }

    fn to_json(&self) -> Result<Value, CoreError> {
        serde_json::to_value(self)
            .map_err(|e| CoreError::io("serialize-lock", &std::io::Error::other(e.to_string())))
    }

    fn from_json(json: &Value) -> Result<Self, CoreError> {
        serde_json::from_value(json.clone())
            .map_err(|e| CoreError::io("deserialize-lock", &std::io::Error::other(e.to_string())))
    }
}

/// Path helper for lock files.
struct LockPaths {
    root: PathBuf,
    live: PathBuf,
    tmp: PathBuf,
}

impl LockPaths {
    fn for_dir(dir: &Path) -> Result<Self, CoreError> {
        let root = dir.canonicalize().map_err(|error| {
            CoreError::invalid_path(format!(
                "campaign folder is not usable ({}): {error}",
                dir.display()
            ))
        })?;
        if !root.is_dir() {
            return Err(CoreError::invalid_path(format!(
                "campaign folder is not a directory: {}",
                root.display()
            )));
        }
        Ok(Self {
            live: root.join(LOCK_FILE),
            tmp: root.join(LOCK_TMP),
            root,
        })
    }
}

/// Write `record` to `tmp` and atomically rename to `live`. Fsyncs both file and dir.
fn write_lock_atomic(
    paths: &LockPaths,
    record: &LockRecord,
    fs: &dyn FsOps,
) -> Result<(), CoreError> {
    let json = record.to_json()?;
    let bytes = format!("{json}\n").into_bytes();

    fs.remove_if_present(&paths.tmp)
        .map_err(|e| CoreError::io("remove-stale-lock-tmp", &e))?;
    let mut file = fs
        .create_exclusive(&paths.tmp)
        .map_err(|e| CoreError::io("create-lock-tmp", &e))?;
    fs.write_all(&mut file, &bytes)
        .map_err(|e| CoreError::io("write-lock-tmp", &e))?;
    fs.sync_file(&file)
        .map_err(|e| CoreError::io("sync-lock-tmp", &e))?;
    drop(file);

    fs.rename(&paths.tmp, &paths.live)
        .map_err(|e| CoreError::io("rename-lock-tmp-to-live", &e))?;
    fs.sync_dir(&paths.root)
        .map_err(|e| CoreError::io("sync-lock-dir", &e))
}

/// Check if an existing lock is stale.
///
/// Uses the process-local monotonic instant when available (protecting against
/// suspend/resume false staleness), and falls back to the injected wall-clock
/// for cross-process checks (where no monotonic instant is available).
fn is_stale(record: &LockRecord, now: &dyn Fn() -> OffsetDateTime) -> bool {
    // If we have a monotonic instant from this process, use that. Instant pauses
    // during system sleep, so suspend/resume does not inflate elapsed time.
    if let Some(instant) = record.heartbeat_instant {
        return instant.elapsed().as_secs() > STALE_AFTER_SECS as u64;
    }
    // Cross-process check: fall back to wall-clock age since last heartbeat.
    let Ok(last) = OffsetDateTime::parse(&record.last_heartbeat, &Rfc3339) else {
        return true; // unparsable -> stale
    };
    let age = now().unix_timestamp() - last.unix_timestamp();
    age.abs() > STALE_AFTER_SECS
}

/// Create or take over the campaign lock.
///
/// - If no lock exists, create one with a fresh token and return [`LockOwnership`].
/// - If a live lock exists, return [`CoreError::LockHeld`] with the holder's details.
/// - If a stale lock exists, atomically replace it and return ownership.
pub fn create_lock(dir: &Path, host: &str, pid: u32) -> Result<LockOwnership, CoreError> {
    create_lock_with(dir, host, pid, &StdFs, &OffsetDateTime::now_utc)
}

/// Internal version with injected FS and clock for testing.
pub(crate) fn create_lock_with(
    dir: &Path,
    host: &str,
    pid: u32,
    fs: &dyn FsOps,
    now: &dyn Fn() -> OffsetDateTime,
) -> Result<LockOwnership, CoreError> {
    let paths = LockPaths::for_dir(dir)?;
    let token = uuid::Uuid::new_v4().to_string();

    if fs.exists(&paths.live) {
        // Read existing lock
        let content =
            fs::read_to_string(&paths.live).map_err(|e| CoreError::io("read-lock", &e))?;
        let json: Value = serde_json::from_str(&content)
            .map_err(|e| CoreError::io("parse-lock", &std::io::Error::other(e.to_string())))?;

        let existing = LockRecord::from_json(&json)?;

        if is_stale(&existing, now) {
            // Stale: take over atomically
            let new_record = LockRecord::new(host, pid, &token, now);
            write_lock_atomic(&paths, &new_record, fs)?;
            return Ok(LockOwnership {
                token,
                fresh: false,
            });
        } else {
            // Live lock: block
            return Err(CoreError::lock_held(
                existing.host,
                existing.pid,
                existing.started_at,
                existing.token,
            ));
        }
    }

    // No lock: create fresh
    let record = LockRecord::new(host, pid, &token, now);
    write_lock_atomic(&paths, &record, fs)?;
    Ok(LockOwnership { token, fresh: true })
}

/// Refresh the `lastHeartbeat` timestamp of the lock owned by `token`.
///
/// Returns `Err` if the lock file does not exist or the token does not match.
pub fn refresh_heartbeat(dir: &Path, token: &str) -> Result<(), CoreError> {
    refresh_heartbeat_with(dir, token, &StdFs, &OffsetDateTime::now_utc)
}

pub(crate) fn refresh_heartbeat_with(
    dir: &Path,
    token: &str,
    fs: &dyn FsOps,
    now: &dyn Fn() -> OffsetDateTime,
) -> Result<(), CoreError> {
    let paths = LockPaths::for_dir(dir)?;

    if !fs.exists(&paths.live) {
        return Err(CoreError::io(
            "lock-missing",
            &std::io::Error::other("lock file missing"),
        ));
    }

    let content = fs::read_to_string(&paths.live).map_err(|e| CoreError::io("read-lock", &e))?;
    let json: Value = serde_json::from_str(&content)
        .map_err(|e| CoreError::io("parse-lock", &std::io::Error::other(e.to_string())))?;
    let mut record = LockRecord::from_json(&json)?;

    if record.token != token {
        return Err(CoreError::io(
            "token-mismatch",
            &std::io::Error::other("lock token mismatch"),
        ));
    }

    record.update_heartbeat(now);
    write_lock_atomic(&paths, &record, fs)
}

/// Take over the lock assuming the caller has already inspected it and confirmed it is stale.
/// The caller must provide the exact token that was observed; if the token changed in the
/// meantime, the takeover is aborted.
pub fn takeover(dir: &Path, expected_token: &str, host: &str, pid: u32) -> Result<(), CoreError> {
    takeover_with(
        dir,
        expected_token,
        host,
        pid,
        &StdFs,
        &OffsetDateTime::now_utc,
    )
}

pub(crate) fn takeover_with(
    dir: &Path,
    expected_token: &str,
    host: &str,
    pid: u32,
    fs: &dyn FsOps,
    now: &dyn Fn() -> OffsetDateTime,
) -> Result<(), CoreError> {
    let paths = LockPaths::for_dir(dir)?;

    if !fs.exists(&paths.live) {
        return Err(CoreError::io(
            "lock-missing",
            &std::io::Error::other("lock file missing"),
        ));
    }

    let content = fs::read_to_string(&paths.live).map_err(|e| CoreError::io("read-lock", &e))?;
    let json: Value = serde_json::from_str(&content)
        .map_err(|e| CoreError::io("parse-lock", &std::io::Error::other(e.to_string())))?;
    let existing = LockRecord::from_json(&json)?;

    // Confirm token still matches the stale record we inspected
    if existing.token != expected_token {
        return Err(CoreError::io(
            "token-changed",
            &std::io::Error::other("lock token changed during takeover"),
        ));
    }

    // Replace atomically
    let new_token = uuid::Uuid::new_v4().to_string();
    let new_record = LockRecord::new(host, pid, &new_token, now);
    write_lock_atomic(&paths, &new_record, fs)
}

/// Release the lock only if the token matches.
pub fn release_lock(dir: &Path, token: &str) -> Result<(), CoreError> {
    release_lock_with(dir, token, &StdFs)
}

pub(crate) fn release_lock_with(dir: &Path, token: &str, fs: &dyn FsOps) -> Result<(), CoreError> {
    let paths = LockPaths::for_dir(dir)?;

    if !fs.exists(&paths.live) {
        return Ok(()); // already gone
    }

    let content = fs::read_to_string(&paths.live).map_err(|e| CoreError::io("read-lock", &e))?;
    let json: Value = serde_json::from_str(&content)
        .map_err(|e| CoreError::io("parse-lock", &std::io::Error::other(e.to_string())))?;
    let existing = LockRecord::from_json(&json)?;

    if existing.token != token {
        return Ok(()); // not our lock; do nothing
    }

    fs.remove_if_present(&paths.live)
        .map_err(|e| CoreError::io("remove-lock", &e))
}

fn rfc3339(instant: OffsetDateTime) -> String {
    instant
        .format(&Rfc3339)
        .unwrap_or_else(|_| instant.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;
    use time::{format_description::well_known::Rfc3339, OffsetDateTime};

    fn instant(text: &str) -> OffsetDateTime {
        OffsetDateTime::parse(text, &Rfc3339).expect("test instant must parse")
    }

    fn fixed_clock() -> impl Fn() -> OffsetDateTime {
        || instant("2026-03-04T05:06:07Z")
    }

    fn sequence_clock() -> impl Fn() -> OffsetDateTime {
        let calls = std::sync::atomic::AtomicUsize::new(0);
        move || {
            if calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 {
                instant("2026-03-04T05:06:07Z")
            } else {
                instant("2026-03-04T05:06:08Z")
            }
        }
    }

    fn campaign_dir() -> (TempDir, PathBuf) {
        let temp = TempDir::new().expect("temp dir");
        let root = temp.path().canonicalize().expect("canonical temp dir");
        (temp, root)
    }

    #[test]
    fn fresh_lock_creation_succeeds_and_returns_token() {
        let (_temp, root) = campaign_dir();
        let ownership =
            create_lock_with(&root, "host1", 123, &StdFs, &fixed_clock()).expect("lock");
        assert!(ownership.fresh);
        assert!(!ownership.token.is_empty());
    }

    #[test]
    fn second_attempt_on_live_lock_returns_lock_held() {
        let (_temp, root) = campaign_dir();
        create_lock_with(&root, "host1", 123, &StdFs, &fixed_clock()).expect("first lock");
        let err = create_lock_with(&root, "host2", 456, &StdFs, &fixed_clock())
            .expect_err("second lock must fail");
        match err {
            CoreError::LockHeld {
                host,
                pid,
                started_at,
                token,
            } => {
                assert_eq!(host, "host1");
                assert_eq!(pid, 123);
                assert!(!started_at.is_empty());
                assert!(!token.is_empty());
            }
            other => panic!("expected LockHeld, got {:?}", other),
        }
    }

    #[test]
    fn stale_lock_can_be_taken_over() {
        let (_temp, root) = campaign_dir();
        // Create lock with old timestamp
        let old = instant("2025-01-01T00:00:00Z");
        let fs = StdFs;
        let paths = LockPaths::for_dir(&root).expect("paths");
        let record = LockRecord::new("old-host", 999, "old-token", &|| old);
        write_lock_atomic(&paths, &record, &fs).expect("seed stale lock");

        // Now try to create with current time (fixed_clock -> 2026), should succeed as stale
        let ownership =
            create_lock_with(&root, "new-host", 111, &StdFs, &fixed_clock()).expect("takeover");
        assert!(!ownership.fresh);
    }

    #[test]
    fn heartbeat_updates_timestamp_and_fails_on_token_mismatch() {
        let (_temp, root) = campaign_dir();
        let ownership = create_lock_with(&root, "host", 123, &StdFs, &fixed_clock()).expect("lock");
        // Successful heartbeat
        refresh_heartbeat_with(&root, &ownership.token, &StdFs, &fixed_clock())
            .expect("heartbeat ok");
        // Mismatch
        let err = refresh_heartbeat_with(&root, "wrong-token", &StdFs, &fixed_clock())
            .expect_err("mismatch");
        assert!(matches!(err, CoreError::IoFailure { op, .. } if op == "token-mismatch"));
    }

    #[test]
    fn release_lock_only_removes_own_token() {
        let (_temp, root) = campaign_dir();
        let ownership = create_lock_with(&root, "host", 123, &StdFs, &fixed_clock()).expect("lock");
        release_lock_with(&root, &ownership.token, &StdFs).expect("release");
        assert!(!root.join(LOCK_FILE).exists());
        // Second release is no-op
        release_lock_with(&root, &ownership.token, &StdFs).expect("release again ok");
    }

    #[test]
    fn takeover_aborts_if_token_changed() {
        let (_temp, root) = campaign_dir();
        // Seed stale lock
        let old = instant("2025-01-01T00:00:00Z");
        let fs = StdFs;
        let paths = LockPaths::for_dir(&root).expect("paths");
        let record = LockRecord::new("old-host", 999, "old-token", &|| old);
        write_lock_atomic(&paths, &record, &fs).expect("seed stale lock");

        // Takeover with wrong expected token should fail
        let err = takeover_with(
            &root,
            "wrong-token",
            "new-host",
            111,
            &StdFs,
            &fixed_clock(),
        )
        .expect_err("abort");
        assert!(matches!(err, CoreError::IoFailure { op, .. } if op == "token-changed"));
    }

    #[test]
    fn lock_crash_during_create_is_atomic() {
        // Crash-injection: abort during create_lock should leave no stale lock file
        let (_temp, root) = campaign_dir();
        let fs = crate::test_support::ScriptedFs::new().failing(crate::test_support::Op::CreateTmp);
        create_lock_with(&root, "host1", 123, &fs, &fixed_clock())
            .expect_err("lock should fail when create_tmp injected");
        // After the injected failure, the lock file must not exist or must be clean
        // (no partial lock was left behind)
        assert!(!root.join(crate::lock::LOCK_FILE).exists());
    }

    #[test]
    fn lock_crash_during_heartbeat_is_atomic() {
        // Crash-injection: fail during heartbeat should not corrupt the lock
        let (_temp, root) = campaign_dir();
        let fs = crate::test_support::ScriptedFs::new().failing(crate::test_support::Op::SyncTmp);
        let ownership =
            create_lock_with(&root, "host1", 123, &StdFs, &fixed_clock()).expect("lock");
        refresh_heartbeat_with(&root, &ownership.token, &fs, &fixed_clock())
            .expect_err("heartbeat should fail when sync_tmp injected");
        // After the injected failure, the original lock file should still exist and be readable
        let content = fs::read_to_string(&root.join(crate::lock::LOCK_FILE))
            .map_err(|e| panic!("lock file missing after failure: {}", e))
            .unwrap();
        let json: Value = serde_json::from_str(&content).unwrap();
        assert_eq!(json["host"].as_str(), Some("host1"));
        assert_eq!(json["token"].as_str(), Some(ownership.token.as_str()));
    }

    #[test]
    fn lock_crash_during_takeover_is_atomic() {
        // Crash-injection: abort during takeover should not lose the original lock
        let (_temp, root) = campaign_dir();
        let fs = crate::test_support::ScriptedFs::new()
            .failing(crate::test_support::Op::RenameTmpToLive);
        // Seed stale lock
        let old = instant("2025-01-01T00:00:00Z");
        let paths = LockPaths::for_dir(&root).expect("paths");
        let record = LockRecord::new("old-host", 999, "old-token", &|| old);
        write_lock_atomic(&paths, &record, &StdFs).expect("seed stale lock");

        // Attempt takeover with injected abort
        let err = takeover_with(
            &root,
            "old-token", // match the original token
            "new-host",
            111,
            &fs,
            &fixed_clock(),
        )
        .expect_err("takeover should abort when rename injected");

        // The original lock must still exist with its original token
        let content = fs::read_to_string(&root.join(crate::lock::LOCK_FILE))
            .map_err(|e| panic!("lock file missing after abort: {}", e))
            .unwrap();
        let json: Value = serde_json::from_str(&content).unwrap();
        assert_eq!(json["host"].as_str(), Some("old-host"));
        assert_eq!(json["token"].as_str(), Some("old-token"));
    }

    #[test]
    fn lock_crash_during_release_is_atomic() {
        // Crash-injection: abort during release should not delete the lock
        let (_temp, root) = campaign_dir();
        let fs =
            crate::test_support::ScriptedFs::new().failing(crate::test_support::Op::RemoveStaleTmp);
        let ownership =
            create_lock_with(&root, "host1", 123, &StdFs, &fixed_clock()).expect("lock");
        let err = release_lock_with(&root, &ownership.token, &fs)
            .expect_err("release should abort when remove-stale-tmp injected");
        // After the injected abort, the lock file should still exist
        assert!(root.join(crate::lock::LOCK_FILE).exists());
    }
}
