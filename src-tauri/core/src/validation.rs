//! One candidate-document hydratability rule for load and rotation.
//!
//! A document is *hydratable* when it parses, matches the frozen JSON Schema, every
//! referenced asset path resolves inside the campaign folder, and it has no **hard**
//! referential-integrity finding (S3). Quarantine-class findings — dangling references
//! the loader can repair and report — do not block hydration, so they also do not block
//! rotation into `.bak`.
//!
//! Load classification and rotation share [`assess_candidate`]: rotation asks
//! [`hydration_refusal`] (the same rule, with the reason for a refusal attached),
//! while the loader splits the same assessment into clean, quarantined or failed. A
//! single assessment path means their notions of "valid enough to trust" cannot
//! drift. The save guard deliberately stays narrower ([`validate_campaign`] = schema
//! + containment): a writer must not reject a document the loader would hydrate.

use std::path::Path;

use serde_json::Value;

use crate::containment::check_asset_paths;
use crate::error::CoreError;
use crate::integrity::{self, IntegrityIssue, IntegritySeverity};
use crate::schema::validate_document_text;

/// A candidate that passed the structural checks, with its integrity findings.
///
/// Quarantine-class findings have already been repaired in `document`; a hard finding
/// leaves it untouched (the caller must fall back to `.bak` or Safe Mode).
pub(crate) struct AssessedCandidate {
    pub(crate) document: Value,
    pub(crate) issues: Vec<IntegrityIssue>,
}

/// Parse, validate and classify one candidate file.
pub(crate) fn assess_candidate(root: &Path, text: &str) -> Result<AssessedCandidate, CoreError> {
    let mut document = validate_campaign(root, text)?;
    let issues = integrity::sanitize(&mut document);
    Ok(AssessedCandidate { document, issues })
}

/// The one hydratability rule: schema + containment + no hard integrity finding.
///
/// `Ok` means the file may hydrate, so rotation may let it displace `.bak`.
/// `Err` carries the operator-facing reason for the refusal — the parser or
/// containment detail, or the first hard finding — because the caller writes that
/// reason into the evidence report. Swallowing it would leave a preserved live file
/// with no explanation of why it was not trusted.
///
/// Quarantine-class findings do not refuse: the loader repairs them and records one
/// disposition per finding.
pub(crate) fn hydration_refusal(root: &Path, text: &str) -> Result<(), String> {
    let candidate = assess_candidate(root, text).map_err(|error| error.to_string())?;
    match candidate
        .issues
        .iter()
        .find(|issue| issue.severity == IntegritySeverity::Hard)
    {
        Some(issue) => Err(format!("{} at {}", issue.message, issue.path)),
        None => Ok(()),
    }
}

/// Structural validity only: schema + asset-path containment. Consumed by the writer
/// guard, which re-validates every save (the Rust half of INV-2).
pub(crate) fn validate_campaign(root: &Path, text: &str) -> Result<Value, CoreError> {
    let document = validate_document_text(text)?;
    check_asset_paths(root, &document)?;
    Ok(document)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use serde_json::{json, Value};
    use tempfile::TempDir;

    use super::{assess_candidate, hydration_refusal};
    use crate::test_support::{
        hard_integrity_document, minimal_document, quarantine_only_document,
    };

    fn campaign_dir() -> (TempDir, PathBuf) {
        let temp = TempDir::new().expect("temp dir");
        let root = temp.path().canonicalize().expect("canonical temp dir");
        (temp, root)
    }

    fn document_with(mutate: impl FnOnce(&mut Value)) -> String {
        let mut value: Value = serde_json::from_str(&minimal_document()).expect("document");
        mutate(&mut value);
        format!("{value:#}\n")
    }

    #[test]
    fn hy1_a_clean_document_is_hydratable() {
        let (_temp, root) = campaign_dir();
        assert!(hydration_refusal(&root, &minimal_document()).is_ok());
    }

    #[test]
    fn hy2_a_schema_invalid_document_is_not_hydratable() {
        let (_temp, root) = campaign_dir();
        assert!(hydration_refusal(&root, "{ not json").is_err());
    }

    #[test]
    fn hy3_a_containment_violation_is_not_hydratable() {
        let (_temp, root) = campaign_dir();
        let text = document_with(|value| value["maps"][0]["imagePath"] = json!("../../etc/passwd"));
        assert!(hydration_refusal(&root, &text).is_err());
    }

    #[test]
    fn hy4_a_hard_integrity_finding_is_not_hydratable() {
        let (_temp, root) = campaign_dir();
        let reason = hydration_refusal(&root, &hard_integrity_document())
            .expect_err("a hard finding must refuse hydration");
        assert!(
            reason.contains("duplicate") && reason.contains("/markers/0"),
            "{reason}"
        );
    }

    #[test]
    fn hy5_a_quarantine_class_finding_stays_hydratable_and_is_repaired() {
        let (_temp, root) = campaign_dir();
        let text = quarantine_only_document();

        assert!(hydration_refusal(&root, &text).is_ok());
        let assessed = assess_candidate(&root, &text).expect("assessment");
        assert_eq!(assessed.issues.len(), 1);
        assert_eq!(assessed.document["markers"][0]["panelIds"], json!([]));
    }
}
