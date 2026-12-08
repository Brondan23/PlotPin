//! Recovery evidence: `campaign.recovery-report.md` and corrupt-file preservation.
//!
//! INV-3: nothing is dropped without a named disposition. Every quarantine or
//! recovery event appends a section to one human-readable report. Corrupt live files
//! are copied to `campaign.json.corrupt-<ts>` and never deleted by PlotPin.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

use crate::atomic_write::CampaignPaths;
use crate::error::CoreError;
use crate::fs_ops::FsOps;

const REPORT_HEADER: &str = "# PlotPin recovery report\n\n";

/// Contents of `campaign.json.bak.meta` (`{ rotatedAt, previousSize }`).
///
/// The file is advisory: a torn or absent meta degrades the Recovery Mode summary,
/// never the payload (persistence design §4).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BakMeta {
    pub(crate) rotated_at: String,
    pub(crate) previous_size: u64,
}

/// Read the rotation metadata, or `None` when it is absent or unusable.
pub(crate) fn read_bak_meta(fs: &dyn FsOps, paths: &CampaignPaths) -> Option<BakMeta> {
    let text = fs.read_to_string(&paths.bak_meta).ok()?;
    serde_json::from_str(&text).ok()
}

/// Append one dated section to the campaign's recovery report.
///
/// A report write is evidence, so a failure is surfaced instead of ignored: the
/// caller must not continue a recovery/rotation step that would drop data without
/// its disposition having been recorded.
pub(crate) fn append(
    fs: &dyn FsOps,
    paths: &CampaignPaths,
    now: &dyn Fn() -> OffsetDateTime,
    title: &str,
    lines: &[String],
) -> Result<(), CoreError> {
    let existing = if fs.exists(&paths.report) {
        fs.read_to_string(&paths.report)
            .map_err(|error| CoreError::io("read-recovery-report", &error))?
    } else {
        REPORT_HEADER.to_owned()
    };

    let mut report = existing;
    if !report.ends_with('\n') {
        report.push('\n');
    }
    report.push_str(&format!("\n## {} — {title}\n\n", rfc3339(now())));
    for line in lines {
        report.push_str("- ");
        report.push_str(line);
        report.push('\n');
    }

    fs.write_file(&paths.report, report.as_bytes())
        .map_err(|error| CoreError::io("write-recovery-report", &error))
}

/// Copy the live file to a unique `campaign.json.corrupt-<ts>` path.
///
/// Returns the absolute path so callers can report the evidence file. The copy is
/// kept even after a successful restore: evidence is never deleted.
pub(crate) fn preserve_corrupt_live(
    fs: &dyn FsOps,
    paths: &CampaignPaths,
    now: &dyn Fn() -> OffsetDateTime,
) -> Result<Option<PathBuf>, CoreError> {
    if !fs.exists(&paths.live) {
        return Ok(None);
    }

    let corrupt = unique_corrupt_path(fs, paths, now);
    fs.copy(&paths.live, &corrupt)
        .map_err(|error| CoreError::io("preserve-corrupt-live", &error))?;
    Ok(Some(corrupt))
}

/// Derive a collision-free corrupt-file path inside the campaign folder.
fn unique_corrupt_path(
    fs: &dyn FsOps,
    paths: &CampaignPaths,
    now: &dyn Fn() -> OffsetDateTime,
) -> PathBuf {
    let stamp = now().unix_timestamp();
    let base = paths.root.join(format!("campaign.json.corrupt-{stamp}"));
    if !fs.exists(&base) {
        return base;
    }

    for suffix in 1_u32.. {
        let candidate = paths
            .root
            .join(format!("campaign.json.corrupt-{stamp}-{suffix}"));
        if !fs.exists(&candidate) {
            return candidate;
        }
    }
    unreachable!("the corrupt-name suffix space is unbounded")
}

/// File name for display and report purposes.
pub(crate) fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string())
}

fn rfc3339(instant: OffsetDateTime) -> String {
    instant
        .format(&Rfc3339)
        .unwrap_or_else(|_| instant.to_string())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use tempfile::TempDir;
    use time::{format_description::well_known::Rfc3339, OffsetDateTime};

    use super::{append, preserve_corrupt_live, read_bak_meta};
    use crate::atomic_write::CampaignPaths;
    use crate::fs_ops::StdFs;

    fn campaign_dir() -> (TempDir, PathBuf, CampaignPaths) {
        let temp = TempDir::new().expect("temp dir");
        let root = temp.path().canonicalize().expect("canonical temp dir");
        let paths = CampaignPaths::for_dir(&root).expect("paths");
        (temp, root, paths)
    }

    fn instant(text: &str) -> OffsetDateTime {
        OffsetDateTime::parse(text, &Rfc3339).expect("instant")
    }

    #[test]
    fn rr1_appends_sections_to_a_single_report() {
        let (_temp, _root, paths) = campaign_dir();
        let fs = &StdFs;
        let now = || instant("2026-03-04T05:06:07Z");

        append(
            fs,
            &paths,
            &now,
            "Live file corrupt",
            &["preserved as x".to_owned()],
        )
        .expect("append");
        append(
            fs,
            &paths,
            &now,
            "Orphans quarantined",
            &["pin p".to_owned()],
        )
        .expect("append");

        let report = fs::read_to_string(&paths.report).expect("report");
        assert!(report.starts_with("# PlotPin recovery report"));
        assert!(report.contains("Live file corrupt"));
        assert!(report.contains("Orphans quarantined"));
        assert_eq!(report.matches("## ").count(), 2);
    }

    #[test]
    fn rr2_corrupt_copy_is_preserved_without_deleting_the_live_file() {
        let (_temp, root, paths) = campaign_dir();
        fs::write(&paths.live, b"broken").expect("seed live");
        let now = || instant("2026-03-04T05:06:07Z");

        let corrupt = preserve_corrupt_live(&StdFs, &paths, &now)
            .expect("preserve")
            .expect("live existed");

        assert_eq!(fs::read(&corrupt).unwrap(), b"broken");
        assert!(paths.live.exists());
        assert!(corrupt
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("campaign.json.corrupt-"));
        assert_eq!(&root, corrupt.parent().expect("parent"));
    }

    #[test]
    fn rr3_corrupt_copy_names_never_collide_within_one_second() {
        let (_temp, _root, paths) = campaign_dir();
        fs::write(&paths.live, b"broken").expect("seed live");
        let now = || instant("2026-03-04T05:06:07Z");

        let first = preserve_corrupt_live(&StdFs, &paths, &now)
            .expect("first")
            .expect("live");
        let second = preserve_corrupt_live(&StdFs, &paths, &now)
            .expect("second")
            .expect("live");

        assert_ne!(first, second);
    }

    #[test]
    fn rr4_bak_meta_is_read_when_present_and_tolerated_when_torn() {
        let (_temp, _root, paths) = campaign_dir();
        fs::write(
            &paths.bak_meta,
            br#"{"rotatedAt":"2026-03-04T05:06:07Z","previousSize":12}"#,
        )
        .expect("meta");

        let meta = read_bak_meta(&StdFs, &paths).expect("meta readable");
        assert_eq!(meta.rotated_at, "2026-03-04T05:06:07Z");
        assert_eq!(meta.previous_size, 12);

        fs::write(&paths.bak_meta, b"{torn").expect("torn meta");
        assert!(read_bak_meta(&StdFs, &paths).is_none());
    }
}
