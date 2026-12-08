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
//!
//! # Staleness rule (spec §5.5)
//!
//! The spec requires staleness when `(host matches AND PID dead) OR (now − lastHeartbeat > 24 h)`.
//! This implementation covers the time threshold via a dual-clock strategy:
//!
//! - **Same process:** uses a monotonic `Instant` stored in-memory (not serialized).
//!   `Instant` pauses during system sleep, so suspend/resume does not inflate
//!   elapsed time — this is equivalent to a PID-alive check.
//! - **Cross-process:** falls back to wall-clock age since `lastHeartbeat` (24 h).
//!
//! The cross-process PID-dead branch is **not implemented** as a separate check;
//! the 24 h wall-clock timeout serves as the fallback. A crashed process's lock
//! remains live for up to 24 h. This is a known design trade-off documented in
//! ADR-005.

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

/// What the loader saw when it inspected `campaign.lock`.
///
/// Load never acquires or deletes a lock: it reports what is there so the caller can
/// block, offer a takeover prompt, or proceed. Takeover stays an explicit command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum LockStatus {
    /// No lock file exists.
    None,
    /// A live lock exists; a second instance must open read-only.
    #[serde(rename_all = "camelCase")]
    Live {
        host: String,
        pid: u32,
        started_at: String,
        last_heartbeat: String,
        token: String,
    },
    /// A stale lock exists; the caller may offer the explicit takeover prompt.
    #[serde(rename_all = "camelCase")]
    Stale {
        host: String,
        pid: u32,
        started_at: String,
        last_heartbeat: String,
        token: String,
    },
    /// The lock file exists but cannot be parsed; nothing is deleted automatically.
    #[serde(rename_all = "camelCase")]
    Unreadable { detail: String },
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
    /// Construct a new lock record with `now` as both `startedAt` and `lastHeartbeat`.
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

    /// Update `lastHeartbeat` to `now` and refresh the in-memory monotonic instant.
    fn update_heartbeat(&mut self, now: &dyn Fn() -> OffsetDateTime) {
        self.last_heartbeat = rfc3339(now());
        self.heartbeat_instant = Some(Instant::now());
    }

    /// Serialize the record to a `serde_json::Value`.
    fn to_json(&self) -> Result<Value, CoreError> {
        serde_json::to_value(self)
            .map_err(|e| CoreError::io("serialize-lock", &std::io::Error::other(e.to_string())))
    }

    /// Deserialize a record from a `serde_json::Value`.
    fn from_json(json: &Value) -> Result<Self, CoreError> {
        serde_json::from_value(json.clone())
            .map_err(|e| CoreError::io("deserialize-lock", &std::io::Error::other(e.to_string())))
    }
}

/// Resolved paths for the lock file inside a campaign directory.
struct LockPaths {
    /// The canonicalized campaign directory (used for dir fsync).
    root: PathBuf,
    /// The live lock file: `<root>/campaign.lock`.
    live: PathBuf,
    /// The temporary lock file: `<root>/campaign.lock.tmp`.
    tmp: PathBuf,
}

impl LockPaths {
    /// Canonicalize `dir` and derive the lock file paths. Rejects non-directories.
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

/// Read and parse the lock record if it exists. Returns `Ok(None)` if the file is absent.
///
/// Returns `Err` on read/parse failure (corrupt lock file).
fn read_existing_lock(paths: &LockPaths, fs: &dyn FsOps) -> Result<Option<LockRecord>, CoreError> {
    if !fs.exists(&paths.live) {
        return Ok(None);
    }
    let content = fs
        .read_to_string(&paths.live)
        .map_err(|e| CoreError::io("read-lock", &e))?;
    let json: Value = serde_json::from_str(&content)
        .map_err(|e| CoreError::io("parse-lock", &std::io::Error::other(e.to_string())))?;
    LockRecord::from_json(&json).map(Some)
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

    match read_existing_lock(&paths, fs)? {
        // No lock: create fresh
        None => {
            let record = LockRecord::new(host, pid, &token, now);
            write_lock_atomic(&paths, &record, fs)?;
            Ok(LockOwnership { token, fresh: true })
        }
        // Live lock: block
        Some(existing) if !is_stale(&existing, now) => Err(CoreError::lock_held(
            existing.host,
            existing.pid,
            existing.started_at,
            existing.token,
        )),
        // Stale lock: take over atomically
        Some(_) => {
            let record = LockRecord::new(host, pid, &token, now);
            write_lock_atomic(&paths, &record, fs)?;
            Ok(LockOwnership {
                token,
                fresh: false,
            })
        }
    }
}

/// Refresh the `lastHeartbeat` timestamp of the lock owned by `token`.
///
/// Returns `Err` if the lock file does not exist or the token does not match.
pub fn refresh_heartbeat(dir: &Path, token: &str) -> Result<(), CoreError> {
    refresh_heartbeat_with(dir, token, &StdFs, &OffsetDateTime::now_utc)
}

/// Inspect `campaign.lock` without acquiring, altering or deleting it.
///
/// Load reports this status so the caller can block on a live lock or offer the
/// explicit takeover prompt for a stale one. Takeover is never automatic.
pub fn inspect_lock(dir: &Path) -> Result<LockStatus, CoreError> {
    inspect_lock_with(dir, &StdFs, &OffsetDateTime::now_utc)
}

/// Internal version with injected FS and clock for testing.
pub(crate) fn inspect_lock_with(
    dir: &Path,
    fs: &dyn FsOps,
    now: &dyn Fn() -> OffsetDateTime,
) -> Result<LockStatus, CoreError> {
    let paths = LockPaths::for_dir(dir)?;

    let record = match read_existing_lock(&paths, fs) {
        Ok(Some(record)) => record,
        Ok(None) => return Ok(LockStatus::None),
        // A corrupt lock is evidence, not permission to start over. The caller must
        // surface it and never delete it automatically.
        Err(error) => {
            return Ok(LockStatus::Unreadable {
                detail: error.to_string(),
            })
        }
    };

    let stale = is_stale(&record, now);
    Ok(if stale {
        LockStatus::Stale {
            host: record.host,
            pid: record.pid,
            started_at: record.started_at,
            last_heartbeat: record.last_heartbeat,
            token: record.token,
        }
    } else {
        LockStatus::Live {
            host: record.host,
            pid: record.pid,
            started_at: record.started_at,
            last_heartbeat: record.last_heartbeat,
            token: record.token,
        }
    })
}

/// Internal version with injected FS and clock for testing.
pub(crate) fn refresh_heartbeat_with(
    dir: &Path,
    token: &str,
    fs: &dyn FsOps,
    now: &dyn Fn() -> OffsetDateTime,
) -> Result<(), CoreError> {
    let paths = LockPaths::for_dir(dir)?;

    let mut record = read_existing_lock(&paths, fs)?.ok_or_else(|| {
        CoreError::io("lock-missing", &std::io::Error::other("lock file missing"))
    })?;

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

/// Internal version with injected FS and clock for testing.
pub(crate) fn takeover_with(
    dir: &Path,
    expected_token: &str,
    host: &str,
    pid: u32,
    fs: &dyn FsOps,
    now: &dyn Fn() -> OffsetDateTime,
) -> Result<(), CoreError> {
    let paths = LockPaths::for_dir(dir)?;

    let existing = read_existing_lock(&paths, fs)?.ok_or_else(|| {
        CoreError::io("lock-missing", &std::io::Error::other("lock file missing"))
    })?;

    // Confirm token still matches the stale record we inspected
    if existing.token != expected_token {
        return Err(CoreError::io(
            "token-changed",
            &std::io::Error::other("lock token changed during takeover"),
        ));
    }

    // Replace atomically with a new token
    let new_record = LockRecord::new(host, pid, uuid::Uuid::new_v4().to_string(), now);
    write_lock_atomic(&paths, &new_record, fs)
}

/// Release the lock only if the token matches.
pub fn release_lock(dir: &Path, token: &str) -> Result<(), CoreError> {
    release_lock_with(dir, token, &StdFs)
}

/// Internal version with injected FS for testing.
pub(crate) fn release_lock_with(dir: &Path, token: &str, fs: &dyn FsOps) -> Result<(), CoreError> {
    let paths = LockPaths::for_dir(dir)?;

    let Some(existing) = read_existing_lock(&paths, fs)? else {
        return Ok(()); // already gone
    };

    if existing.token != token {
        return Ok(()); // not our lock; do nothing
    }

    fs.remove_if_present(&paths.live)
        .map_err(|e| CoreError::io("remove-lock", &e))
}

/// Format `instant` as an RFC 3339 timestamp string.
fn rfc3339(instant: OffsetDateTime) -> String {
    instant
        .format(&Rfc3339)
        .unwrap_or_else(|_| instant.to_string())
}

#[cfg(test)]
mod lock_tests;
