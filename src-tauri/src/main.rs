//! PlotPin desktop shell.
//!
//! The app owns the Tauri runtime and the persistence gate; all atomic-write logic
//! lives in `plotpin-core` so it can be tested without a WebView.

// Hide the extra console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use plotpin_core::SaveGate;

fn main() {
    tauri::Builder::default()
        .manage(SaveGate::new())
        .invoke_handler(tauri::generate_handler![
            commands::save_campaign::save_campaign,
            commands::load_campaign::load_campaign,
            commands::load_campaign::restore_campaign_backup,
            commands::read_asset::read_asset,
            commands::attach_asset::attach_asset,
            commands::home_dir::home_dir,
            commands::last_campaign::last_campaign_dir,
            commands::last_campaign::remember_campaign_dir,
            commands::list_campaign_dir::list_campaign_dir,
            commands::lock::lock_campaign,
            commands::lock::heartbeat_campaign,
            commands::lock::unlock_campaign,
            commands::lock::takeover_campaign,
        ])
        .run(tauri::generate_context!())
        .expect("PlotPin failed to start");
}
