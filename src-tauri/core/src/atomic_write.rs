//! Atomic campaign save (Tech Spec v1.1 §5.1; persistence design §2.2 steps 1–7).
//!
//! The public interface is one function. Everything below it — path derivation,
//! validation, containment, rotation, fsync — is implementation detail, so there is
//! exactly one place where the atomic pipeline can be changed.

use std::path::{Path, PathBuf};

use serde::Serialize;
use time::OffsetDateTime;

use crate::error::CoreError;
use crate::fs_ops::{FsOps, StdFs};
use crate::pipeline::Pipeline;
use crate::recovery_report;
use crate::timestamp::rfc3339;
use crate::validation::validate_campaign;

const LIVE_FILE: &str = "campaign.json";
const TMP_FILE: &str = "campaign.json.tmp";
const BAK_FILE: &str = "campaign.json.bak";
const BAK_META_FILE: &str = "campaign.json.bak.meta";
const REPORT_FILE: &str = "campaign.recovery-report.md";

/// Proof that a save completed, plus the data the status slice needs.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveReceipt {
    /// RFC 3339 UTC instant of the save commit.
    pub saved_at: String,
    /// Bytes written to the live file (the exact received text).
    pub bytes: u64,
    /// Rotation instant when a previous live file moved to `.bak`.
    pub previous_bak_at: Option<String>,
}

/// Validate and atomically persist `json` as `<dir>/campaign.json`.
pub fn save_campaign(dir: &Path, json: &str) -> Result<SaveReceipt, CoreError> {
    save_with(dir, json, &StdFs, &OffsetDateTime::now_utc)
}

/// The pipeline, with its filesystem and clock injected.
pub(crate) fn save_with(
    dir: &Path,
    json: &str,
    fs: &dyn FsOps,
    now: &dyn Fn() -> OffsetDateTime,
) -> Result<SaveReceipt, CoreError> {
    let io = Pipeline::new(fs, now);

    // Steps 1–2: nothing touches the disk before the document is proven valid and
    // every referenced asset path is contained (INV-2).
    let paths = CampaignPaths::for_dir(dir)?;
    validate_campaign(&paths.root, json)?;

    let mut previous_bak_at = None;
    write_tmp_and_commit(&io, &paths, json, || {
        previous_bak_at = rotate_previous_live(&io, &paths)?;
        Ok(())
    })?;

    Ok(SaveReceipt {
        saved_at: rfc3339(io.now()),
        bytes: json.len() as u64,
        previous_bak_at,
    })
}

/// Write the complete tmp file, run `before_commit`, then rename and flush the folder.
///
/// Both save and restore use this one shape, so the crash boundary set is identical:
/// no caller can commit a partial file or skip the directory fsync.
pub(crate) fn write_tmp_and_commit(
    io: &Pipeline<'_>,
    paths: &CampaignPaths,
    text: &str,
    before_commit: impl FnOnce() -> Result<(), CoreError>,
) -> Result<(), CoreError> {
    // Step 3: fresh tmp file, written and fsynced before anything rotates.
    io.fs
        .remove_if_present(&paths.tmp)
        .map_err(|error| CoreError::io("remove-stale-tmp", &error))?;
    let mut tmp = io
        .fs
        .create_exclusive(&paths.tmp)
        .map_err(|error| CoreError::io("create-tmp", &error))?;
    io.fs
        .write_all(&mut tmp, text.as_bytes())
        .map_err(|error| CoreError::io("write-tmp", &error))?;
    io.fs
        .sync_file(&tmp)
        .map_err(|error| CoreError::io("sync-tmp", &error))?;
    drop(tmp);

    before_commit()?;

    // Steps 5–6: commit, then flush the directory entry.
    io.fs
        .rename(&paths.tmp, &paths.live)
        .map_err(|error| CoreError::io("rename-tmp-to-live", &error))?;
    io.fs
        .sync_dir(&paths.root)
        .map_err(|error| CoreError::io("sync-dir", &error))?;
    Ok(())
}

/// Step 4: rotate the previous live file into the single `.bak` slot.
///
/// `.bak` holds the newest file *proven valid* (D15). A hand-edited or corrupted live
/// file must never displace that proof, so it is validated first; when it fails, it is
/// preserved as `campaign.json.corrupt-<ts>` evidence and the existing backup is left
/// alone.
fn rotate_previous_live(
    io: &Pipeline<'_>,
    paths: &CampaignPaths,
) -> Result<Option<String>, CoreError> {
    if !io.fs.exists(&paths.live) {
        return Ok(None);
    }

    let live_text = io
        .fs
        .read_to_string(&paths.live)
        .map_err(|error| CoreError::io("read-live-for-rotation", &error))?;
    if !live_file_is_valid(&paths.root, &live_text) {
        preserve_unrotatable_live(io, paths)?;
        return Ok(None);
    }

    let previous_size = io
        .fs
        .copy(&paths.live, &paths.bak)
        .map_err(|error| CoreError::io("copy-live-to-bak", &error))?;
    let rotated_at = rfc3339(io.now());
    let meta = serde_json::json!({
        "rotatedAt": rotated_at,
        "previousSize": previous_size,
    });
    // Advisory: a missing/torn `.bak.meta` degrades the recovery summary, never the
    // payload, so it must not fail the save (paper §4).
    let _ = io
        .fs
        .write_file(&paths.bak_meta, format!("{meta}\n").as_bytes());
    Ok(Some(rotated_at))
}

/// Every path the pipeline uses, derived from one campaign folder.
///
/// Callers cannot supply individual paths, so a cross-volume rename is impossible to
/// express (Tech Spec §5.1 step 3).
pub(crate) struct CampaignPaths {
    pub(crate) root: PathBuf,
    pub(crate) live: PathBuf,
    pub(crate) tmp: PathBuf,
    pub(crate) bak: PathBuf,
    pub(crate) bak_meta: PathBuf,
    pub(crate) report: PathBuf,
}

impl CampaignPaths {
    pub(crate) fn for_dir(dir: &Path) -> Result<Self, CoreError> {
        let root = dir.canonicalize().map_err(|error| {
            CoreError::invalid_path(format!(
                "campaign folder is not usable ({}): {error}",
                dir.display()
            ))
        })?;
        if !root.is_dir() {
            return Err(CoreError::invalid_path(format!(
                "campaign folder is not a directory: {}",
                root.display()
            )));
        }
        Ok(Self {
            live: root.join(LIVE_FILE),
            tmp: root.join(TMP_FILE),
            bak: root.join(BAK_FILE),
            bak_meta: root.join(BAK_META_FILE),
            report: root.join(REPORT_FILE),
            root,
        })
    }
}

/// A live file may enter `.bak` only when it passes the rotation guard: the same
/// schema and containment checks as an incoming save. Deep S3 is deliberately a
/// load-time concern — the loader quarantines and reports orphans — so a schema-valid
/// document with dangling references can still rotate (persistence design §2.2).
fn live_file_is_valid(root: &Path, text: &str) -> bool {
    validate_campaign(root, text).is_ok()
}

/// Preserve an invalid live file as evidence and keep the proven-valid backup.
///
/// The report entry is part of the evidence chain, so a report failure aborts the
/// save before the rename: the old live file is still in place and nothing was lost.
fn preserve_unrotatable_live(io: &Pipeline<'_>, paths: &CampaignPaths) -> Result<(), CoreError> {
    let backup_disposition = if io.fs.exists(&paths.bak) {
        "The existing backup is kept."
    } else {
        "No backup exists yet, so nothing is rotated."
    };
    recovery_report::preserve_corrupt_live(
        io,
        paths,
        "Invalid live file kept as evidence before save",
        &|corrupt| {
            vec![match corrupt {
                Some(path) => format!(
                    "campaign.json did not validate; it will be preserved as {}. {backup_disposition}",
                    recovery_report::file_name(path)
                ),
                None => format!(
                    "campaign.json did not validate; there was no live file to preserve. \
                     {backup_disposition}"
                ),
            }]
        },
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    use serde_json::{json, Value};
    use tempfile::TempDir;
    use time::{format_description::well_known::Rfc3339, OffsetDateTime};

    use super::{save_with, CampaignPaths, SaveReceipt};
    use crate::error::CoreError;
    use crate::test_support::{minimal_document, Op, ScriptedFs};

    const FIRST_INSTANT: &str = "2026-03-04T05:06:07Z";
    const SECOND_INSTANT: &str = "2026-03-04T05:06:08Z";

    fn instant(text: &str) -> OffsetDateTime {
        OffsetDateTime::parse(text, &Rfc3339).expect("test instant must parse")
    }

    fn fixed_clock() -> impl Fn() -> OffsetDateTime {
        || instant(FIRST_INSTANT)
    }

    fn sequence_clock() -> impl Fn() -> OffsetDateTime {
        let calls = AtomicUsize::new(0);
        move || {
            if calls.fetch_add(1, Ordering::SeqCst) == 0 {
                instant(FIRST_INSTANT)
            } else {
                instant(SECOND_INSTANT)
            }
        }
    }

    fn renamed_document(name: &str) -> String {
        let mut value: Value = serde_json::from_str(&minimal_document()).expect("document");
        value["meta"]["name"] = json!(name);
        format!("{value:#}\n")
    }

    /// Canonical campaign folder plus the temp handle that keeps it alive.
    fn campaign_dir() -> (TempDir, PathBuf) {
        let temp = TempDir::new().expect("temp dir");
        let root = temp.path().canonicalize().expect("canonical temp dir");
        (temp, root)
    }

    fn read(root: &Path, name: &str) -> Option<String> {
        fs::read_to_string(root.join(name)).ok()
    }

    fn seed_live(root: &Path, text: &str) {
        fs::write(root.join("campaign.json"), text).expect("seed live file");
    }

    fn save(root: &Path, text: &str, fs_ops: &ScriptedFs) -> Result<SaveReceipt, CoreError> {
        save_with(root, text, fs_ops, &fixed_clock())
    }

    // ---------------------------------------------------------------- paths (PA)

    #[test]
    fn pa1_derived_file_names_are_exact() {
        let (_temp, root) = campaign_dir();
        let paths = CampaignPaths::for_dir(&root).expect("paths");
        assert_eq!(paths.live.file_name().expect("name"), "campaign.json");
        assert_eq!(paths.tmp.file_name().expect("name"), "campaign.json.tmp");
        assert_eq!(paths.bak.file_name().expect("name"), "campaign.json.bak");
        assert_eq!(
            paths.bak_meta.file_name().expect("name"),
            "campaign.json.bak.meta"
        );
    }

    #[test]
    fn pa2_every_derived_path_shares_the_campaign_folder() {
        let (_temp, root) = campaign_dir();
        let paths = CampaignPaths::for_dir(&root).expect("paths");
        for path in [&paths.live, &paths.tmp, &paths.bak, &paths.bak_meta] {
            assert_eq!(path.parent(), Some(root.as_path()));
        }
    }

    #[test]
    fn pa3_missing_directory_is_rejected() {
        let temp = TempDir::new().expect("temp dir");
        let missing = temp.path().join("does-not-exist");
        match CampaignPaths::for_dir(&missing) {
            Err(CoreError::InvalidPath { .. }) => {}
            other => panic!("expected InvalidPath, got {:?}", other.err()),
        }
    }

    #[test]
    fn pa4_file_instead_of_directory_is_rejected() {
        let (_temp, root) = campaign_dir();
        let file = root.join("not-a-folder");
        fs::write(&file, b"x").expect("write file");
        match CampaignPaths::for_dir(&file) {
            Err(CoreError::InvalidPath { .. }) => {}
            other => panic!("expected InvalidPath, got {:?}", other.err()),
        }
    }

    // ------------------------------------------------- ordering and rotation (OR)

    #[test]
    fn or1_first_save_runs_the_documented_sequence() {
        let (_temp, root) = campaign_dir();
        let fs_ops = ScriptedFs::new();
        save(&root, &minimal_document(), &fs_ops).expect("save");
        assert_eq!(
            fs_ops.recorded_ops(),
            vec![
                Op::RemoveStaleTmp,
                Op::CreateTmp,
                Op::WriteTmp,
                Op::SyncTmp,
                Op::RenameTmpToLive,
                Op::SyncDir,
            ]
        );
    }

    #[test]
    fn or2_overwrite_rotates_before_rename() {
        let (_temp, root) = campaign_dir();
        seed_live(&root, &minimal_document());
        let fs_ops = ScriptedFs::new();
        save(&root, &renamed_document("Second"), &fs_ops).expect("save");
        assert_eq!(
            fs_ops.recorded_ops(),
            vec![
                Op::RemoveStaleTmp,
                Op::CreateTmp,
                Op::WriteTmp,
                Op::SyncTmp,
                Op::CopyLiveToBak,
                Op::WriteBakMeta,
                Op::RenameTmpToLive,
                Op::SyncDir,
            ]
        );
    }

    #[test]
    fn or3_tmp_receives_exactly_the_input_bytes() {
        let (_temp, root) = campaign_dir();
        let text = minimal_document();
        // Observe the tmp content by re-reading it between write and rename: use a
        // failing rename so the tmp survives.
        let fs_ops = ScriptedFs::new().failing(Op::RenameTmpToLive);
        save(&root, &text, &fs_ops).expect_err("rename is injected to fail");
        assert_eq!(
            read(&root, "campaign.json.tmp").as_deref(),
            Some(text.as_str())
        );
    }

    #[test]
    fn or4_live_receives_exactly_the_input_bytes() {
        let (_temp, root) = campaign_dir();
        let text = unicode_document();
        save(&root, &text, &ScriptedFs::new()).expect("save");
        assert_eq!(read(&root, "campaign.json").as_deref(), Some(text.as_str()));
    }

    #[test]
    fn or5_no_tmp_remains_after_success() {
        let (_temp, root) = campaign_dir();
        save(&root, &minimal_document(), &ScriptedFs::new()).expect("save");
        assert!(!root.join("campaign.json.tmp").exists());
    }

    #[test]
    fn or6_stale_tmp_is_removed_before_the_new_create() {
        let (_temp, root) = campaign_dir();
        fs::write(root.join("campaign.json.tmp"), b"stale garbage").expect("seed tmp");
        let fs_ops = ScriptedFs::new();
        save(&root, &minimal_document(), &fs_ops).expect("save");
        assert_eq!(fs_ops.recorded_ops().first(), Some(&Op::RemoveStaleTmp));
        assert!(!root.join("campaign.json.tmp").exists());
    }

    #[test]
    fn or7_bak_holds_the_previous_live_bytes() {
        let (_temp, root) = campaign_dir();
        let old = minimal_document();
        seed_live(&root, &old);
        let new = renamed_document("Second");
        save(&root, &new, &ScriptedFs::new()).expect("save");
        assert_eq!(
            read(&root, "campaign.json.bak").as_deref(),
            Some(old.as_str())
        );
        assert_eq!(read(&root, "campaign.json").as_deref(), Some(new.as_str()));
    }

    #[test]
    fn or8_bak_meta_describes_the_rotation() {
        let (_temp, root) = campaign_dir();
        let old = minimal_document();
        seed_live(&root, &old);
        save(&root, &renamed_document("Second"), &ScriptedFs::new()).expect("save");
        let meta_text = read(&root, "campaign.json.bak.meta").expect("meta written");
        let meta: Value = serde_json::from_str(&meta_text).expect("meta is JSON");
        assert_eq!(meta["rotatedAt"], json!(FIRST_INSTANT));
        assert_eq!(meta["previousSize"], json!(old.len() as u64));
    }

    #[test]
    fn or9_first_save_leaves_no_backup() {
        let (_temp, root) = campaign_dir();
        save(&root, &minimal_document(), &ScriptedFs::new()).expect("save");
        assert!(!root.join("campaign.json.bak").exists());
        assert!(!root.join("campaign.json.bak.meta").exists());
    }

    #[test]
    fn or10_directory_fsync_happens_once_after_rename() {
        let (_temp, root) = campaign_dir();
        let fs_ops = ScriptedFs::new();
        save(&root, &minimal_document(), &fs_ops).expect("save");
        let ops = fs_ops.recorded_ops();
        assert_eq!(ops.iter().filter(|op| **op == Op::SyncDir).count(), 1);
        assert_eq!(ops.last(), Some(&Op::SyncDir));
        let rename = ops
            .iter()
            .position(|op| *op == Op::RenameTmpToLive)
            .expect("rename recorded");
        assert_eq!(rename + 1, ops.len() - 1);
    }

    #[test]
    fn or11_receipt_reports_the_written_byte_count() {
        let (_temp, root) = campaign_dir();
        let text = minimal_document();
        let receipt = save(&root, &text, &ScriptedFs::new()).expect("save");
        assert_eq!(receipt.bytes, text.len() as u64);
    }

    #[test]
    fn or12_saved_at_comes_from_the_clock() {
        let (_temp, root) = campaign_dir();
        let receipt = save(&root, &minimal_document(), &ScriptedFs::new()).expect("save");
        assert_eq!(receipt.saved_at, FIRST_INSTANT);
    }

    #[test]
    fn or13_first_save_has_no_previous_backup() {
        let (_temp, root) = campaign_dir();
        let receipt = save(&root, &minimal_document(), &ScriptedFs::new()).expect("save");
        assert_eq!(receipt.previous_bak_at, None);
    }

    #[test]
    fn or14_overwrite_reports_the_rotation_instant() {
        let (_temp, root) = campaign_dir();
        seed_live(&root, &minimal_document());
        let receipt = save_with(
            &root,
            &renamed_document("Second"),
            &ScriptedFs::new(),
            &sequence_clock(),
        )
        .expect("save");
        assert_eq!(receipt.previous_bak_at.as_deref(), Some(FIRST_INSTANT));
        assert_eq!(receipt.saved_at, SECOND_INSTANT);
    }

    #[test]
    fn or15_saving_the_same_document_twice_is_byte_identical() {
        let (_temp, root) = campaign_dir();
        let text = renamed_document("Stable");
        save(&root, &text, &ScriptedFs::new()).expect("first save");
        let first = read(&root, "campaign.json").expect("live");
        save(&root, &text, &ScriptedFs::new()).expect("second save");
        let second = read(&root, "campaign.json").expect("live");
        assert_eq!(first, second);
        assert_eq!(second, text);
    }

    #[test]
    fn or16_an_existing_backup_is_replaced_by_the_previous_live() {
        let (_temp, root) = campaign_dir();
        let old = minimal_document();
        seed_live(&root, &old);
        fs::write(root.join("campaign.json.bak"), b"stale backup").expect("seed bak");
        save(&root, &renamed_document("Second"), &ScriptedFs::new()).expect("save");
        assert_eq!(
            read(&root, "campaign.json.bak").as_deref(),
            Some(old.as_str())
        );
    }

    #[test]
    fn or17_unknown_fields_and_odd_formatting_survive_byte_for_byte() {
        let (_temp, root) = campaign_dir();
        let text = minimal_document()
            .replace("\"schemaVersion\": 1", "\"schemaVersion\":    1")
            .replace(
                "\"journalLinks\": [],",
                "\"journalLinks\": [], \"x-extra\": { \"kept\": true },",
            );
        assert!(text.contains("x-extra"), "mutation must apply");
        save(&root, &text, &ScriptedFs::new()).expect("save");
        assert_eq!(read(&root, "campaign.json").as_deref(), Some(text.as_str()));
    }

    #[test]
    fn or18_empty_entity_arrays_are_accepted() {
        let (_temp, root) = campaign_dir();
        let mut value: Value = serde_json::from_str(&minimal_document()).expect("document");
        value["markers"] = json!([]);
        value["panels"] = json!([]);
        let text = format!("{value:#}\n");
        save(&root, &text, &ScriptedFs::new()).expect("save");
        assert_eq!(read(&root, "campaign.json").as_deref(), Some(text.as_str()));
    }

    #[test]
    fn or19_unicode_emoji_and_escaped_line_breaks_survive() {
        let (_temp, root) = campaign_dir();
        let text = unicode_document();
        save(&root, &text, &ScriptedFs::new()).expect("save");
        assert_eq!(read(&root, "campaign.json").as_deref(), Some(text.as_str()));
    }

    #[test]
    fn or20_an_invalid_live_is_preserved_instead_of_rotated_into_bak() {
        let (_temp, root) = campaign_dir();
        let bak = renamed_document("Proven");
        fs::write(root.join("campaign.json"), b"{truncated live").expect("seed live");
        fs::write(root.join("campaign.json.bak"), &bak).expect("seed bak");
        let meta_before = br#"{"rotatedAt":"2026-01-01T00:00:00Z","previousSize":7}"#;
        fs::write(root.join("campaign.json.bak.meta"), meta_before).expect("seed meta");

        let fs_ops = ScriptedFs::new();
        let receipt = save(&root, &renamed_document("Next"), &fs_ops).expect("save");

        // INV-3: the report names the evidence before the corrupt copy is made.
        let ops = fs_ops.recorded_ops();
        let report_write = ops
            .iter()
            .position(|op| *op == Op::WriteReport)
            .expect("report write recorded");
        let evidence_copy = ops
            .iter()
            .position(|op| *op == Op::CopyLiveToBak)
            .expect("evidence copy recorded");
        assert!(report_write < evidence_copy, "{ops:?}");

        // The new save still commits, but the invalid live bytes never displace the
        // last proven-valid backup.
        assert_eq!(
            read(&root, "campaign.json.bak").as_deref(),
            Some(bak.as_str())
        );
        assert_eq!(
            fs::read(root.join("campaign.json.bak.meta")).expect("meta"),
            meta_before
        );
        assert_eq!(receipt.previous_bak_at, None);

        let corrupt = read_dir_corrupt(&root);
        assert_eq!(corrupt.len(), 1, "exactly one corrupt copy expected");
        assert_eq!(
            fs::read_to_string(root.join(&corrupt[0])).expect("corrupt copy"),
            "{truncated live"
        );
        let report = read(&root, "campaign.recovery-report.md").expect("report");
        assert!(report.contains("Invalid live file kept as evidence before save"));
        assert!(report.contains(&corrupt[0]));
    }

    #[test]
    fn or21_a_valid_live_still_rotates_into_bak() {
        let (_temp, root) = campaign_dir();
        let old = minimal_document();
        seed_live(&root, &old);
        save(&root, &renamed_document("Second"), &ScriptedFs::new()).expect("save");
        assert_eq!(
            read(&root, "campaign.json.bak").as_deref(),
            Some(old.as_str())
        );
        assert!(read_dir_corrupt(&root).is_empty());
    }

    fn read_dir_corrupt(root: &Path) -> Vec<String> {
        fs::read_dir(root)
            .expect("read dir")
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.starts_with("campaign.json.corrupt-"))
            .collect()
    }

    /// A document whose bytes differ meaningfully from the minimal one.
    fn unicode_document() -> String {
        let mut value: Value = serde_json::from_str(&minimal_document()).expect("document");
        value["panels"][0]["bodyMarkdown"] = json!("Zeile 1\r\nZeile 2 🎲 — Übersicht");
        format!("{value:#}\n")
    }

    // ------------------------------------------------ INV-2: no fs op on refusal

    #[test]
    fn sc17_schema_rejection_touches_no_file() {
        let (_temp, root) = campaign_dir();
        let fs_ops = ScriptedFs::new();
        match save_with(&root, "{ not json", &fs_ops, &fixed_clock()) {
            Err(CoreError::SchemaRejected { .. }) => {}
            other => panic!("expected SchemaRejected, got {other:?}"),
        }
        assert!(fs_ops.recorded_ops().is_empty());
        assert!(!root.join("campaign.json").exists());
    }

    #[test]
    fn cn16_containment_rejection_touches_no_file() {
        let (_temp, root) = campaign_dir();
        let mut value: Value = serde_json::from_str(&minimal_document()).expect("document");
        value["maps"][0]["imagePath"] = json!("../../etc/passwd");
        let fs_ops = ScriptedFs::new();
        match save_with(&root, &value.to_string(), &fs_ops, &fixed_clock()) {
            Err(CoreError::InvalidPath { .. }) => {}
            other => panic!("expected InvalidPath, got {other:?}"),
        }
        assert!(fs_ops.recorded_ops().is_empty());
        assert!(!root.join("campaign.json").exists());
    }

    // ------------------------------------------------- INV-1: failure matrix (FM)

    const OLD_NAME: &str = "Old";
    const NEW_NAME: &str = "New";

    fn old_document() -> String {
        renamed_document(OLD_NAME)
    }

    fn new_document() -> String {
        renamed_document(NEW_NAME)
    }

    struct BoundaryResult {
        outcome: Result<SaveReceipt, CoreError>,
        live: Option<String>,
        root: PathBuf,
        _temp: TempDir,
    }

    /// Run one save that fails at `op`, with `initial_live` already on disk.
    fn fail_at(op: Op, initial_live: Option<&str>) -> BoundaryResult {
        let (temp, root) = campaign_dir();
        if let Some(text) = initial_live {
            seed_live(&root, text);
        }
        let outcome = save(&root, &new_document(), &ScriptedFs::new().failing(op));
        let live = read(&root, "campaign.json");
        BoundaryResult {
            outcome,
            live,
            root,
            _temp: temp,
        }
    }

    /// A boundary that ran must fail with `IoFailure` naming the step and must not
    /// change the live file; a boundary that cannot run must not fail the save.
    fn assert_old_preserved(op: Op, initial_live: Option<&str>) {
        let result = fail_at(op, initial_live);
        if initial_live.is_some() || !op.needs_live() {
            assert_eq!(error_op(result.outcome), op.name(), "{op:?}");
        } else {
            assert!(
                result.outcome.is_ok(),
                "{op:?} cannot run without a live file"
            );
        }
        assert_eq!(result.live.as_deref(), initial_live, "{op:?}");
    }

    /// The save reached the commit, so the new file is complete even on error.
    fn assert_new_committed(op: Op, initial_live: Option<&str>) {
        let result = fail_at(op, initial_live);
        assert_eq!(error_op(result.outcome), op.name(), "{op:?}");
        assert_eq!(
            result.live.as_deref(),
            Some(new_document().as_str()),
            "{op:?}"
        );
    }

    #[test]
    fn fm1_fail_before_create_tmp_without_live() {
        let result = fail_at(Op::CreateTmp, None);
        assert_eq!(error_op(result.outcome), Op::CreateTmp.name());
        assert_eq!(result.live, None);
        assert!(!result.root.join("campaign.json.tmp").exists());
    }

    #[test]
    fn fm2_fail_before_create_tmp_with_live() {
        assert_old_preserved(Op::CreateTmp, Some(&old_document()));
    }

    #[test]
    fn fm3_fail_during_write_tmp() {
        assert_old_preserved(Op::WriteTmp, None);
        assert_old_preserved(Op::WriteTmp, Some(&old_document()));
    }

    #[test]
    fn fm4_fail_before_sync_tmp() {
        assert_old_preserved(Op::SyncTmp, None);
        assert_old_preserved(Op::SyncTmp, Some(&old_document()));
    }

    #[test]
    fn fm5_fail_before_copy_live_to_bak() {
        assert_old_preserved(Op::CopyLiveToBak, Some(&old_document()));
    }

    #[test]
    fn fm6_fail_before_rename_keeps_a_complete_tmp() {
        let result = fail_at(Op::RenameTmpToLive, Some(&old_document()));
        assert_eq!(error_op(result.outcome), Op::RenameTmpToLive.name());
        assert_eq!(result.live.as_deref(), Some(old_document().as_str()));
        assert_eq!(
            read(&result.root, "campaign.json.tmp").as_deref(),
            Some(new_document().as_str())
        );
    }

    #[test]
    fn fm7_fail_during_rename_after_rotation() {
        // The rotation already happened, so `.bak` holds the previous live file even
        // though the rename failed: the recovery path still has valid bytes.
        let old = old_document();
        let result = fail_at(Op::RenameTmpToLive, Some(&old));
        assert_eq!(error_op(result.outcome), Op::RenameTmpToLive.name());
        assert_eq!(result.live.as_deref(), Some(old.as_str()));
        assert_eq!(
            read(&result.root, "campaign.json.bak").as_deref(),
            Some(old.as_str())
        );
    }

    #[test]
    fn fm8_fail_at_sync_dir_reports_but_commits() {
        assert_new_committed(Op::SyncDir, Some(&old_document()));
        assert_new_committed(Op::SyncDir, None);
    }

    #[test]
    fn fm9_fail_removing_a_stale_tmp() {
        let (temp, root) = campaign_dir();
        seed_live(&root, &old_document());
        fs::write(root.join("campaign.json.tmp"), b"stale").expect("seed tmp");

        let outcome = save(
            &root,
            &new_document(),
            &ScriptedFs::new().failing(Op::RemoveStaleTmp),
        );
        assert_eq!(error_op(outcome), Op::RemoveStaleTmp.name());
        assert_eq!(
            read(&root, "campaign.json").as_deref(),
            Some(old_document().as_str())
        );
        drop(temp);
    }

    #[test]
    fn fm10_a_failed_bak_meta_write_does_not_fail_the_save() {
        let old = old_document();
        let result = fail_at(Op::WriteBakMeta, Some(&old));
        assert!(
            result.outcome.is_ok(),
            "advisory metadata must never fail a save"
        );
        assert_eq!(result.live.as_deref(), Some(new_document().as_str()));
        assert_eq!(
            read(&result.root, "campaign.json.bak").as_deref(),
            Some(old.as_str())
        );
    }

    #[test]
    fn fm11_torn_tmp_write_never_reaches_live() {
        let (_temp, root) = campaign_dir();
        let old = old_document();
        seed_live(&root, &old);
        let outcome = save(
            &root,
            &new_document(),
            &ScriptedFs::new().failing(Op::WriteTmp),
        );
        assert_eq!(error_op(outcome), Op::WriteTmp.name());
        assert_eq!(read(&root, "campaign.json").as_deref(), Some(old.as_str()));

        let tmp = read(&root, "campaign.json.tmp").expect("torn tmp remains");
        assert!(!tmp.is_empty());
        assert_ne!(
            tmp.as_str(),
            new_document().as_str(),
            "torn tmp must be incomplete"
        );
    }

    #[test]
    fn fm12_io_failures_name_the_failed_step() {
        for op in Op::ALL {
            if op == Op::WriteBakMeta {
                // Advisory: it never produces an IoFailure (FM10).
                continue;
            }
            let result = fail_at(op, Some(&old_document()));
            assert_eq!(error_op(result.outcome), op.name(), "{op:?}");
        }
    }

    #[test]
    fn fm13_no_failure_path_leaves_a_partial_live_file() {
        let old = old_document();
        let new = new_document();

        for op in Op::ALL {
            for initial_live in [None, Some(old.as_str())] {
                let result = fail_at(op, initial_live);
                match result.live.as_deref() {
                    Some(text) => assert!(
                        text == old || text == new,
                        "{op:?} left a partial live file ({} bytes)",
                        text.len()
                    ),
                    None => assert!(
                        initial_live.is_none(),
                        "{op:?} removed an existing live file"
                    ),
                }
            }
        }
    }

    #[test]
    fn fm14_one_more_save_always_recovers() {
        let new = new_document();

        for op in Op::ALL {
            for initial_live in [None, Some(old_document().as_str())] {
                let result = fail_at(op, initial_live);
                let receipt = save(&result.root, &new, &ScriptedFs::new()).expect("follow-up save");

                assert_eq!(
                    read(&result.root, "campaign.json").as_deref(),
                    Some(new.as_str()),
                    "{op:?}"
                );
                assert!(!result.root.join("campaign.json.tmp").exists(), "{op:?}");
                assert!(receipt.bytes > 0);
            }
        }
    }

    fn error_op(outcome: Result<SaveReceipt, CoreError>) -> String {
        match outcome {
            Err(CoreError::IoFailure { op, .. }) => op,
            other => panic!("expected IoFailure, got {other:?}"),
        }
    }

    // ------------------------------------------------------------- gate (GA)

    #[test]
    fn ga1_concurrent_saves_never_interleave() {
        use crate::SaveGate;

        let (_temp, root) = campaign_dir();
        let gate = Arc::new(SaveGate::new());
        let fs_ops = Arc::new(ScriptedFs::new().slow_write(std::time::Duration::from_millis(40)));
        let text = Arc::new(minimal_document());
        let mut handles = Vec::new();
        for _ in 0..2 {
            let gate = Arc::clone(&gate);
            let root = root.clone();
            let fs_ops = Arc::clone(&fs_ops);
            let text = Arc::clone(&text);
            handles.push(std::thread::spawn(move || {
                gate.exclusive(|| {
                    save_with(&root, &text, fs_ops.as_ref(), &fixed_clock()).expect("save")
                })
            }));
        }
        for handle in handles {
            handle.join().expect("thread");
        }
        assert_eq!(fs_ops.max_concurrent(), 1);
    }

    #[test]
    fn ga2_a_failed_save_releases_the_gate() {
        use crate::SaveGate;

        let (_temp, root) = campaign_dir();
        let gate = SaveGate::new();
        let failed = gate.exclusive(|| {
            save(
                &root,
                &minimal_document(),
                &ScriptedFs::new().failing(Op::CreateTmp),
            )
        });
        assert!(failed.is_err());
        let receipt = gate
            .exclusive(|| {
                save_with(
                    &root,
                    &minimal_document(),
                    &ScriptedFs::new(),
                    &fixed_clock(),
                )
            })
            .expect("save after failure");
        assert!(receipt.bytes > 0);
    }

    #[test]
    fn ga3_the_gate_returns_inner_results_unchanged() {
        use crate::SaveGate;

        let (_temp, root) = campaign_dir();
        let gate = SaveGate::new();
        let text = minimal_document();
        let receipt = gate.save(&root, &text).expect("save");
        assert_eq!(receipt.bytes, text.len() as u64);
        assert!(receipt.previous_bak_at.is_none());
        assert!(!receipt.saved_at.is_empty());
    }

    #[test]
    fn ga4_many_threads_leave_a_valid_last_writer() {
        use crate::SaveGate;

        let (_temp, root) = campaign_dir();
        let gate = Arc::new(SaveGate::new());
        let mut handles = Vec::new();
        let texts: Vec<String> = (0..8)
            .map(|index| renamed_document(&format!("T{index}")))
            .collect();
        for text in texts.clone() {
            let gate = Arc::clone(&gate);
            let root = root.clone();
            handles.push(std::thread::spawn(move || {
                gate.save(&root, &text).expect("save");
            }));
        }
        for handle in handles {
            handle.join().expect("thread");
        }
        let live = read(&root, "campaign.json").expect("live file");
        assert!(texts.contains(&live), "live must be one of the inputs");
        let parsed: Value = serde_json::from_str(&live).expect("valid JSON");
        assert_eq!(parsed["schemaVersion"], json!(1));
    }
}
