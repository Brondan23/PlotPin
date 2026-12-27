//! Campaign Chooser directory scan (Storage Seam, read-only).
//!
//! Lists the browsable folders inside one directory so the GM can pick a Campaign
//! with the mouse instead of typing a path. The scan is metadata-only: it never
//! validates, opens or writes a Campaign, and a folder whose `campaign.json`
//! cannot be read still lists as a Campaign candidate with no known name.

use std::path::Path;

use serde::Serialize;

use crate::error::CoreError;

/// One browsable folder inside a listed directory.
#[derive(Debug, Serialize)]
pub struct CampaignDirEntry {
    /// Folder name inside the listed directory.
    pub name: String,
    /// `true` when the folder contains a `campaign.json` file.
    #[serde(rename = "isCampaign")]
    pub is_campaign: bool,
    /// `meta.name` from that file when it parses and carries a name; else `null`.
    #[serde(rename = "campaignName")]
    pub campaign_name: Option<String>,
}

/// List the real (non-hidden, non-symlink) subfolders of `root`, alphabetically.
///
/// Hidden (dot-prefixed) folders and symlinks are skipped: they are noise in a
/// Campaign Chooser and symlinks could point anywhere on the disk. A folder
/// whose `campaign.json` is missing, unreadable or unparseable still lists as a
/// Campaign candidate — only its name stays unknown.
pub fn list_campaign_dir(root: &Path) -> Result<Vec<CampaignDirEntry>, CoreError> {
    if !root.is_dir() {
        return Err(CoreError::invalid_path(format!(
            "{} is not a folder",
            root.display()
        )));
    }

    let mut entries = Vec::new();
    for listed in std::fs::read_dir(root).map_err(|error| CoreError::io("list-dir", &error))? {
        let entry = listed.map_err(|error| CoreError::io("list-dir-entry", &error))?;
        if let Some(scanned) = scan_entry(&entry)? {
            entries.push(scanned);
        }
    }

    // Case-insensitive alphabetical order, with the raw name breaking case-only
    // ties so the listing never depends on filesystem iteration order.
    entries.sort_by_cached_key(|entry| (entry.name.to_lowercase(), entry.name.clone()));
    Ok(entries)
}

/// Turn one directory entry into a chooser row, or `None` when it is not a
/// visible real subfolder.
fn scan_entry(entry: &std::fs::DirEntry) -> Result<Option<CampaignDirEntry>, CoreError> {
    let name = entry.file_name().to_string_lossy().into_owned();
    if name.starts_with('.') {
        return Ok(None);
    }
    // `DirEntry::file_type` never follows symlinks, so `is_dir()` rejects
    // symlinked folders along with plain files.
    let file_type = entry
        .file_type()
        .map_err(|error| CoreError::io("list-dir-entry", &error))?;
    if !file_type.is_dir() {
        return Ok(None);
    }

    let campaign_file = entry.path().join("campaign.json");
    // Follow no symlink for `campaign.json` either: the chooser scans metadata
    // only and must not read a file that resolves outside the listed folder.
    let is_campaign = std::fs::symlink_metadata(&campaign_file)
        .map(|metadata| metadata.file_type().is_file())
        .unwrap_or(false);
    let campaign_name = if is_campaign {
        campaign_name_of(&campaign_file)
    } else {
        None
    };
    Ok(Some(CampaignDirEntry {
        name,
        is_campaign,
        campaign_name,
    }))
}

/// `meta.name` from a `campaign.json`, when the file parses and carries one.
fn campaign_name_of(campaign_file: &Path) -> Option<String> {
    let text = std::fs::read_to_string(campaign_file).ok()?;
    let parsed: serde_json::Value = serde_json::from_str(&text).ok()?;
    let name = parsed.get("meta")?.get("name")?.as_str()?;
    if name.is_empty() {
        None
    } else {
        Some(name.to_owned())
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use tempfile::TempDir;

    use super::{list_campaign_dir, CampaignDirEntry};
    use crate::error::CoreError;

    fn scan_root() -> (TempDir, PathBuf) {
        let temp = TempDir::new().expect("temp dir");
        let root = temp.path().canonicalize().expect("canonical temp dir");
        (temp, root)
    }

    fn seed_campaign(root: &Path, name: &str, campaign_json: &str) {
        let dir = root.join(name);
        fs::create_dir_all(&dir).expect("create campaign dir");
        fs::write(dir.join("campaign.json"), campaign_json).expect("seed campaign.json");
    }

    fn entry_by_name<'a>(entries: &'a [CampaignDirEntry], name: &str) -> &'a CampaignDirEntry {
        entries
            .iter()
            .find(|entry| entry.name == name)
            .unwrap_or_else(|| panic!("expected an entry named {name:?}"))
    }

    #[test]
    fn cd1_lists_only_real_subfolders_in_alphabetical_order() {
        let (_temp, root) = scan_root();
        fs::create_dir_all(root.join("zulu")).expect("dir zulu");
        fs::create_dir_all(root.join("alpha")).expect("dir alpha");
        fs::write(root.join("loose-file.txt"), "x").expect("stray file");
        fs::create_dir_all(root.join(".hidden")).expect("hidden dir");

        let entries = list_campaign_dir(&root).expect("list");

        let names: Vec<&str> = entries.iter().map(|entry| entry.name.as_str()).collect();
        expect_names(&names, &["alpha", "zulu"]);
    }

    #[test]
    fn cd2_marks_campaign_folders_and_carries_their_meta_name() {
        let (_temp, root) = scan_root();
        seed_campaign(
            &root,
            "barovia",
            r#"{"schemaVersion":1,"meta":{"id":"4b884bfa-3fe0-4024-a74a-8cc313e98d9f","name":"Barovia","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","appVersion":"0.1.0"}}"#,
        );

        let entries = list_campaign_dir(&root).expect("list");

        let barovia = entry_by_name(&entries, "barovia");
        expect_flags(barovia, true, Some("Barovia"));
    }

    #[test]
    fn cd3_a_broken_campaign_json_still_lists_as_a_campaign_without_a_name() {
        let (_temp, root) = scan_root();
        seed_campaign(&root, "corrupt", "{not json");
        seed_campaign(&root, "nameless", r#"{"schemaVersion":1}"#);

        let entries = list_campaign_dir(&root).expect("list");

        expect_flags(entry_by_name(&entries, "corrupt"), true, None);
        expect_flags(entry_by_name(&entries, "nameless"), true, None);
    }

    #[test]
    fn cd4_a_missing_or_non_folder_root_is_an_invalid_path() {
        let (_temp, root) = scan_root();
        let file = root.join("plain.txt");
        fs::write(&file, "x").expect("seed file");

        for bad in [root.join("nope"), file] {
            let error = list_campaign_dir(&bad).expect_err("expected a failure");
            assert!(
                matches!(error, CoreError::InvalidPath { .. }),
                "expected InvalidPath, got {error:?}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn cd5_symlinked_folders_are_never_offered() {
        let (_temp, root) = scan_root();
        let real = root.join("real");
        fs::create_dir_all(&real).expect("real dir");
        std::os::unix::fs::symlink(&real, root.join("linked")).expect("symlink");

        let entries = list_campaign_dir(&root).expect("list");

        let names: Vec<&str> = entries.iter().map(|entry| entry.name.as_str()).collect();
        expect_names(&names, &["real"]);
    }

    #[test]
    fn cd7_case_only_folder_name_ties_sort_deterministically() {
        let (_temp, root) = scan_root();
        fs::create_dir_all(root.join("zulu")).expect("dir zulu");
        fs::create_dir_all(root.join("alpha")).expect("dir alpha");
        fs::create_dir_all(root.join("Alpha")).expect("dir Alpha");

        let entries = list_campaign_dir(&root).expect("list");

        let names: Vec<&str> = entries.iter().map(|entry| entry.name.as_str()).collect();
        expect_names(&names, &["Alpha", "alpha", "zulu"]);
    }

    #[cfg(unix)]
    #[test]
    fn cd6_a_symlinked_campaign_json_is_not_read_or_offered_as_a_campaign() {
        let (_temp, root) = scan_root();
        let outside = root.join("outside.json");
        fs::write(
            &outside,
            r#"{"schemaVersion":1,"meta":{"name":"Outside Secret"}}"#,
        )
        .expect("outside campaign text");
        let folder = root.join("linked-file");
        fs::create_dir_all(&folder).expect("folder");
        std::os::unix::fs::symlink(&outside, folder.join("campaign.json")).expect("symlink");

        let entries = list_campaign_dir(&root).expect("list");

        let listed = entry_by_name(&entries, "linked-file");
        expect_flags(listed, false, None);
    }

    fn expect_names(actual: &[&str], expected: &[&str]) {
        assert_eq!(actual, expected, "entry order or membership differs");
    }

    fn expect_flags(entry: &CampaignDirEntry, is_campaign: bool, campaign_name: Option<&str>) {
        assert_eq!(entry.is_campaign, is_campaign, "isCampaign differs");
        assert_eq!(
            entry.campaign_name.as_deref(),
            campaign_name,
            "campaignName differs"
        );
    }
}
