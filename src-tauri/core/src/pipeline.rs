//! The injected filesystem and clock shared by every persistence step.
//!
//! Tests observe operation order, inject failures and control timestamps through
//! this one value instead of threading a filesystem/clock pair through each helper.

use time::OffsetDateTime;

use crate::fs_ops::FsOps;

pub(crate) struct Pipeline<'a> {
    pub(crate) fs: &'a dyn FsOps,
    pub(crate) now: &'a dyn Fn() -> OffsetDateTime,
}

impl<'a> Pipeline<'a> {
    pub(crate) fn new(fs: &'a dyn FsOps, now: &'a dyn Fn() -> OffsetDateTime) -> Self {
        Self { fs, now }
    }

    pub(crate) fn now(&self) -> OffsetDateTime {
        (self.now)()
    }
}
