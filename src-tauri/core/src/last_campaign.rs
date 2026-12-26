//! Last-opened Campaign memory (application preference, not campaign data).
//!
//! A tiny JSON file in the app config directory remembers the folder of the last
//! Campaign the GM opened so startup can bypass the Campaign Chooser. It is
//! advisory: missing, unreadable-shape or malformed records read as "nothing
//! remembered" so the chooser still opens. Writes use the shared atomic commit so
//! a crash cannot leave a torn preference file.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::commit::{commit_bytes, FileCommitTarget};
use crate::error::CoreError;
use crate::fs_ops::StdFs;

const LAST_CAMPAIGN_FILE: &str = "last-campaign.json";
const LAST_CAMPAIGN_TMP: &str = "last-campaign.json.tmp";

#[derive(Debug, Serialize, Deserialize)]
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
pub fn remember_last_campaign(settings_dir: &Path, campaign_dir: &str) -> Result<(), CoreError> {
    if campaign_dir.trim().is_empty() {
        return Err(CoreError::invalid_path(
            "a Campaign folder is required to remember the last Campaign",
        ));
    }
    fs::create_dir_all(settings_dir)
        .map_err(|error| CoreError::io("create-settings-dir", &error))?;
    let mut json = serde_json::to_string(&LastCampaignRecord {
        campaign_dir: campaign_dir.to_owned(),
    })
    .map_err(|error| {
        CoreError::io(
            "serialize-last-campaign",
            &std::io::Error::other(error.to_string()),
        )
    })?;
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
    use std::path::PathBuf;

    use tempfile::TempDir;

    use super::{read_last_campaign, remember_last_campaign};
    use crate::error::CoreError;

    fn settings_dir() -> (TempDir, PathBuf) {
        let temp = TempDir::new().expect("temp dir");
        let dir = temp.path().join("settings");
        (temp, dir)
    }

    #[test]
    fn lc1_remember_creates_the_settings_dir_and_round_trips() {
        let (_temp, settings) = settings_dir();
        let campaign = "/home/gm/Campaigns/Curse of Strahd ✓";

        remember_last_campaign(&settings, campaign).expect("remember");

        expect_last(&settings, Some(campaign));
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
        let (_temp, settings) = settings_dir();
        remember_last_campaign(&settings, "/campaigns/first").expect("first");
        remember_last_campaign(&settings, "/campaigns/second").expect("second");

        expect_last(&settings, Some("/campaigns/second"));
        assert!(
            !settings.join("last-campaign.json.tmp").exists(),
            "tmp file must be renamed away"
        );
    }

    #[test]
    fn lc5_a_blank_folder_is_rejected_without_overwriting_the_previous_record() {
        let (_temp, settings) = settings_dir();
        remember_last_campaign(&settings, "/campaigns/first").expect("first");

        let error = remember_last_campaign(&settings, "  ").expect_err("blank folder");

        assert!(matches!(error, CoreError::InvalidPath { .. }));
        expect_last(&settings, Some("/campaigns/first"));
    }

    #[test]
    fn lc6_a_settings_path_that_is_not_a_folder_fails_as_io() {
        let (_temp, settings) = settings_dir();
        fs::write(&settings, "plain file").expect("seed file");

        let error = remember_last_campaign(&settings, "/campaigns/first").expect_err("not a dir");

        assert!(matches!(error, CoreError::IoFailure { .. }));
        assert_eq!(
            fs::read_to_string(&settings).expect("file stays"),
            "plain file"
        );
    }

    fn expect_last(settings: &std::path::Path, expected: Option<&str>) {
        let actual = read_last_campaign(settings).expect("read preference");
        assert_eq!(actual.as_deref(), expected);
    }
}
