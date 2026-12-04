//! Tauri adapter over the campaign lock (pp-0013).
//!
//! Thin wrapper around `plotpin_core::{create_lock, refresh_heartbeat, release_lock, takeover}`.
//! No file I/O here; it forwards to the core and maps results back to WebView errors.
//! All commands are synchronous; filesystem operations are fast for the small lock file.

use std::path::Path;

use plotpin_core::{CoreError, LockOwnership};

/// Persist a lock record atomically via the Rust core.
#[tauri::command]
pub fn lock_campaign(dir: String, host: String, pid: u32) -> Result<LockOwnership, CoreError> {
    plotpin_core::create_lock(Path::new(&dir), &host, pid)
}

/// Refresh the lastHeartbeat timestamp of an existing lock owned by `token`.
#[tauri::command]
pub fn heartbeat_campaign(dir: String, token: String) -> Result<(), CoreError> {
    plotpin_core::refresh_heartbeat(Path::new(&dir), token.as_str())
}

/// Release the lock only if the token matches.
#[tauri::command]
pub fn unlock_campaign(dir: String, token: String) -> Result<(), CoreError> {
    plotpin_core::release_lock(Path::new(&dir), token.as_str())
}

/// Take over the lock assuming the caller has inspected it and confirmed it is stale.
///
/// Returns an error if the token no longer matches or the lock was not found.
#[tauri::command]
pub fn takeover_campaign(
    dir: String,
    expected_token: String,
    host: String,
    pid: u32,
) -> Result<(), CoreError> {
    plotpin_core::takeover(Path::new(&dir), expected_token.as_str(), host.as_str(), pid)
}
