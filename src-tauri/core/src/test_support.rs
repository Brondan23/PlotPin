//! Test-only support shared by the crate's unit tests and the `probe` example.
//!
//! Compiled under `cfg(test)` or the non-default `test-support` feature, so the
//! production interface stays free of test hooks.

use std::io;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::json;
use time::OffsetDateTime;

use crate::atomic_write::save_with;
use crate::error::CoreError;
use crate::fs_ops::{FsOps, StdFs};
use crate::SaveReceipt;

/// A pipeline step, in execution order. Used for failure injection, abort points,
/// and operation-order assertions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Op {
    RemoveStaleTmp,
    CreateTmp,
    WriteTmp,
    SyncTmp,
    CopyLiveToBak,
    WriteBakMeta,
    WriteReport,
    RenameTmpToLive,
    SyncDir,
}

impl Op {
    /// Every boundary the crash matrix covers, in pipeline order.
    pub const ALL: [Op; 8] = [
        Op::RemoveStaleTmp,
        Op::CreateTmp,
        Op::WriteTmp,
        Op::SyncTmp,
        Op::CopyLiveToBak,
        Op::WriteBakMeta,
        Op::RenameTmpToLive,
        Op::SyncDir,
    ];

    /// Stable CLI/name form used by the probe and the tests.
    pub fn name(self) -> &'static str {
        match self {
            Op::RemoveStaleTmp => "remove-stale-tmp",
            Op::CreateTmp => "create-tmp",
            Op::WriteTmp => "write-tmp",
            Op::SyncTmp => "sync-tmp",
            Op::CopyLiveToBak => "copy-live-to-bak",
            Op::WriteBakMeta => "write-bak-meta",
            Op::WriteReport => "write-report",
            Op::RenameTmpToLive => "rename-tmp-to-live",
            Op::SyncDir => "sync-dir",
        }
    }

    pub fn parse(value: &str) -> Option<Op> {
        Op::ALL.into_iter().find(|op| op.name() == value)
    }

    /// Whether this boundary only executes when a previous live file exists.
    pub fn needs_live(self) -> bool {
        matches!(self, Op::CopyLiveToBak | Op::WriteBakMeta)
    }
}

/// Real filesystem with observable behaviour: records mutating operations, can fail
/// or abort at a chosen boundary, and can slow the write so concurrency is visible.
pub struct ScriptedFs {
    inner: StdFs,
    ops: Mutex<Vec<Op>>,
    fail_at: Option<Op>,
    abort_at: Option<Op>,
    slow_write: Option<Duration>,
    active: AtomicUsize,
    max_active: AtomicUsize,
}

impl Default for ScriptedFs {
    fn default() -> Self {
        Self::new()
    }
}

impl ScriptedFs {
    pub fn new() -> Self {
        Self {
            inner: StdFs,
            ops: Mutex::new(Vec::new()),
            fail_at: None,
            abort_at: None,
            slow_write: None,
            active: AtomicUsize::new(0),
            max_active: AtomicUsize::new(0),
        }
    }

    pub fn failing(mut self, op: Op) -> Self {
        self.fail_at = Some(op);
        self
    }

    pub fn aborting(mut self, op: Op) -> Self {
        self.abort_at = Some(op);
        self
    }

    pub fn slow_write(mut self, delay: Duration) -> Self {
        self.slow_write = Some(delay);
        self
    }

    /// Mutating operations in the order they were attempted.
    pub fn recorded_ops(&self) -> Vec<Op> {
        self.ops
            .lock()
            .map(|ops| ops.clone())
            .unwrap_or_else(|poisoned| poisoned.into_inner().clone())
    }

    pub fn max_concurrent(&self) -> usize {
        self.max_active.load(Ordering::SeqCst)
    }

    /// Record the step and open a concurrency scope, failing before the operation runs
    /// when `op` is the configured injection point.
    fn note(&self, op: Op) -> io::Result<ActiveScope<'_>> {
        self.note_inner(op, true)
    }

    /// `inject = false` for operations that do their own partial work before failing
    /// (the torn write).
    fn note_inner(&self, op: Op, inject: bool) -> io::Result<ActiveScope<'_>> {
        let active = self.active.fetch_add(1, Ordering::SeqCst) + 1;
        self.max_active.fetch_max(active, Ordering::SeqCst);
        self.record(op);
        if self.abort_at == Some(op) {
            // A real process kill: no unwinding, no cleanup. The parent test observes
            // whatever reached the filesystem.
            std::process::abort();
        }
        if inject && self.fail_at == Some(op) {
            return Err(io::Error::other(format!(
                "injected failure at {}",
                op.name()
            )));
        }
        Ok(ActiveScope {
            active: &self.active,
        })
    }

    fn record(&self, op: Op) {
        self.ops
            .lock()
            .map(|mut ops| ops.push(op))
            .unwrap_or_else(|poisoned| poisoned.into_inner().push(op));
    }
}

/// Decrements the active-operation counter on drop, including early returns.
struct ActiveScope<'a> {
    active: &'a AtomicUsize,
}

impl Drop for ActiveScope<'_> {
    fn drop(&mut self) {
        self.active.fetch_sub(1, Ordering::SeqCst);
    }
}

impl FsOps for ScriptedFs {
    fn remove_if_present(&self, path: &Path) -> io::Result<()> {
        let _scope = self.note(Op::RemoveStaleTmp)?;
        self.inner.remove_if_present(path)
    }

    fn create_exclusive(&self, path: &Path) -> io::Result<std::fs::File> {
        let _scope = self.note(Op::CreateTmp)?;
        self.inner.create_exclusive(path)
    }

    fn write_all(&self, file: &mut std::fs::File, bytes: &[u8]) -> io::Result<()> {
        let _scope = self.note_inner(Op::WriteTmp, false)?;
        if let Some(delay) = self.slow_write {
            std::thread::sleep(delay);
        }
        if self.fail_at == Some(Op::WriteTmp) {
            // Torn write: half the payload reaches the tmp file, then the save fails.
            let half = bytes.len() / 2;
            self.inner.write_all(file, &bytes[..half])?;
            return Err(io::Error::other("injected torn write"));
        }
        self.inner.write_all(file, bytes)
    }

    fn sync_file(&self, file: &std::fs::File) -> io::Result<()> {
        let _scope = self.note(Op::SyncTmp)?;
        self.inner.sync_file(file)
    }

    fn read_to_string(&self, path: &Path) -> io::Result<String> {
        self.inner.read_to_string(path)
    }

    fn copy(&self, from: &Path, to: &Path) -> io::Result<u64> {
        let _scope = self.note(Op::CopyLiveToBak)?;
        self.inner.copy(from, to)
    }

    fn write_file(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
        let op = match path.file_name().and_then(|name| name.to_str()) {
            Some("campaign.recovery-report.md") => Op::WriteReport,
            _ => Op::WriteBakMeta,
        };
        let _scope = self.note(op)?;
        self.inner.write_file(path, bytes)
    }

    fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        let _scope = self.note(Op::RenameTmpToLive)?;
        self.inner.rename(from, to)
    }

    fn sync_dir(&self, dir: &Path) -> io::Result<()> {
        let _scope = self.note(Op::SyncDir)?;
        self.inner.sync_dir(dir)
    }

    fn exists(&self, path: &Path) -> bool {
        self.inner.exists(path)
    }
}

/// Run one save with the scripted filesystem, aborting at `abort_at` when set.
/// Exposed so the `probe` example can trigger a real process abort inside the pipeline.
pub fn save_with_crash(
    dir: &Path,
    json: &str,
    abort_at: Option<Op>,
) -> Result<SaveReceipt, CoreError> {
    let fs = match abort_at {
        Some(op) => ScriptedFs::new().aborting(op),
        None => ScriptedFs::new(),
    };
    save_with(dir, json, &fs, &OffsetDateTime::now_utc)
}

/// A schema-valid document whose Pin reuses the Map id: a hard integrity finding.
pub fn hard_integrity_document() -> String {
    let mut document: serde_json::Value =
        serde_json::from_str(&minimal_document()).expect("document");
    document["markers"][0]["id"] = document["maps"][0]["id"].clone();
    format!("{document:#}\n")
}

/// A schema-valid document with one dangling panel reference: quarantine-class only.
pub fn quarantine_only_document() -> String {
    let mut document: serde_json::Value =
        serde_json::from_str(&minimal_document()).expect("document");
    document["markers"][0]["panelIds"] = json!(["00000000-0000-4000-8000-000000000000"]);
    format!("{document:#}\n")
}

/// A schema-valid, integrity-clean campaign document as JSON text.
///
/// Fixtures F0/F2 are generated on the TypeScript side and never committed; this
/// builder is the Rust unit tests' equivalent. The probe's end-to-end tests use
/// genuinely generated F0 text instead.
pub fn minimal_document() -> String {
    let meta_id = "11111111-1111-4111-8111-111111111111";
    let map_id = "22222222-2222-4222-8222-222222222222";
    let marker_id = "33333333-3333-4333-8333-333333333333";
    let panel_id = "44444444-4444-4444-8444-444444444444";
    let timestamp = "2026-01-01T00:00:00Z";
    let doc = json!({
        "schemaVersion": 1,
        "meta": {
            "id": meta_id,
            "name": "Probe Campaign",
            "createdAt": timestamp,
            "updatedAt": timestamp,
            "appVersion": "0.1.0"
        },
        "maps": [{
            "id": map_id,
            "name": "Map",
            "imagePath": "maps/image.png",
            "imageWidth": 100,
            "imageHeight": 100,
            "initialView": { "x": 50, "y": 50, "zoom": 0.5 }
        }],
        "markers": [{
            "id": marker_id,
            "mapId": map_id,
            "name": "Pin",
            "category": "location",
            "geometry": { "type": "point", "x": 10, "y": 20 },
            "visitedAt": null,
            "panelIds": [panel_id],
            "journalEntryIds": [],
            "createdAt": timestamp,
            "updatedAt": timestamp
        }],
        "panels": [{
            "id": panel_id,
            "title": "Panel",
            "bodyMarkdown": "Body",
            "assetPaths": [],
            "createdAt": timestamp,
            "updatedAt": timestamp
        }],
        "journalLinks": [],
        "routes": [],
        "partyPosition": { "mapId": map_id, "x": 1, "y": 2, "history": [] }
    });
    format!("{doc:#}\n")
}
