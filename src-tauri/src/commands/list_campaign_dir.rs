//! Thin Tauri adapter over the Campaign Chooser directory scan.
//!
//! No logic lives here: the core decides what is browsable and parses Campaign
//! names; this command only moves the folder path across the IPC boundary on a
//! blocking thread and maps the task failure into the core's typed error surface.

use std::path::Path;

use plotpin_core::{CampaignDirEntry, CoreError};

/// List the browsable subfolders of `dir` for the Campaign Chooser.
#[tauri::command]
pub async fn list_campaign_dir(dir: String) -> Result<Vec<CampaignDirEntry>, CoreError> {
    tauri::async_runtime::spawn_blocking(move || plotpin_core::list_campaign_dir(Path::new(&dir)))
        .await
        .map_err(|error| CoreError::IoFailure {
            op: "list-dir-task".to_owned(),
            errno: error.to_string(),
        })?
}
