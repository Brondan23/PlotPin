//! One candidate-document validation rule for load and rotation.
//!
//! A campaign document is structurally valid when it parses, matches the frozen
//! JSON Schema, and every referenced asset path resolves inside the campaign folder.
//! Deep referential integrity (S3) stays a load-time concern with per-entity
//! quarantine; both callers share this rule so their notions of "valid" cannot drift.

use std::path::Path;

use serde_json::Value;

use crate::containment::check_asset_paths;
use crate::error::CoreError;
use crate::schema::validate_document_text;

pub(crate) fn validate_campaign(root: &Path, text: &str) -> Result<Value, CoreError> {
    let document = validate_document_text(text)?;
    check_asset_paths(root, &document)?;
    Ok(document)
}
