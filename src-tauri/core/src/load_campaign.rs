//! Campaign load, recovery fallback and backup restore (Tech Spec v1.1 §4.3/§5.2).
//!
//! The load pipeline owns file-level validity: parse, frozen JSON Schema, asset-path
//! containment, and the referential-integrity classification that decides between
//! quarantine-and-continue and fallback (§5.1). It never boots an empty Campaign over
//! existing files and never writes the live file just to make a load succeed.
//!
//! Outcomes are explicit: [`LoadOutcome::Loaded`], [`LoadOutcome::Recoverable`] (a
//! fully validated `.bak` is offered) or [`LoadOutcome::SafeMode`] (nothing valid
//! remains; the raw live text is handed back read-only). Every recovery event appends
//! its disposition to `campaign.recovery-report.md` before the outcome is returned
//! (INV-3).

use std::path::Path;

use serde::Serialize;
use serde_json::Value;
use time::OffsetDateTime;

use crate::atomic_write::CampaignPaths;
use crate::commit::commit_bytes;
use crate::error::CoreError;
use crate::fs_ops::{FsOps, StdFs};
use crate::integrity::{self, IntegrityIssue};
use crate::lock::{inspect_lock_with, LockStatus};
use crate::pipeline::{CampaignWorkspace, Pipeline};
use crate::recovery_report::{self, BakMeta};
use crate::timestamp::rfc3339;
use crate::validation::assess_candidate;

/// The loader's classification of one candidate file.
enum Candidate {
    /// The document is valid as-is; the original text is preserved.
    Clean(String),
    /// Dangling references were removed; the sanitized text replaces the document.
    Quarantined { json: String, warnings: Vec<String> },
    /// The document cannot be hydrated; the message says why.
    Failed(String),
}

/// Why a load stopped: the live failure plus the backup failure, when any.
struct LoadFailure {
    live_error: String,
    bak_error: Option<String>,
    raw_live: Option<String>,
}

/// Result of the load pipeline.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LoadOutcome {
    /// The live file is valid (possibly after quarantine).
    #[serde(rename_all = "camelCase")]
    Loaded {
        /// Sanitized campaign JSON text for the domain loader.
        json: String,
        /// One line per quarantine/recovery event, for the status surface.
        warnings: Vec<String>,
        /// Lock state observed during load; load never acquires or deletes it.
        lock: LockStatus,
    },
    /// The live file failed; a fully validated backup is available.
    #[serde(rename_all = "camelCase")]
    Recoverable {
        /// Why the live file failed.
        live_error: String,
        /// Sanitized JSON text read from `campaign.json.bak`.
        bak_json: String,
        /// `rotatedAt` from `.bak.meta` when readable (Recovery Mode summary).
        bak_rotated_at: Option<String>,
        /// Quarantine events applied to the backup, if any.
        warnings: Vec<String>,
        lock: LockStatus,
    },
    /// Neither live nor backup can be loaded. Nothing is written.
    #[serde(rename_all = "camelCase")]
    SafeMode {
        /// Why the live file failed.
        live_error: String,
        /// Why the backup was rejected, when a backup existed.
        bak_error: Option<String>,
        /// Raw live text for the read-only repair view, when it could be read.
        raw_live: Option<String>,
        lock: LockStatus,
    },
}

/// Proof that `campaign.json.bak` was restored over the live file.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreReceipt {
    /// RFC 3339 instant of the restore commit.
    restored_at: String,
    /// Preserved corrupt live file name, when a live file existed.
    corrupt_file: Option<String>,
}

/// Load the campaign in `dir`, falling back to `.bak` and then Safe Mode.
pub fn load_campaign(dir: &Path) -> Result<LoadOutcome, CoreError> {
    load_with(dir, &StdFs, &OffsetDateTime::now_utc)
}

/// Restore the validated `.bak` over `campaign.json`.
///
/// The previous live file is copied to `campaign.json.corrupt-<ts>` first, the report
/// records the event, and the restore commits through the same tmp/fsync/rename path
/// as a save. Evidence is never deleted.
pub fn restore_backup(dir: &Path) -> Result<RestoreReceipt, CoreError> {
    restore_backup_with(dir, &StdFs, &OffsetDateTime::now_utc)
}

/// Load with injected filesystem and clock.
pub(crate) fn load_with(
    dir: &Path,
    fs: &dyn FsOps,
    now: &dyn Fn() -> OffsetDateTime,
) -> Result<LoadOutcome, CoreError> {
    let pipeline = Pipeline::new(fs, now);
    let paths = CampaignPaths::for_dir(dir)?;
    let workspace = CampaignWorkspace::new(&pipeline, &paths);
    let lock = inspect_lock_with(dir, workspace.fs, workspace.clock)?;

    if workspace.fs.exists(&paths.tmp) {
        recovery_report::append(
            &workspace,
            "Stray temporary file",
            &[
                "campaign.json.tmp was left by an interrupted save; it is ignored and \
                 removed before the next save."
                    .to_owned(),
            ],
        )?;
    }

    let (live_text, live_read_error) = if workspace.fs.exists(&paths.live) {
        match workspace.fs.read_to_string(&paths.live) {
            Ok(text) => (Some(text), None),
            Err(error) => (
                None,
                Some(format!("campaign.json could not be read: {error}")),
            ),
        }
    } else {
        (None, None)
    };

    let live = match live_read_error {
        Some(error) => Candidate::Failed(error),
        None => match &live_text {
            Some(text) => classify_candidate(&paths.root, text)?,
            None => Candidate::Failed("campaign.json not found".to_owned()),
        },
    };

    match live {
        Candidate::Clean(json) => Ok(LoadOutcome::Loaded {
            json,
            warnings: Vec::new(),
            lock,
        }),
        Candidate::Quarantined { json, warnings } => {
            recovery_report::append(
                &workspace,
                "Orphaned references quarantined (Live file)",
                &warnings,
            )?;
            Ok(LoadOutcome::Loaded {
                json,
                warnings,
                lock,
            })
        }
        Candidate::Failed(live_error) => recover_from_backup(
            &workspace,
            LoadFailure {
                live_error,
                bak_error: None,
                raw_live: live_text,
            },
            lock,
        ),
    }
}

/// Try the backup after a live failure, or stop in Safe Mode.
fn recover_from_backup(
    workspace: &CampaignWorkspace<'_>,
    mut failure: LoadFailure,
    lock: LockStatus,
) -> Result<LoadOutcome, CoreError> {
    let paths = workspace.paths;
    let bak_text = if workspace.fs.exists(&paths.bak) {
        match workspace.fs.read_to_string(&paths.bak) {
            Ok(text) => Some(text),
            Err(error) => {
                failure.bak_error = Some(format!("campaign.json.bak could not be read: {error}"));
                return safe_mode(workspace, failure, lock);
            }
        }
    } else {
        None
    };

    let Some(text) = bak_text else {
        return safe_mode(workspace, failure, lock);
    };

    match classify_candidate(&paths.root, &text)? {
        Candidate::Clean(json) => {
            let meta = recovery_report::read_bak_meta(workspace);
            append_recovery(workspace, &failure.live_error, meta.as_ref())?;
            Ok(LoadOutcome::Recoverable {
                live_error: failure.live_error,
                bak_json: json,
                bak_rotated_at: meta.map(|meta| meta.rotated_at),
                warnings: Vec::new(),
                lock,
            })
        }
        Candidate::Quarantined { json, warnings } => {
            recovery_report::append(
                workspace,
                "Orphaned references quarantined (Backup)",
                &warnings,
            )?;
            let meta = recovery_report::read_bak_meta(workspace);
            append_recovery(workspace, &failure.live_error, meta.as_ref())?;
            Ok(LoadOutcome::Recoverable {
                live_error: failure.live_error,
                bak_json: json,
                bak_rotated_at: meta.map(|meta| meta.rotated_at),
                warnings,
                lock,
            })
        }
        Candidate::Failed(bak_error) => {
            failure.bak_error = Some(bak_error);
            safe_mode(workspace, failure, lock)
        }
    }
}

/// Record the hard stop and hand back the raw live text for read-only repair.
fn safe_mode(
    workspace: &CampaignWorkspace<'_>,
    failure: LoadFailure,
    lock: LockStatus,
) -> Result<LoadOutcome, CoreError> {
    let mut lines = vec![format!("Live file: {}", failure.live_error)];
    if let Some(error) = &failure.bak_error {
        lines.push(format!("Backup: {error}"));
    }
    lines.push("Safe Mode is read-only; no file was written.".to_owned());
    recovery_report::append(workspace, "Safe Mode", &lines)?;

    Ok(LoadOutcome::SafeMode {
        live_error: failure.live_error,
        bak_error: failure.bak_error,
        raw_live: failure.raw_live,
        lock,
    })
}

/// Restore `.bak`, with injected filesystem and clock.
pub(crate) fn restore_backup_with(
    dir: &Path,
    fs: &dyn FsOps,
    now: &dyn Fn() -> OffsetDateTime,
) -> Result<RestoreReceipt, CoreError> {
    let pipeline = Pipeline::new(fs, now);
    let paths = CampaignPaths::for_dir(dir)?;
    let workspace = CampaignWorkspace::new(&pipeline, &paths);
    if !workspace.fs.exists(&paths.bak) {
        return Err(CoreError::schema_rejected(
            "cannot restore: campaign.json.bak does not exist",
        ));
    }

    let bak_text = workspace
        .fs
        .read_to_string(&paths.bak)
        .map_err(|error| CoreError::io("read-backup", &error))?;

    let (restored_text, warnings) = match classify_candidate(&paths.root, &bak_text)? {
        Candidate::Clean(text) => (text, Vec::new()),
        Candidate::Quarantined { json, warnings } => (json, warnings),
        Candidate::Failed(error) => {
            return Err(CoreError::schema_rejected(format!(
                "cannot restore: backup is invalid: {error}"
            )));
        }
    };

    // Preserve evidence inside the commit hook: the tmp file is already durable, the
    // report names the planned evidence, and only then does the rename commit the
    // backup. The hook owns wording; the commit owns tmp/rename/fsync.
    let corrupt = commit_bytes(
        workspace.fs,
        &paths.commit_target(),
        restored_text.as_bytes(),
        || {
            recovery_report::preserve_corrupt_live(
                &workspace,
                "Backup restore started",
                &|corrupt| restore_report_lines(&warnings, corrupt),
            )
        },
    )?;
    let corrupt_file = corrupt.as_deref().map(recovery_report::file_name);

    recovery_report::append(
        &workspace,
        "Backup restored",
        &["campaign.json now matches campaign.json.bak.".to_owned()],
    )?;

    Ok(RestoreReceipt {
        restored_at: rfc3339(workspace.now()),
        corrupt_file,
    })
}

/// Report lines for a restore: what replaces what, one line per backup-quarantine
/// warning, and the evidence path when the previous live file is preserved.
fn restore_report_lines(warnings: &[String], corrupt: Option<&Path>) -> Vec<String> {
    let mut lines = vec!["campaign.json will be replaced by campaign.json.bak.".to_owned()];
    lines.extend(
        warnings
            .iter()
            .map(|warning| format!("Backup quarantine: {warning}")),
    );
    if let Some(path) = corrupt {
        lines.push(format!(
            "Previous live file will be preserved as {}.",
            recovery_report::file_name(path)
        ));
    }
    lines
}

/// Classify one candidate file: assess it through the shared hydratability rule, then
/// split the outcome into clean (original text preserved), quarantined (repaired text
/// plus a disposition line per finding) or failed (not hydratable).
fn classify_candidate(root: &Path, text: &str) -> Result<Candidate, CoreError> {
    let candidate = match assess_candidate(root, text) {
        Ok(candidate) => candidate,
        Err(error) => return Ok(Candidate::Failed(error.to_string())),
    };

    if integrity::has_hard_failure(&candidate.issues) {
        return Ok(Candidate::Failed(describe_issues(
            "campaign.json cannot be hydrated",
            &candidate.issues,
        )));
    }
    if candidate.issues.is_empty() {
        return Ok(Candidate::Clean(text.to_owned()));
    }
    quarantined_candidate(&candidate.document, &candidate.issues)
}

/// Render a quarantined document and its per-finding disposition lines.
fn quarantined_candidate(
    document: &Value,
    issues: &[IntegrityIssue],
) -> Result<Candidate, CoreError> {
    Ok(Candidate::Quarantined {
        json: serialize_quarantined_document(document)?,
        warnings: describe_dispositions(issues),
    })
}

/// Serialize a document after quarantine, keeping its human-readable formatting.
/// Values and key order survive (`preserve_order`); only the formatting of the
/// repaired document normalizes.
fn serialize_quarantined_document(document: &Value) -> Result<String, CoreError> {
    let json = serde_json::to_string_pretty(document).map_err(|error| {
        CoreError::io(
            "serialize-sanitized",
            &std::io::Error::other(error.to_string()),
        )
    })?;
    Ok(format!("{json}\n"))
}

fn describe_issues(prefix: &str, issues: &[IntegrityIssue]) -> String {
    let details = issues
        .iter()
        .map(|issue| format!("{} ({}): {}", issue.path, issue.rule, issue.message))
        .collect::<Vec<_>>()
        .join(" | ");
    format!("{prefix}: {details}")
}

fn describe_dispositions(issues: &[IntegrityIssue]) -> Vec<String> {
    issues
        .iter()
        .map(|issue| {
            format!(
                "{} ({}) — {}; disposition: {}",
                issue.path, issue.rule, issue.message, issue.disposition
            )
        })
        .collect()
}

fn append_recovery(
    workspace: &CampaignWorkspace<'_>,
    live_error: &str,
    meta: Option<&BakMeta>,
) -> Result<(), CoreError> {
    let mut lines = vec![format!("Live file: {live_error}")];
    match meta {
        Some(meta) => lines.push(format!("Backup rotated at {}.", meta.rotated_at)),
        None => lines.push("Backup rotation time is unknown (.bak.meta missing).".to_owned()),
    }
    lines.push("Recovery Mode offered the backup; nothing was written yet.".to_owned());
    recovery_report::append(workspace, "Recovery Mode", &lines)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use serde_json::Value;
    use tempfile::TempDir;
    use time::{format_description::well_known::Rfc3339, OffsetDateTime};

    use super::{load_with, restore_backup_with, LoadOutcome};
    use crate::fs_ops::StdFs;
    use crate::test_support::{minimal_document, Op, ScriptedFs};

    fn campaign_dir() -> (TempDir, PathBuf) {
        let temp = TempDir::new().expect("temp dir");
        let root = temp.path().canonicalize().expect("canonical temp dir");
        (temp, root)
    }

    fn instant(text: &str) -> OffsetDateTime {
        OffsetDateTime::parse(text, &Rfc3339).expect("instant")
    }

    fn clock() -> impl Fn() -> OffsetDateTime {
        || instant("2026-03-04T05:06:07Z")
    }

    fn seed(root: &Path, name: &str, text: &str) {
        fs::write(root.join(name), text).expect("seed file");
    }

    fn read(root: &Path, name: &str) -> Option<String> {
        fs::read_to_string(root.join(name)).ok()
    }

    fn load(root: &Path) -> LoadOutcome {
        load_with(root, &StdFs, &clock()).expect("load")
    }

    #[test]
    fn ld1_clean_load_returns_the_live_text_unchanged() {
        let (_temp, root) = campaign_dir();
        let text = minimal_document();
        seed(&root, "campaign.json", &text);

        match load(&root) {
            LoadOutcome::Loaded {
                json,
                warnings,
                lock,
            } => {
                assert_eq!(json, text);
                assert!(warnings.is_empty());
                assert!(matches!(lock, crate::lock::LockStatus::None));
            }
            other => panic!("expected Loaded, got {other:?}"),
        }
        assert_eq!(read(&root, "campaign.recovery-report.md"), None);
    }

    #[test]
    fn ld2_corrupt_live_with_valid_bak_is_recoverable() {
        let (_temp, root) = campaign_dir();
        let bak = minimal_document();
        seed(&root, "campaign.json", "{truncated");
        seed(&root, "campaign.json.bak", &bak);
        seed_with_meta(&root, "2026-03-04T05:00:00Z", bak.len() as u64);

        match load(&root) {
            LoadOutcome::Recoverable {
                live_error,
                bak_json,
                bak_rotated_at,
                ..
            } => {
                assert!(live_error.contains("could not be parsed"));
                assert_eq!(bak_json, bak);
                assert_eq!(bak_rotated_at.as_deref(), Some("2026-03-04T05:00:00Z"));
            }
            other => panic!("expected Recoverable, got {other:?}"),
        }

        let report = read(&root, "campaign.recovery-report.md").expect("report");
        assert!(report.contains("Recovery Mode"));
        assert!(report.contains("2026-03-04T05:00:00Z"));
        assert_eq!(read(&root, "campaign.json").as_deref(), Some("{truncated"));
    }

    #[test]
    fn ld3_both_files_invalid_enters_safe_mode_without_writing() {
        let (_temp, root) = campaign_dir();
        seed(&root, "campaign.json", "{truncated");
        seed(&root, "campaign.json.bak", "also broken");

        match load(&root) {
            LoadOutcome::SafeMode {
                live_error,
                bak_error,
                raw_live,
                ..
            } => {
                assert!(live_error.contains("could not be parsed"));
                assert!(bak_error.is_some());
                assert_eq!(raw_live.as_deref(), Some("{truncated"));
            }
            other => panic!("expected SafeMode, got {other:?}"),
        }

        assert_eq!(read(&root, "campaign.json").as_deref(), Some("{truncated"));
        assert_eq!(
            read(&root, "campaign.json.bak").as_deref(),
            Some("also broken")
        );
        assert!(read(&root, "campaign.recovery-report.md")
            .expect("report")
            .contains("Safe Mode"));
    }

    #[test]
    fn ld4_orphans_are_quarantined_and_reported() {
        let (_temp, root) = campaign_dir();
        let mut value: Value = serde_json::from_str(&minimal_document()).expect("document");
        value["markers"][0]["panelIds"] =
            serde_json::json!(["00000000-0000-4000-8000-000000000000"]);
        let text = serde_json::to_string(&value).expect("json");
        seed(&root, "campaign.json", &text);

        let json = match load(&root) {
            LoadOutcome::Loaded { json, warnings, .. } => {
                assert_eq!(warnings.len(), 1);
                assert!(warnings[0].contains("orphan-marker-panel"));
                json
            }
            other => panic!("expected Loaded, got {other:?}"),
        };

        let sanitized: Value = serde_json::from_str(&json).expect("sanitized json");
        assert_eq!(sanitized["markers"][0]["panelIds"], serde_json::json!([]));
        let report = read(&root, "campaign.recovery-report.md").expect("report");
        assert!(report.contains("Orphaned references quarantined"));
        assert!(report.contains("disposition: dangling panel reference removed"));
        assert_eq!(read(&root, "campaign.json").as_deref(), Some(text.as_str()));
    }

    #[test]
    fn ld5_duplicate_ids_are_a_hard_failure_and_fall_back() {
        let (_temp, root) = campaign_dir();
        let bak = minimal_document();
        seed(&root, "campaign.json.bak", &bak);
        let mut value: Value = serde_json::from_str(&minimal_document()).expect("document");
        value["markers"][0]["id"] = value["maps"][0]["id"].clone();
        seed(
            &root,
            "campaign.json",
            &serde_json::to_string(&value).expect("json"),
        );

        match load(&root) {
            LoadOutcome::Recoverable { live_error, .. } => {
                assert!(live_error.contains("duplicate-id"));
            }
            other => panic!("expected Recoverable, got {other:?}"),
        }
    }

    #[test]
    fn ld6_missing_live_with_backup_is_recoverable() {
        let (_temp, root) = campaign_dir();
        let bak = minimal_document();
        seed(&root, "campaign.json.bak", &bak);

        match load(&root) {
            LoadOutcome::Recoverable { live_error, .. } => {
                assert!(live_error.contains("not found"));
            }
            other => panic!("expected Recoverable, got {other:?}"),
        }
    }

    #[test]
    fn ld7_missing_live_and_backup_enters_safe_mode() {
        let (_temp, root) = campaign_dir();
        match load(&root) {
            LoadOutcome::SafeMode {
                live_error,
                raw_live,
                ..
            } => {
                assert!(live_error.contains("not found"));
                assert!(raw_live.is_none());
            }
            other => panic!("expected SafeMode, got {other:?}"),
        }
    }

    #[test]
    fn ld8_stale_lock_is_reported_as_a_candidate() {
        let (_temp, root) = campaign_dir();
        seed(&root, "campaign.json", &minimal_document());
        seed(
            &root,
            "campaign.lock",
            r#"{"host":"old","pid":1,"started_at":"2020-01-01T00:00:00Z","last_heartbeat":"2020-01-01T00:00:00Z","token":"t"}"#,
        );

        match load(&root) {
            LoadOutcome::Loaded { lock, .. } => match lock {
                crate::lock::LockStatus::Stale { token, .. } => assert_eq!(token, "t"),
                other => panic!("expected Stale, got {other:?}"),
            },
            other => panic!("expected Loaded, got {other:?}"),
        }
        assert_eq!(
            read(&root, "campaign.lock").as_deref(),
            Some(
                r#"{"host":"old","pid":1,"started_at":"2020-01-01T00:00:00Z","last_heartbeat":"2020-01-01T00:00:00Z","token":"t"}"#
            )
        );
    }

    #[test]
    fn ld9_unreadable_live_is_a_live_failure_and_falls_back() {
        let (_temp, root) = campaign_dir();
        let bak = minimal_document();
        fs::create_dir(root.join("campaign.json")).expect("occupy live path");
        seed(&root, "campaign.json.bak", &bak);

        match load(&root) {
            LoadOutcome::Recoverable {
                live_error,
                bak_json,
                ..
            } => {
                assert!(live_error.contains("could not be read"), "{live_error}");
                assert_eq!(bak_json, bak);
            }
            other => panic!("expected Recoverable, got {other:?}"),
        }
    }

    #[test]
    fn ld11_unknown_fields_survive_quarantine_with_their_key_order() {
        let (_temp, root) = campaign_dir();
        let text = minimal_document()
            .replacen(
                "\"markers\"",
                "\"x-trailing-note\":\"keep me\",\"markers\"",
                1,
            )
            .replacen(
                "\"geometry\"",
                "\"x-marker-note\":\"nested\",\"geometry\"",
                1,
            )
            .replacen(
                "44444444-4444-4444-8444-444444444444",
                "00000000-0000-4000-8000-000000000000",
                1,
            );
        seed(&root, "campaign.json", &text);

        let json = match load(&root) {
            LoadOutcome::Loaded { json, .. } => json,
            other => panic!("expected Loaded after quarantine, got {other:?}"),
        };

        assert!(json.contains("\"x-trailing-note\": \"keep me\""), "{json}");
        assert!(json.contains("\"x-marker-note\": \"nested\""), "{json}");
        assert!(
            json.find("x-trailing-note").expect("top-level unknown")
                < json.find("\"markers\"").expect("markers"),
            "key order must survive quarantine: {json}"
        );
        assert!(
            json.find("x-marker-note").expect("nested unknown")
                < json.find("\"geometry\"").expect("geometry"),
            "nested key order must survive quarantine: {json}"
        );
    }

    #[test]
    fn ld12_a_party_position_on_a_missing_map_falls_back_like_any_hard_finding() {
        let (_temp, root) = campaign_dir();
        let bak = minimal_document();
        seed(&root, "campaign.json.bak", &bak);
        let mut value: Value = serde_json::from_str(&minimal_document()).expect("document");
        value["partyPosition"]["mapId"] = serde_json::json!("00000000-0000-4000-8000-000000000000");
        seed(
            &root,
            "campaign.json",
            &serde_json::to_string(&value).expect("json"),
        );

        match load(&root) {
            LoadOutcome::Recoverable { live_error, .. } => {
                assert!(live_error.contains("orphan-party-map"), "{live_error}");
            }
            other => panic!("expected Recoverable, got {other:?}"),
        }
    }

    #[test]
    fn rs1_restore_preserves_corrupt_live_and_restores_backup() {
        let (_temp, root) = campaign_dir();
        let bak = minimal_document();
        seed(&root, "campaign.json", "{truncated");
        seed(&root, "campaign.json.bak", &bak);

        let receipt = restore_backup_with(&root, &StdFs, &clock()).expect("restore");

        assert_eq!(read(&root, "campaign.json").as_deref(), Some(bak.as_str()));
        let corrupt = receipt.corrupt_file.expect("corrupt evidence");
        assert!(corrupt.starts_with("campaign.json.corrupt-"));
        assert_eq!(read(&root, &corrupt).as_deref(), Some("{truncated"));
        let report = read(&root, "campaign.recovery-report.md").expect("report");
        assert!(report.contains("Backup restored"));
        assert!(report.contains(&corrupt));
    }

    #[test]
    fn rs5_restore_reports_completion_only_after_the_commit() {
        let (_temp, root) = campaign_dir();
        let bak = minimal_document();
        seed(&root, "campaign.json", "{truncated");
        seed(&root, "campaign.json.bak", &bak);
        let scripted = ScriptedFs::new();

        restore_backup_with(&root, &scripted, &clock()).expect("restore");

        let ops = scripted.recorded_ops();
        let synced = ops
            .iter()
            .position(|op| *op == Op::SyncTmp)
            .expect("tmp durable");
        let started = ops
            .iter()
            .position(|op| *op == Op::WriteReport)
            .expect("start report");
        let commit = ops
            .iter()
            .position(|op| *op == Op::RenameTmpToLive)
            .expect("commit");
        let completed = ops
            .iter()
            .rposition(|op| *op == Op::WriteReport)
            .expect("completion report");
        // Evidence and the pre-commit report run in the hook: after the tmp is
        // durable, before the rename commits the backup.
        assert!(synced < started, "{ops:?}");
        assert!(started < commit, "{ops:?}");
        assert!(commit < completed, "{ops:?}");

        let report = fs::read_to_string(root.join("campaign.recovery-report.md")).expect("report");
        assert!(report.contains("Backup restore started"));
        assert!(report.contains("Backup restored"));
    }

    #[test]
    fn rs2_restore_without_a_backup_is_rejected() {
        let (_temp, root) = campaign_dir();
        seed(&root, "campaign.json", &minimal_document());
        assert!(restore_backup_with(&root, &StdFs, &clock()).is_err());
        assert_eq!(
            read(&root, "campaign.json").as_deref(),
            Some(minimal_document().as_str())
        );
    }

    #[test]
    fn rs3_invalid_backup_is_rejected_and_live_is_untouched() {
        let (_temp, root) = campaign_dir();
        seed(&root, "campaign.json", "{truncated");
        seed(&root, "campaign.json.bak", "{also broken");

        assert!(restore_backup_with(&root, &StdFs, &clock()).is_err());
        assert_eq!(read(&root, "campaign.json").as_deref(), Some("{truncated"));
        assert_eq!(
            read(&root, "campaign.json.bak").as_deref(),
            Some("{also broken")
        );
    }

    #[test]
    fn rs4_restored_backup_is_loadable() {
        let (_temp, root) = campaign_dir();
        let bak = minimal_document();
        seed(&root, "campaign.json", "{truncated");
        seed(&root, "campaign.json.bak", &bak);

        restore_backup_with(&root, &StdFs, &clock()).expect("restore");
        match load(&root) {
            LoadOutcome::Loaded { json, .. } => assert_eq!(json, bak),
            other => panic!("expected Loaded after restore, got {other:?}"),
        }
    }

    fn seed_with_meta(root: &Path, rotated_at: &str, previous_size: u64) {
        seed(
            root,
            "campaign.json.bak.meta",
            &format!("{{\"rotatedAt\":\"{rotated_at}\",\"previousSize\":{previous_size}}}"),
        );
    }
}
