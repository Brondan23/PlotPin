//! Filesystem operations used by the atomic pipeline.
//!
//! The trait exists only so tests can observe operation order, inject failures and
//! abort a real child process; production code always uses [`StdFs`]. It is
//! `pub(crate)`, so it is not part of the module's interface.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::Path;

pub(crate) trait FsOps {
    /// Ensure `path` does not exist. A missing file is success.
    fn remove_if_present(&self, path: &Path) -> io::Result<()>;
    /// Create `path`, failing if it already exists (exclusive create).
    fn create_exclusive(&self, path: &Path) -> io::Result<File>;
    fn write_all(&self, file: &mut File, bytes: &[u8]) -> io::Result<()>;
    fn sync_file(&self, file: &File) -> io::Result<()>;
    /// Read a file as UTF-8 text. Used by the load/recovery pipeline and by the
    /// rotation check that refuses to copy an unhydratable live file into `.bak`.
    fn read_to_string(&self, path: &Path) -> io::Result<String>;
    /// Copy `from` to `to`, replacing `to`; returns the copied byte count.
    fn copy(&self, from: &Path, to: &Path) -> io::Result<u64>;
    /// Advisory (non-atomic) write used for `.bak.meta` and the recovery report.
    fn write_file(&self, path: &Path, bytes: &[u8]) -> io::Result<()>;
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()>;
    /// Flush the directory entry itself. A no-op on Windows (Tech Spec §5.1 step 5).
    fn sync_dir(&self, dir: &Path) -> io::Result<()>;
    fn exists(&self, path: &Path) -> bool;
}

/// Real filesystem operations.
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct StdFs;

impl FsOps for StdFs {
    fn remove_if_present(&self, path: &Path) -> io::Result<()> {
        match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        }
    }

    fn create_exclusive(&self, path: &Path) -> io::Result<File> {
        OpenOptions::new().write(true).create_new(true).open(path)
    }

    fn write_all(&self, file: &mut File, bytes: &[u8]) -> io::Result<()> {
        file.write_all(bytes)
    }

    fn sync_file(&self, file: &File) -> io::Result<()> {
        file.sync_all()
    }

    fn read_to_string(&self, path: &Path) -> io::Result<String> {
        fs::read_to_string(path)
    }

    fn copy(&self, from: &Path, to: &Path) -> io::Result<u64> {
        fs::copy(from, to)
    }

    fn write_file(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
        fs::write(path, bytes)
    }

    fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        fs::rename(from, to)
    }

    #[cfg(unix)]
    fn sync_dir(&self, dir: &Path) -> io::Result<()> {
        File::open(dir)?.sync_all()
    }

    /// Windows has no portable directory fsync; rename atomicity plus the validated
    /// `.bak` slot carry INV-1 there (Tech Spec §5.1 step 5).
    #[cfg(windows)]
    fn sync_dir(&self, _dir: &Path) -> io::Result<()> {
        Ok(())
    }

    fn exists(&self, path: &Path) -> bool {
        path.exists()
    }
}
