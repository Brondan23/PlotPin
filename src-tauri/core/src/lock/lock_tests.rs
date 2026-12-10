//! Lock property tests, split from `src-tauri/core/src/lock.rs`.
//!
//! Run with: `cargo test -p plotpin-core lock_tests::*`
//!
//! Extends the INV-1 harness from pp-00012 with property tests at each shared
//! commit boundary (create/heartbeat/takeover/release) and standard round-trip,
//! stale-lock, and fresh-lock assertions.

use super::*;
use crate::test_support::{Op, ScriptedFs};
use std::fs;
use tempfile::TempDir;
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

fn instant(text: &str) -> OffsetDateTime {
    OffsetDateTime::parse(text, &Rfc3339).expect("test instant must parse")
}

fn fixed_clock() -> impl Fn() -> OffsetDateTime {
    || instant("2026-03-04T05:06:07Z")
}

fn campaign_dir() -> (TempDir, PathBuf) {
    let temp = TempDir::new().expect("temp dir");
    let root = temp.path().canonicalize().expect("canonical temp dir");
    (temp, root)
}

#[test]
fn fresh_lock_creation_succeeds_and_returns_token() {
    let (_temp, root) = campaign_dir();
    let ownership = create_lock_with(&root, "host1", 123, &StdFs, &fixed_clock()).expect("lock");
    assert!(ownership.fresh);
    assert!(!ownership.token.is_empty());
}

#[test]
fn second_attempt_on_live_lock_returns_lock_held() {
    let (_temp, root) = campaign_dir();
    create_lock_with(&root, "host1", 123, &StdFs, &fixed_clock()).expect("first lock");
    let err = create_lock_with(&root, "host2", 456, &StdFs, &fixed_clock())
        .expect_err("second lock must fail");
    match err {
        CoreError::LockHeld {
            host,
            pid,
            started_at,
            token,
        } => {
            assert_eq!(host, "host1");
            assert_eq!(pid, 123);
            assert!(!started_at.is_empty());
            assert!(!token.is_empty());
        }
        other => panic!("expected LockHeld, got {:?}", other),
    }
}

#[test]
fn stale_lock_can_be_taken_over() {
    let (_temp, root) = campaign_dir();
    // Create lock with old timestamp
    let old = instant("2025-01-01T00:00:00Z");
    let fs = StdFs;
    let paths = LockPaths::for_dir(&root).expect("paths");
    let record = LockRecord::new("old-host", 999, "old-token", &|| old);
    write_lock_record(&paths, &record, &fs).expect("seed stale lock");

    // Now try to create with current time (fixed_clock -> 2026), should succeed as stale
    let ownership =
        create_lock_with(&root, "new-host", 111, &StdFs, &fixed_clock()).expect("takeover");
    assert!(!ownership.fresh);
}

#[test]
fn heartbeat_updates_timestamp_and_fails_on_token_mismatch() {
    let (_temp, root) = campaign_dir();
    let ownership = create_lock_with(&root, "host", 123, &StdFs, &fixed_clock()).expect("lock");
    // Successful heartbeat
    refresh_heartbeat_with(&root, &ownership.token, &StdFs, &fixed_clock()).expect("heartbeat ok");
    // Mismatch
    let err =
        refresh_heartbeat_with(&root, "wrong-token", &StdFs, &fixed_clock()).expect_err("mismatch");
    assert!(matches!(err, CoreError::IoFailure { op, .. } if op == "token-mismatch"));
}

#[test]
fn release_lock_only_removes_own_token() {
    let (_temp, root) = campaign_dir();
    let ownership = create_lock_with(&root, "host", 123, &StdFs, &fixed_clock()).expect("lock");
    release_lock_with(&root, &ownership.token, &StdFs).expect("release");
    assert!(!root.join(crate::lock::LOCK_FILE).exists());
    // Second release is no-op
    release_lock_with(&root, &ownership.token, &StdFs).expect("release again ok");
}

#[test]
fn takeover_aborts_if_token_changed() {
    let (_temp, root) = campaign_dir();
    // Seed stale lock
    let old = instant("2025-01-01T00:00:00Z");
    let fs = StdFs;
    let paths = LockPaths::for_dir(&root).expect("paths");
    let record = LockRecord::new("old-host", 999, "old-token", &|| old);
    write_lock_record(&paths, &record, &fs).expect("seed stale lock");

    // Takeover with wrong expected token should fail
    let err = takeover_with(
        &root,
        "wrong-token",
        "new-host",
        111,
        &StdFs,
        &fixed_clock(),
    )
    .expect_err("abort");
    assert!(matches!(err, CoreError::IoFailure { op, .. } if op == "token-changed"));
}

#[test]
fn lock_crash_during_create_keeps_no_partial_lock() {
    // Crash-injection: abort during create_lock should leave no stale lock file
    let (_temp, root) = campaign_dir();
    let fs = ScriptedFs::new().failing(Op::CreateTmp);
    let error = create_lock_with(&root, "host1", 123, &fs, &fixed_clock())
        .expect_err("lock should fail when create_tmp injected");
    // The shared commit step is reported under the lock owner, so a lock failure
    // never reads as a campaign-save failure.
    assert!(
        matches!(&error, CoreError::IoFailure { op, .. } if op == "lock-create-tmp"),
        "{error:?}"
    );
    // After the injected failure, the lock file must not exist or must be clean
    // (no partial lock was left behind)
    assert!(!root.join(crate::lock::LOCK_FILE).exists());
}

#[test]
fn lock_crash_during_create_at_write_tmp_keeps_no_live_lock() {
    // A torn tmp write must not publish a partial lock file.
    let (_temp, root) = campaign_dir();
    let fs = ScriptedFs::new().failing(Op::WriteTmp);
    create_lock_with(&root, "host1", 123, &fs, &fixed_clock())
        .expect_err("lock should fail when write-tmp injected");
    assert!(fs.recorded_ops().contains(&Op::WriteTmp));
    assert!(!root.join(crate::lock::LOCK_FILE).exists());
}

#[test]
fn lock_crash_during_create_at_sync_dir_leaves_a_complete_lock() {
    // The rename commits before the directory flush; a failed flush reports the
    // error but the new lock is already complete.
    let (_temp, root) = campaign_dir();
    let fs = ScriptedFs::new().failing(Op::SyncDir);
    let error = create_lock_with(&root, "host1", 123, &fs, &fixed_clock())
        .expect_err("lock should report the failed directory flush");
    assert!(
        matches!(&error, CoreError::IoFailure { op, .. } if op == "lock-sync-dir"),
        "{error:?}"
    );

    let content = fs::read_to_string(root.join(crate::lock::LOCK_FILE)).expect("lock file");
    let json: Value = serde_json::from_str(&content).expect("lock JSON");
    assert_eq!(json["host"].as_str(), Some("host1"));
    assert!(fs.recorded_ops().contains(&Op::SyncDir));
}

#[test]
fn lock_crash_during_heartbeat_is_atomic() {
    // Crash-injection: fail during heartbeat should not corrupt the lock
    let (_temp, root) = campaign_dir();
    let fs = ScriptedFs::new().failing(Op::SyncTmp);
    let ownership = create_lock_with(&root, "host1", 123, &StdFs, &fixed_clock()).expect("lock");
    refresh_heartbeat_with(&root, &ownership.token, &fs, &fixed_clock())
        .expect_err("heartbeat should fail when sync_tmp injected");
    // After the injected abort, the lock file should still exist and be owned by host1
    let content = fs::read_to_string(root.join(crate::lock::LOCK_FILE))
        .map_err(|e| panic!("lock file missing after failure: {}", e))
        .unwrap();
    let json: Value = serde_json::from_str(&content).unwrap();
    assert_eq!(json["host"].as_str(), Some("host1"));
    assert_eq!(json["token"].as_str(), Some(ownership.token.as_str()));
}

#[test]
fn lock_crash_during_takeover_is_atomic() {
    // Crash-injection: abort during takeover should not lose the original lock
    let (_temp, root) = campaign_dir();
    let fs = ScriptedFs::new().failing(Op::RenameTmpToLive);
    // Seed stale lock
    let old = instant("2025-01-01T00:00:00Z");
    let paths = LockPaths::for_dir(&root).expect("paths");
    let record = LockRecord::new("old-host", 999, "old-token", &|| old);
    write_lock_record(&paths, &record, &StdFs).expect("seed stale lock");

    // Attempt takeover with injected abort
    takeover_with(
        &root,
        "old-token", // match the original token
        "new-host",
        111,
        &fs,
        &fixed_clock(),
    )
    .expect_err("takeover should abort when rename injected");

    // The original lock must still exist with its original token
    let content = fs::read_to_string(root.join(crate::lock::LOCK_FILE))
        .map_err(|e| panic!("lock file missing after abort: {}", e))
        .unwrap();
    let json: Value = serde_json::from_str(&content).unwrap();
    assert_eq!(json["host"].as_str(), Some("old-host"));
    assert_eq!(json["token"].as_str(), Some("old-token"));
}

#[test]
fn lock_crash_during_release_is_atomic() {
    // Crash-injection: abort during release should not delete the lock
    let (_temp, root) = campaign_dir();
    let fs = ScriptedFs::new().failing(Op::RemoveStaleTmp);
    let ownership = create_lock_with(&root, "host1", 123, &StdFs, &fixed_clock()).expect("lock");
    release_lock_with(&root, &ownership.token, &fs)
        .expect_err("release should abort when remove-stale-tmp injected");
    // After the injected abort, the lock file should still exist
    assert!(root.join(crate::lock::LOCK_FILE).exists());
}
