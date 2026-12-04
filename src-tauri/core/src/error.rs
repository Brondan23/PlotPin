//! Typed error surface. Mirrors the TypeScript union in `src/storage/errors.ts`;
//! no domain type crosses IPC.

use serde::Serialize;

/// Every failure mode the persistence core can report.
///
/// `LockHeld` arrives with the cross-process lock (pp-00013); it is deliberately not
/// declared here yet.
#[derive(Debug, Serialize, thiserror::Error)]
#[serde(tag = "kind")]
pub enum CoreError {
    /// The campaign directory or a referenced asset path is unusable.
    #[error("invalid path: {detail}")]
    InvalidPath { detail: String },
    /// The document is not valid JSON or fails the frozen JSON Schema (S6).
    #[error("schema rejected: {detail}")]
    SchemaRejected { detail: String },
    /// A filesystem operation failed; `op` names the pipeline step.
    #[error("io failure during {op}: {errno}")]
    IoFailure { op: String, errno: String },
    /// Another instance holds the campaign lock; `details` contains the host, pid,
    /// startedAt and token that own the lock. The caller must not overwrite it
    /// unless it can take over (see pp-00013).
    #[error("lock held: host={host}, pid={pid}, startedAt={started_at}, token={token}")]
    LockHeld {
        host: String,
        pid: u32,
        #[serde(rename = "startedAt")]
        started_at: String,
        token: String,
    },
}

impl CoreError {
    pub(crate) fn invalid_path(detail: impl Into<String>) -> Self {
        Self::InvalidPath {
            detail: detail.into(),
        }
    }

    pub(crate) fn schema_rejected(detail: impl Into<String>) -> Self {
        Self::SchemaRejected {
            detail: detail.into(),
        }
    }

    pub(crate) fn io(op: &str, error: &std::io::Error) -> Self {
        Self::IoFailure {
            op: op.to_owned(),
            errno: error.to_string(),
        }
    }

    pub(crate) fn lock_held(
        host: impl Into<String>,
        pid: u32,
        started_at: impl Into<String>,
        token: impl Into<String>,
    ) -> Self {
        Self::LockHeld {
            host: host.into(),
            pid,
            started_at: started_at.into(),
            token: token.into(),
        }
    }
}
