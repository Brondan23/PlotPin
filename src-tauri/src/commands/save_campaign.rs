//! Thin Tauri adapter over the persistence core.
//!
//! This module owns no logic: it validates nothing, derives no paths and touches no
//! files. It forwards the JSON text to `plotpin_core::save_campaign` on a blocking
//! thread and maps the result back to the WebView. Keeping it branch-free is
//! deliberate — the pipeline is testable without a GUI (see `plotpin-core`), and this
//! adapter is the only part that needs the Tauri runtime.

use std::path::Path;

use plotpin_core::{CoreError, SaveGate, SaveReceipt};
use tauri::State;

/// Persist `json` as `<dir>/campaign.json`.
///
/// The text is forwarded byte-for-byte: re-serializing here would drop unknown fields
/// and key order (S1) and silently rewrite the user's file.
#[tauri::command]
pub async fn save_campaign(
    dir: String,
    json: String,
    gate: State<'_, SaveGate>,
) -> Result<SaveReceipt, CoreError> {
    let gate = gate.inner().clone();
    tauri::async_runtime::spawn_blocking(move || gate.save(Path::new(&dir), &json))
        .await
        .map_err(|error| CoreError::IoFailure {
            op: "save-task".to_owned(),
            errno: error.to_string(),
        })?
}
