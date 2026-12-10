//! The one atomic folder commit and the folder-open rule every path owner shares.
//!
//! Campaign saves, backup restores and lock rewrites all replace one file through the
//! same sequence: remove a stale tmp, exclusive-create it, write, fsync, run the
//! caller's before-commit hook, rename, fsync the folder. Keeping the sequence here
//! means no caller can commit a partial file, skip the directory flush, or re-encode
//! the protocol for its own target.
//!
//! The hook is the only caller-owned part: save rotates the previous live file,
//! restore preserves corrupt evidence and records its report lines, and the lock needs
//! nothing. The hook runs after the tmp file is durable and before the rename, so its
//! effects precede an all-or-nothing commit.

use std::path::{Path, PathBuf};

use crate::error::CoreError;
use crate::fs_ops::FsOps;

/// The files one atomic commit replaces.
///
/// `live` is the committed name, `tmp` its write scratch beside it, and `dir` the
/// folder whose directory entry is flushed after the rename.
pub(crate) struct FileCommitTarget {
    pub(crate) dir: PathBuf,
    pub(crate) live: PathBuf,
    pub(crate) tmp: PathBuf,
}

impl FileCommitTarget {
    /// One commit target from the folder whose entry is flushed and the two names
    /// beside each other inside it.
    pub(crate) fn new(dir: &Path, live: &Path, tmp: &Path) -> Self {
        Self {
            dir: dir.to_path_buf(),
            live: live.to_path_buf(),
            tmp: tmp.to_path_buf(),
        }
    }
}

/// Canonicalize a campaign folder and verify that it is a directory.
///
/// Every path owner (campaign document, lock, recovery report) derives from this one
/// check, so no caller can bypass the folder boundary.
pub(crate) fn open_campaign_dir(dir: &Path) -> Result<PathBuf, CoreError> {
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
    Ok(root)
}

/// Write `bytes` into `target.tmp`, run `before_commit`, then rename and flush.
///
/// A failure anywhere before the rename leaves the previous `target.live` untouched;
/// a failure at the rename is impossible within one volume; a failure at the final
/// directory flush reports the error even though the new file is already complete.
pub(crate) fn commit_bytes<T>(
    fs: &dyn FsOps,
    target: &FileCommitTarget,
    bytes: &[u8],
    before_commit: impl FnOnce() -> Result<T, CoreError>,
) -> Result<T, CoreError> {
    fs.remove_if_present(&target.tmp)
        .map_err(|error| CoreError::io("remove-stale-tmp", &error))?;
    let mut tmp = fs
        .create_exclusive(&target.tmp)
        .map_err(|error| CoreError::io("create-tmp", &error))?;
    fs.write_all(&mut tmp, bytes)
        .map_err(|error| CoreError::io("write-tmp", &error))?;
    fs.sync_file(&tmp)
        .map_err(|error| CoreError::io("sync-tmp", &error))?;
    drop(tmp);

    let outcome = before_commit()?;

    fs.rename(&target.tmp, &target.live)
        .map_err(|error| CoreError::io("rename-tmp-to-live", &error))?;
    fs.sync_dir(&target.dir)
        .map_err(|error| CoreError::io("sync-dir", &error))?;
    Ok(outcome)
}
