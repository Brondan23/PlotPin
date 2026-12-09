//! Recovery evidence: `campaign.recovery-report.md` and corrupt-file preservation.
//!
//! INV-3: nothing is dropped without a named disposition. Every quarantine or
//! recovery event appends a section to one human-readable report. Corrupt live files
//! are copied to `campaign.json.corrupt-<ts>` and never deleted by PlotPin.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::atomic_write::CampaignPaths;
use crate::error::CoreError;
use crate::pipeline::Pipeline;
use crate::timestamp::rfc3339;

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
pub(crate) fn read_bak_meta(io: &Pipeline<'_>, paths: &CampaignPaths) -> Option<BakMeta> {
    let text = io.fs.read_to_string(&paths.bak_meta).ok()?;
    serde_json::from_str(&text).ok()
}

/// Append one dated section to the campaign's recovery report.
///
/// A report write is evidence, so a failure is surfaced instead of ignored: the
/// caller must not continue a recovery/rotation step that would drop data without
/// its disposition having been recorded.
pub(crate) fn append(
    io: &Pipeline<'_>,
    paths: &CampaignPaths,
    title: &str,
    lines: &[String],
) -> Result<(), CoreError> {
    let existing = if io.fs.exists(&paths.report) {
        io.fs
            .read_to_string(&paths.report)
            .map_err(|error| CoreError::io("read-recovery-report", &error))?
    } else {
        REPORT_HEADER.to_owned()
    };

    let mut report = existing;
    if !report.ends_with('\n') {
        report.push('\n');
    }
    report.push_str(&format!("\n## {} — {title}\n\n", rfc3339(io.now())));
    for line in lines {
        report.push_str("- ");
        report.push_str(line);
        report.push('\n');
    }

    io.fs
        .write_file(&paths.report, report.as_bytes())
        .map_err(|error| CoreError::io("write-recovery-report", &error))
}

/// Copy the live file to a unique `campaign.json.corrupt-<ts>` path, naming the
/// evidence in the recovery report first.
///
/// The report entry is appended before the copy (INV-3): a report failure aborts
/// before any bytes move, so an unnamed corrupt copy cannot appear. `describe`
/// receives the planned evidence path (`None` when no live file exists) and returns
/// the report lines for this event. The copy is kept even after a successful
/// restore: evidence is never deleted.
pub(crate) fn preserve_corrupt_live(
    io: &Pipeline<'_>,
    paths: &CampaignPaths,
    title: &str,
    describe: &dyn Fn(Option<&Path>) -> Vec<String>,
) -> Result<Option<PathBuf>, CoreError> {
    let corrupt = io
        .fs
        .exists(&paths.live)
        .then(|| unique_corrupt_path(io, paths));

    append(io, paths, title, &describe(corrupt.as_deref()))?;

    if let Some(corrupt) = &corrupt {
        if let Err(error) = io.fs.copy(&paths.live, corrupt) {
            let lines = vec![format!(
                "the evidence copy to {} failed: {error}",
                file_name(corrupt)
            )];
            // Best effort: the original copy error is the failure worth returning.
            let _ = append(io, paths, "Corrupt evidence not written", &lines);
            return Err(CoreError::io("preserve-corrupt-live", &error));
        }
    }

    Ok(corrupt)
}

/// Derive a collision-free corrupt-file path inside the campaign folder.
fn unique_corrupt_path(io: &Pipeline<'_>, paths: &CampaignPaths) -> PathBuf {
    let stamp = io.now().unix_timestamp();
    let base = paths.root.join(format!("campaign.json.corrupt-{stamp}"));
    if !io.fs.exists(&base) {
        return base;
    }

    for suffix in 1_u32.. {
        let candidate = paths
            .root
            .join(format!("campaign.json.corrupt-{stamp}-{suffix}"));
        if !io.fs.exists(&candidate) {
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

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use tempfile::TempDir;
    use time::{format_description::well_known::Rfc3339, OffsetDateTime};

    use super::{append, preserve_corrupt_live, read_bak_meta};
    use crate::atomic_write::CampaignPaths;
    use crate::fs_ops::StdFs;
    use crate::pipeline::Pipeline;
    use crate::test_support::{Op, ScriptedFs};

    fn describe_evidence(corrupt: Option<&std::path::Path>) -> Vec<String> {
        match corrupt {
            Some(path) => vec![format!("preserved as {}", super::file_name(path))],
            None => vec!["no live file to preserve".to_owned()],
        }
    }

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
        let io = Pipeline::new(fs, &now);

        append(
            &io,
            &paths,
            "Live file corrupt",
            &["preserved as x".to_owned()],
        )
        .expect("append");
        append(&io, &paths, "Orphans quarantined", &["pin p".to_owned()]).expect("append");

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
        let io = Pipeline::new(&StdFs, &now);

        let corrupt = preserve_corrupt_live(&io, &paths, "Live file corrupt", &describe_evidence)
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
        let io = Pipeline::new(&StdFs, &now);

        let first = preserve_corrupt_live(&io, &paths, "Live file corrupt", &describe_evidence)
            .expect("first")
            .expect("live");
        let second = preserve_corrupt_live(&io, &paths, "Live file corrupt", &describe_evidence)
            .expect("second")
            .expect("live");

        assert_ne!(first, second);
    }

    #[test]
    fn rr5_report_names_the_evidence_before_the_copy_runs() {
        let (_temp, _root, paths) = campaign_dir();
        fs::write(&paths.live, b"broken").expect("seed live");
        let now = || instant("2026-03-04T05:06:07Z");
        let scripted = ScriptedFs::new();
        let io = Pipeline::new(&scripted, &now);

        let corrupt = preserve_corrupt_live(&io, &paths, "Live file corrupt", &describe_evidence)
            .expect("preserve")
            .expect("live existed");

        let ops = scripted.recorded_ops();
        let report_write = ops
            .iter()
            .position(|op| *op == Op::WriteReport)
            .expect("report write recorded");
        let evidence_copy = ops
            .iter()
            .position(|op| *op == Op::CopyLiveToBak)
            .expect("evidence copy recorded");
        assert!(report_write < evidence_copy, "{ops:?}");

        let report = fs::read_to_string(&paths.report).expect("report");
        assert!(report.contains(&super::file_name(&corrupt)));
        assert_eq!(fs::read(&corrupt).expect("evidence"), b"broken");
    }

    #[test]
    fn rr6_a_report_failure_aborts_before_any_evidence_copy() {
        let (_temp, root, paths) = campaign_dir();
        fs::write(&paths.live, b"broken").expect("seed live");
        let now = || instant("2026-03-04T05:06:07Z");
        let scripted = ScriptedFs::new().failing(Op::WriteReport);
        let io = Pipeline::new(&scripted, &now);

        let result = preserve_corrupt_live(&io, &paths, "Live file corrupt", &describe_evidence);

        assert!(result.is_err());
        let corrupt_copies = fs::read_dir(&root)
            .expect("read dir")
            .filter_map(|entry| entry.ok())
            .filter(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("campaign.json.corrupt-")
            })
            .count();
        assert_eq!(corrupt_copies, 0, "no unnamed evidence may exist");
    }

    #[test]
    fn rr4_bak_meta_is_read_when_present_and_tolerated_when_torn() {
        let (_temp, _root, paths) = campaign_dir();
        fs::write(
            &paths.bak_meta,
            br#"{"rotatedAt":"2026-03-04T05:06:07Z","previousSize":12}"#,
        )
        .expect("meta");
        let now = || instant("2026-03-04T05:06:07Z");
        let io = Pipeline::new(&StdFs, &now);

        let meta = read_bak_meta(&io, &paths).expect("meta readable");
        assert_eq!(meta.rotated_at, "2026-03-04T05:06:07Z");
        assert_eq!(meta.previous_size, 12);

        fs::write(&paths.bak_meta, b"{torn").expect("torn meta");
        assert!(read_bak_meta(&io, &paths).is_none());
    }
}
