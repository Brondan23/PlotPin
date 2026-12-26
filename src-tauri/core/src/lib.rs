#![forbid(unsafe_code)]
//! PlotPin persistence core (Storage Seam, Rust side).
//!
//! The public surface is deliberately small: save, load/recovery, restore and the
//! single-writer lock. Everything else (schema validation, containment, path
//! derivation, rotation, fsync, quarantine) is implementation detail, so the atomic
//! pipeline has exactly one owner (ADR-001).
//!
//! Invariants owned here: INV-1 (a crash at any instruction leaves the old or the new
//! complete `campaign.json`), the Rust half of INV-2 (invalid state never reaches the
//! writer) and the file-level half of INV-3 (every recovery/quarantine event is
//! recorded in `campaign.recovery-report.md` and corrupt evidence is never deleted).
//! The TypeScript domain loader keeps its own integrity check as a drift detector
//! before hydrating. See `docs/design/persistence-testing.md` for the case matrix.

mod asset;
mod atomic_write;
mod commit;
mod containment;
mod directory_scan;
mod error;
mod fs_ops;
mod gate;
mod integrity;
mod last_campaign;
mod load_campaign;
mod lock;
mod pipeline;
mod recovery_report;
mod schema;
mod timestamp;
mod validation;

#[cfg(any(test, feature = "test-support"))]
pub mod test_support;

pub use asset::{
    attach_asset, read_asset, AssetAttachReceipt, AssetPayload, AssetResponse, MediaType,
};
pub use atomic_write::{save_campaign, SaveReceipt};
pub use directory_scan::{list_campaign_dir, CampaignDirEntry};
pub use error::CoreError;
pub use gate::SaveGate;
pub use last_campaign::{read_last_campaign, remember_last_campaign};
pub use load_campaign::{load_campaign, restore_backup, LoadOutcome, RestoreReceipt};
pub use lock::{
    create_lock, inspect_lock, refresh_heartbeat, release_lock, takeover, LockOwnership, LockStatus,
};
