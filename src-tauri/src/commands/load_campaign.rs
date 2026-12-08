//! Thin Tauri adapters over the load/recovery core.
//!
//! No logic lives here: the core owns validation, fallback, quarantine reporting and
//! evidence preservation. These commands only move paths across the IPC boundary on a
//! blocking thread and map the task failure into the core's typed error surface.

use std::path::Path;

use plotpin_core::{CoreError, LoadOutcome, RestoreReceipt};

/// Load the campaign in `dir`, falling back to `.bak` and then Safe Mode.
#[tauri::command]
pub async fn load_campaign(dir: String) -> Result<LoadOutcome, CoreError> {
    tauri::async_runtime::spawn_blocking(move || plotpin_core::load_campaign(Path::new(&dir)))
        .await
        .map_err(|error| CoreError::IoFailure {
            op: "load-task".to_owned(),
            errno: error.to_string(),
        })?
}

/// Restore the validated `.bak` over `campaign.json`, preserving corrupt evidence.
#[tauri::command]
pub async fn restore_campaign_backup(dir: String) -> Result<RestoreReceipt, CoreError> {
    tauri::async_runtime::spawn_blocking(move || plotpin_core::restore_backup(Path::new(&dir)))
        .await
        .map_err(|error| CoreError::IoFailure {
            op: "restore-task".to_owned(),
            errno: error.to_string(),
        })?
}
