//! The injected filesystem/clock and the campaign-folder paths every persistence
//! step needs.
//!
//! Tests observe operation order, inject failures and control timestamps through
//! the [`Pipeline`] instead of threading a filesystem/clock pair through each
//! helper. [`CampaignWorkspace`] bundles that pipeline with the folder's derived
//! paths, so the pair travels as one value instead of two parameters everywhere.

use std::ops::Deref;
use std::path::{Path, PathBuf};

use time::OffsetDateTime;

use crate::error::CoreError;
use crate::fs_ops::FsOps;

const LIVE_FILE: &str = "campaign.json";
const TMP_FILE: &str = "campaign.json.tmp";
const BAK_FILE: &str = "campaign.json.bak";
const BAK_META_FILE: &str = "campaign.json.bak.meta";
const REPORT_FILE: &str = "campaign.recovery-report.md";

/// Filesystem + clock injected into every persistence step.
pub(crate) struct Pipeline<'a> {
    pub(crate) fs: &'a dyn FsOps,
    pub(crate) clock: &'a dyn Fn() -> OffsetDateTime,
}

impl<'a> Pipeline<'a> {
    pub(crate) fn new(fs: &'a dyn FsOps, clock: &'a dyn Fn() -> OffsetDateTime) -> Self {
        Self { fs, clock }
    }

    pub(crate) fn now(&self) -> OffsetDateTime {
        (self.clock)()
    }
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

/// The [`Pipeline`] plus the [`CampaignPaths`] of one folder, as a single value.
///
/// Derefs to the pipeline, so steps read `workspace.fs` / `workspace.now()` and
/// reach the folder's files through `workspace.paths`.
pub(crate) struct CampaignWorkspace<'a> {
    pub(crate) pipeline: &'a Pipeline<'a>,
    pub(crate) paths: &'a CampaignPaths,
}

impl<'a> CampaignWorkspace<'a> {
    pub(crate) fn new(pipeline: &'a Pipeline<'a>, paths: &'a CampaignPaths) -> Self {
        Self { pipeline, paths }
    }
}

impl<'a> Deref for CampaignWorkspace<'a> {
    type Target = Pipeline<'a>;

    fn deref(&self) -> &Self::Target {
        self.pipeline
    }
}
