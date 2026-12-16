//! Thin Tauri adapter over the contained asset read.
//!
//! No logic lives here: the core owns containment, media-type checking and the
//! base64 envelope. This command only moves the campaign folder and the relative
//! asset path across the IPC boundary on a blocking thread.

use std::path::Path;

use plotpin_core::{AssetResponse, CoreError};

/// Read one Campaign-relative raster asset for the Viewport Seam.
#[tauri::command]
pub async fn read_asset(dir: String, path: String) -> Result<AssetResponse, CoreError> {
    tauri::async_runtime::spawn_blocking(move || {
        plotpin_core::read_asset(Path::new(&dir), &path)
            .map(plotpin_core::AssetPayload::into_response)
    })
    .await
    .map_err(|error| CoreError::IoFailure {
        op: "read-asset-task".to_owned(),
        errno: error.to_string(),
    })?
}
