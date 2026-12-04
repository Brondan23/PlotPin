#![forbid(unsafe_code)]
//! PlotPin persistence core (Storage Seam, Rust side).
//!
//! One deep public function — [`save_campaign`] — plus [`SaveGate`] for in-process
//! serialization. Everything else (schema validation, containment, path derivation,
//! rotation, fsync) is implementation detail, so the production surface stays small
//! and the atomic pipeline has exactly one owner (ADR-001).
//!
//! Invariants owned here: INV-1 (a crash at any instruction leaves the old or the new
//! complete `campaign.json`) and the Rust half of INV-2 (invalid state never reaches
//! the writer). See `docs/design/persistence-testing.md` for the case matrix.

mod atomic_write;
mod containment;
mod error;
mod fs_ops;
mod gate;
mod lock;
mod schema;

#[cfg(any(test, feature = "test-support"))]
pub mod test_support;

pub use atomic_write::{save_campaign, SaveReceipt};
pub use error::CoreError;
pub use gate::SaveGate;
pub use lock::{create_lock, refresh_heartbeat, release_lock, takeover, LockOwnership};
