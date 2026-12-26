//! Last-opened Campaign preference commands.
//!
//! The app config directory belongs to the shell; the core owns the JSON record
//! and its atomic write. These commands only resolve the folder and forward.

use std::path::PathBuf;

use plotpin_core::CoreError;
use tauri::{AppHandle, Manager};

fn settings_dir(app: &AppHandle) -> Result<PathBuf, CoreError> {
    app.path()
        .app_config_dir()
        .map_err(|error| CoreError::IoFailure {
            op: "resolve-config-dir".to_owned(),
            errno: error.to_string(),
        })
}

/// Return the remembered Campaign folder, or `null` when none is stored.
#[tauri::command]
pub async fn last_campaign_dir(app: AppHandle) -> Result<Option<String>, CoreError> {
    let settings = settings_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || plotpin_core::read_last_campaign(&settings))
        .await
        .map_err(|error| CoreError::IoFailure {
            op: "read-last-campaign-task".to_owned(),
            errno: error.to_string(),
        })?
}

/// Remember `dir` as the last successfully selected Campaign folder.
#[tauri::command]
pub async fn remember_campaign_dir(app: AppHandle, dir: String) -> Result<(), CoreError> {
    let settings = settings_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        plotpin_core::remember_last_campaign(&settings, &dir)
    })
    .await
    .map_err(|error| CoreError::IoFailure {
        op: "remember-last-campaign-task".to_owned(),
        errno: error.to_string(),
    })?
}
