//! The Campaign Chooser's starting folder: the user's home directory.

use plotpin_core::CoreError;

/// Resolve the home directory so the chooser can open without a typed path.
#[tauri::command]
pub fn home_dir() -> Result<String, CoreError> {
    dirs::home_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .ok_or_else(|| CoreError::InvalidPath {
            detail: "no home directory could be resolved".to_owned(),
        })
}
