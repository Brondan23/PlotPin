//! Thin Tauri adapter over the contained asset copy.
//!
//! No logic lives here: the core owns media-type proof, file-name sanitization,
//! containment and the atomic asset commit. This command only moves the campaign
//! folder, source file name and encoded bytes across the IPC boundary on a
//! blocking thread.

use std::path::Path;

use plotpin_core::{AssetAttachReceipt, CoreError};

/// Copy one panel image into `<dir>/assets/` and return its relative path.
#[tauri::command]
pub async fn attach_asset(
    dir: String,
    file_name: String,
    data_base64: String,
) -> Result<AssetAttachReceipt, CoreError> {
    tauri::async_runtime::spawn_blocking(move || {
        plotpin_core::attach_asset(Path::new(&dir), &file_name, &data_base64)
    })
    .await
    .map_err(|error| CoreError::IoFailure {
        op: "attach-asset-task".to_owned(),
        errno: error.to_string(),
    })?
}
