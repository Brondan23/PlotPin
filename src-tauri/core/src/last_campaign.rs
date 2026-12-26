//! Last-opened Campaign memory (application preference, not campaign data).
//!
//! A tiny JSON file in the app config directory remembers the folder of the last
//! Campaign the GM opened so startup can bypass the Campaign Chooser. It is
//! advisory: missing, unreadable-shape or malformed records read as "nothing
//! remembered" so the chooser still opens. Writes use the shared atomic commit so
//! a crash cannot leave a torn preference file.

use std::fs;
use std::path::Path;

use serde::Deserialize;

use crate::commit::{commit_bytes, FileCommitTarget};
use crate::error::CoreError;
use crate::fs_ops::StdFs;

const LAST_CAMPAIGN_FILE: &str = "last-campaign.json";
const LAST_CAMPAIGN_TMP: &str = "last-campaign.json.tmp";

#[derive(Debug, Deserialize)]
struct LastCampaignRecord {
    #[serde(rename = "campaignDir")]
    campaign_dir: String,
}

/// Read the remembered Campaign folder from `settings_dir`.
///
/// A missing file or malformed record returns `Ok(None)`: a bad preference must
/// never block startup or surface a recovery screen.
pub fn read_last_campaign(settings_dir: &Path) -> Result<Option<String>, CoreError> {
    let path = settings_dir.join(LAST_CAMPAIGN_FILE);
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(CoreError::io("read-last-campaign", &error)),
    };
    let Ok(record) = serde_json::from_str::<LastCampaignRecord>(&text) else {
        return Ok(None);
    };
    if record.campaign_dir.trim().is_empty() {
        return Ok(None);
    }
    Ok(Some(record.campaign_dir))
}

/// Atomically remember `campaign_dir` as the last opened Campaign folder.
///
/// The folder must exist and be a directory before it is remembered, matching the
/// IPC boundary's validation of `dir` and the Campaign load pipeline.
pub fn remember_last_campaign(settings_dir: &Path, campaign_dir: &str) -> Result<(), CoreError> {
    if campaign_dir.trim().is_empty() || !Path::new(campaign_dir).is_dir() {
        return Err(CoreError::invalid_path(format!(
            "Campaign folder is not usable: {campaign_dir}"
        )));
    }
    fs::create_dir_all(settings_dir)
        .map_err(|error| CoreError::io("create-settings-dir", &error))?;
    let mut json = serde_json::json!({ "campaignDir": campaign_dir }).to_string();
    json.push('\n');
    let target = FileCommitTarget::new(
        settings_dir,
        &settings_dir.join(LAST_CAMPAIGN_FILE),
        &settings_dir.join(LAST_CAMPAIGN_TMP),
    );
    commit_bytes(&StdFs, &target, json.as_bytes(), || Ok(()))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use tempfile::TempDir;

    use super::{read_last_campaign, remember_last_campaign};
    use crate::error::CoreError;

    fn settings_dir() -> (TempDir, PathBuf) {
        let temp = TempDir::new().expect("temp dir");
        let dir = temp.path().join("settings");
        (temp, dir)
    }

    fn campaign_dir(temp: &TempDir, name: &str) -> String {
        let dir = temp.path().join(name);
        fs::create_dir_all(&dir).expect("create campaign dir");
        dir.to_string_lossy().into_owned()
    }

    #[test]
    fn lc1_remember_creates_the_settings_dir_and_round_trips() {
        let (temp, settings) = settings_dir();
        let campaign = campaign_dir(&temp, "Curse of Strahd ✓");

        remember_last_campaign(&settings, &campaign).expect("remember");

        expect_last(&settings, Some(campaign.as_str()));
    }

    #[test]
    fn lc2_a_missing_preference_reads_as_none() {
        let (_temp, settings) = settings_dir();

        expect_last(&settings, None);
    }

    #[test]
    fn lc3_malformed_or_blank_preferences_read_as_none() {
        let (_temp, settings) = settings_dir();
        fs::create_dir_all(&settings).expect("create settings dir");

        for text in [
            "{not json",
            "{}",
            r#"{"campaignDir": ""}"#,
            r#"{"campaignDir": "   "}"#,
            r#"{"campaignDir": 7}"#,
        ] {
            fs::write(settings.join("last-campaign.json"), text).expect("seed preference");
            expect_last(&settings, None);
        }
    }

    #[test]
    fn lc4_remembering_again_replaces_the_previous_folder_and_leaves_no_tmp() {
        let (temp, settings) = settings_dir();
        let first = campaign_dir(&temp, "first");
        let second = campaign_dir(&temp, "second");

        remember_last_campaign(&settings, &first).expect("first");
        remember_last_campaign(&settings, &second).expect("second");

        expect_last(&settings, Some(second.as_str()));
        assert!(
            !settings.join("last-campaign.json.tmp").exists(),
            "tmp file must be renamed away"
        );
    }

    #[test]
    fn lc5_a_blank_folder_is_rejected_without_overwriting_the_previous_record() {
        let (temp, settings) = settings_dir();
        let first = campaign_dir(&temp, "first");
        remember_last_campaign(&settings, &first).expect("first");

        let error = remember_last_campaign(&settings, "  ").expect_err("blank folder");

        assert!(matches!(error, CoreError::InvalidPath { .. }));
        expect_last(&settings, Some(first.as_str()));
    }

    #[test]
    fn lc6_a_settings_path_that_is_not_a_folder_fails_as_io() {
        let (temp, settings) = settings_dir();
        let campaign = campaign_dir(&temp, "first");
        fs::write(&settings, "plain file").expect("seed file");

        let error = remember_last_campaign(&settings, &campaign).expect_err("not a dir");

        assert!(matches!(error, CoreError::IoFailure { .. }));
        assert_eq!(
            fs::read_to_string(&settings).expect("file stays"),
            "plain file"
        );
    }

    #[test]
    fn lc7_a_missing_or_file_campaign_path_is_rejected_without_overwriting() {
        let (temp, settings) = settings_dir();
        let first = campaign_dir(&temp, "first");
        let plain_file = temp.path().join("plain.txt");
        fs::write(&plain_file, "x").expect("seed file");
        remember_last_campaign(&settings, &first).expect("first");

        for bad in [temp.path().join("missing"), plain_file] {
            let bad = bad.to_string_lossy().into_owned();
            let error = remember_last_campaign(&settings, &bad).expect_err("not a folder");
            assert!(matches!(error, CoreError::InvalidPath { .. }));
            expect_last(&settings, Some(first.as_str()));
        }
    }

    #[test]
    fn lc8_an_unreadable_preference_fails_as_io() {
        let (_temp, settings) = settings_dir();
        fs::create_dir_all(settings.join("last-campaign.json")).expect("preference directory");

        let error = read_last_campaign(&settings).expect_err("directory is not a preference file");

        assert!(matches!(error, CoreError::IoFailure { .. }));
    }

    fn expect_last(settings: &Path, expected: Option<&str>) {
        let actual = read_last_campaign(settings).expect("read preference");
        assert_eq!(actual.as_deref(), expected);
    }
}
