//! Structural validation against the frozen `campaign.json` schema (S6).
//!
//! The schema file is embedded at compile time so the Rust writer validates exactly
//! the grammar the TypeScript side validates — there is no copy that can drift.
//! Structural validation only: referential integrity (S3) is a load concern and lives
//! in `integrity.rs`, where the reader classifies quarantine vs. hard failure. The
//! TypeScript writer guard still checks S3 before IPC (paper §2.2 step 1), and the
//! domain loader re-checks after a load as a drift detector.

use std::sync::LazyLock;

use serde_json::Value;

use crate::error::CoreError;

/// The frozen grammar (pp-00004). Embedded, not copied.
const CAMPAIGN_SCHEMA_JSON: &str = include_str!("../../../schemas/campaign.schema.v1.json");

/// Highest number of schema issues reported in one rejection detail.
const MAX_REPORTED_ISSUES: usize = 5;

static VALIDATOR: LazyLock<jsonschema::Validator> = LazyLock::new(|| {
    let schema: Value = serde_json::from_str(CAMPAIGN_SCHEMA_JSON)
        .expect("the embedded campaign schema must be valid JSON");
    jsonschema::validator_for(&schema).expect("the embedded campaign schema must compile")
});

/// Parse and validate a campaign document.
///
/// Returns the parsed value on success (the caller writes the original text, so this
/// value is only used for containment checks). Validation happens before any
/// filesystem operation.
pub(crate) fn validate_document_text(json: &str) -> Result<Value, CoreError> {
    let value: Value = serde_json::from_str(json).map_err(|error| {
        CoreError::schema_rejected(format!(
            "campaign.json could not be parsed as JSON: {error}"
        ))
    })?;

    if !value.is_object() {
        return Err(CoreError::schema_rejected(
            "campaign.json must contain a single JSON object at the top level",
        ));
    }

    let issues: Vec<String> = VALIDATOR
        .iter_errors(&value)
        .take(MAX_REPORTED_ISSUES)
        .map(|error| {
            let path = error.instance_path().to_string();
            let location = if path.is_empty() {
                "(root)".to_owned()
            } else {
                path
            };
            format!("{location}: {error}")
        })
        .collect();

    if issues.is_empty() {
        return Ok(value);
    }

    Err(CoreError::schema_rejected(issues.join(" | ")))
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::validate_document_text;
    use crate::error::CoreError;
    use crate::test_support::minimal_document;

    fn document() -> Value {
        serde_json::from_str(&minimal_document()).expect("test document must be JSON")
    }

    fn rejection_detail(value: &Value) -> String {
        match validate_document_text(&value.to_string()) {
            Err(CoreError::SchemaRejected { detail }) => detail,
            other => panic!("expected SchemaRejected, got {other:?}"),
        }
    }

    fn assert_rejected(value: &Value) {
        let detail = rejection_detail(value);
        assert!(!detail.is_empty(), "rejection detail must be readable");
    }

    fn with_link(mut value: Value) -> Value {
        value["journalLinks"] = json!([{
            "id": "55555555-5555-4555-8555-555555555555",
            "fromId": "33333333-3333-4333-8333-333333333333",
            "toId": "44444444-4444-4444-8444-444444444444",
            "label": "foreshadows"
        }]);
        value
    }

    fn with_route(mut value: Value) -> Value {
        value["routes"] = json!([{
            "id": "66666666-6666-4666-8666-666666666666",
            "mapId": "22222222-2222-4222-8222-222222222222",
            "name": "Road",
            "points": [{ "x": 0, "y": 0 }, { "x": 5, "y": 5 }],
            "createdAt": "2026-01-01T00:00:00Z",
            "updatedAt": "2026-01-01T00:00:00Z"
        }]);
        value
    }

    #[test]
    fn sc1_frozen_schema_compiles() {
        // Building the validator happens through the first validation; both calls must
        // pass, proving the embedded grammar compiles under draft 2020-12.
        assert!(validate_document_text(&minimal_document()).is_ok());
        assert!(validate_document_text(&minimal_document()).is_ok());
    }

    #[test]
    fn sc2_accepts_minimal_valid_document() {
        assert!(validate_document_text(&minimal_document()).is_ok());
    }

    #[test]
    fn sc3_accepts_unknown_fields_top_level_and_nested() {
        let mut value = document();
        value["futureTopLevel"] = json!({ "anything": [1, 2, 3] });
        value["markers"][0]["futureNested"] = json!("kept");
        assert!(validate_document_text(&value.to_string()).is_ok());
    }

    #[test]
    fn sc4_rejects_malformed_json() {
        match validate_document_text("{ not json") {
            Err(CoreError::SchemaRejected { detail }) => {
                assert!(detail.contains("could not be parsed"), "detail: {detail}");
            }
            other => panic!("expected SchemaRejected, got {other:?}"),
        }
    }

    #[test]
    fn sc5_rejects_non_object_roots() {
        for text in ["[]", "\"text\"", "42", "null"] {
            match validate_document_text(text) {
                Err(CoreError::SchemaRejected { detail }) => {
                    assert!(detail.contains("single JSON object"), "detail: {detail}");
                }
                other => panic!("expected SchemaRejected for {text}, got {other:?}"),
            }
        }
    }

    #[test]
    fn sc6_rejects_wrong_schema_version() {
        for version in [json!(2), json!(0), json!("1")] {
            let mut value = document();
            value["schemaVersion"] = version;
            assert_rejected(&value);
        }
    }

    #[test]
    fn sc7_rejects_each_missing_top_level_key() {
        for key in [
            "schemaVersion",
            "meta",
            "maps",
            "markers",
            "panels",
            "journalLinks",
            "routes",
            "partyPosition",
        ] {
            let mut value = document();
            value.as_object_mut().expect("object").remove(key);
            assert_rejected(&value);
        }
    }

    #[test]
    fn sc8_rejects_each_missing_required_entity_key() {
        let cases: Vec<(&str, Value)> = vec![
            ("meta", {
                let mut v = document();
                v["meta"].as_object_mut().expect("object").remove("id");
                v
            }),
            ("maps", {
                let mut v = document();
                v["maps"][0]
                    .as_object_mut()
                    .expect("object")
                    .remove("imageWidth");
                v
            }),
            ("markers", {
                let mut v = document();
                v["markers"][0]
                    .as_object_mut()
                    .expect("object")
                    .remove("geometry");
                v
            }),
            ("panels", {
                let mut v = document();
                v["panels"][0]
                    .as_object_mut()
                    .expect("object")
                    .remove("bodyMarkdown");
                v
            }),
            ("journalLinks", {
                let mut v = with_link(document());
                v["journalLinks"][0]
                    .as_object_mut()
                    .expect("object")
                    .remove("label");
                v
            }),
            ("routes", {
                let mut v = with_route(document());
                v["routes"][0]
                    .as_object_mut()
                    .expect("object")
                    .remove("points");
                v
            }),
            ("partyPosition", {
                let mut v = document();
                v["partyPosition"]
                    .as_object_mut()
                    .expect("object")
                    .remove("history");
                v
            }),
        ];
        for (entity, value) in cases {
            assert_rejected(&value);
            assert!(
                !rejection_detail(&value).is_empty(),
                "missing key in {entity} must be reported"
            );
        }
    }

    #[test]
    fn sc9_rejects_wrong_scalar_types() {
        let mutations: Vec<(&str, Value)> = vec![
            ("initialView.x", {
                let mut v = document();
                v["maps"][0]["initialView"]["x"] = json!("1");
                v
            }),
            ("imageWidth", {
                let mut v = document();
                v["maps"][0]["imageWidth"] = json!(0);
                v
            }),
            ("zoom", {
                let mut v = document();
                v["maps"][0]["initialView"]["zoom"] = json!(0);
                v
            }),
            ("empty name", {
                let mut v = document();
                v["markers"][0]["name"] = json!("");
                v
            }),
            ("empty imagePath", {
                let mut v = document();
                v["maps"][0]["imagePath"] = json!("");
                v
            }),
        ];
        for (label, value) in mutations {
            assert_rejected(&value);
            assert!(
                !rejection_detail(&value).is_empty(),
                "mutation {label} must be reported"
            );
        }
    }

    #[test]
    fn sc10_rejects_unknown_category() {
        let mut value = document();
        value["markers"][0]["category"] = json!("dragon");
        assert_rejected(&value);
    }

    #[test]
    fn sc11_rejects_invalid_geometry() {
        let geometries = [
            json!({ "type": "area", "points": [] }),
            json!({ "type": "point", "y": 1 }),
            json!({ "type": "point", "x": "1", "y": 1 }),
        ];
        for geometry in geometries {
            let mut value = document();
            value["markers"][0]["geometry"] = geometry;
            assert_rejected(&value);
        }
    }

    #[test]
    fn sc12_rejects_duplicate_panel_ids() {
        let mut value = document();
        value["markers"][0]["panelIds"] = json!([
            "44444444-4444-4444-8444-444444444444",
            "44444444-4444-4444-8444-444444444444"
        ]);
        assert_rejected(&value);
    }

    #[test]
    fn sc13_rejects_invalid_uuid_and_timestamp() {
        let mut value = document();
        value["meta"]["id"] = json!("not-a-uuid");
        assert_rejected(&value);

        let mut value = document();
        value["meta"]["createdAt"] = json!("yesterday");
        assert_rejected(&value);
    }

    #[test]
    fn sc14_player_visible_is_absent_by_default_and_must_be_boolean() {
        // Absent stays absent and is accepted (S7 fail-safe).
        assert!(validate_document_text(&minimal_document()).is_ok());

        let mut value = document();
        value["markers"][0]["playerVisible"] = json!("false");
        assert_rejected(&value);

        value["markers"][0]["playerVisible"] = json!(false);
        assert!(validate_document_text(&value.to_string()).is_ok());

        // S9: panels accept the tri-state (absent stays absent), and the key is typed.
        let mut value = document();
        value["panels"][0]["playerVisible"] = json!(false);
        assert!(validate_document_text(&value.to_string()).is_ok());
        value["panels"][0]["playerVisible"] = json!(true);
        assert!(validate_document_text(&value.to_string()).is_ok());
        value["panels"][0]["playerVisible"] = json!("false");
        assert_rejected(&value);
    }

    #[test]
    fn sc15_accepts_null_and_iso_visited_at() {
        let mut value = document();
        value["markers"][0]["visitedAt"] = json!("2026-02-03T04:05:06+01:00");
        assert!(validate_document_text(&value.to_string()).is_ok());

        value["markers"][0]["visitedAt"] = json!(null);
        assert!(validate_document_text(&value.to_string()).is_ok());
    }

    #[test]
    fn sc16_rejection_detail_names_the_path() {
        let mut value = document();
        value["meta"]["name"] = json!("");
        let detail = rejection_detail(&value);
        assert!(detail.contains("/meta/name"), "detail: {detail}");
    }
}
