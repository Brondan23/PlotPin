//! In-process save serialization.
//!
//! The atomic pipeline assumes a single writer. The TypeScript saver is single-flight,
//! but the guarantee belongs at the core so a future caller cannot interleave tmp
//! creation with another save. Cross-process locking is pp-00013.

use std::path::Path;
use std::sync::{Arc, Mutex};

use crate::atomic_write::save_campaign;
use crate::error::CoreError;
use crate::SaveReceipt;

#[derive(Debug, Default, Clone)]
pub struct SaveGate {
    lock: Arc<Mutex<()>>,
}

impl SaveGate {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn save(&self, dir: &Path, json: &str) -> Result<SaveReceipt, CoreError> {
        self.exclusive(|| save_campaign(dir, json))
    }

    /// Run `operation` with no other save in flight in this process.
    pub(crate) fn exclusive<T>(&self, operation: impl FnOnce() -> T) -> T {
        let _guard = self
            .lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        operation()
    }
}
