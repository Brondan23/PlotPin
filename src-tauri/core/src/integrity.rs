//! Referential integrity for the load/recovery pipeline (Tech Spec S3, INV-3).
//!
//! The TypeScript binding (`src/domain/schema.ts`) is the writer-side guard. This
//! module is the reader-side twin: it classifies findings into *quarantine* (drop
//! the dangling reference, report it, continue) and *hard* (the document cannot be
//! hydrated coherently, so the caller must fall back to `.bak` or Safe Mode).
//!
//! Two implementations of S3 could drift, so the rules and their names mirror the
//! TypeScript `IntegrityRule` union exactly.

use serde::Serialize;
use serde_json::{Map, Value};

/// How the loader must treat an integrity finding.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum IntegritySeverity {
    /// Drop the dangling reference (or the entity that cannot exist without it),
    /// record the disposition in the recovery report, and continue.
    Quarantine,
    /// The document cannot be hydrated coherently; fall back to `.bak`/Safe Mode.
    Hard,
}

/// One referential-integrity finding, with enough detail for the recovery report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IntegrityIssue {
    pub(crate) path: String,
    pub(crate) rule: String,
    pub(crate) message: String,
    pub(crate) severity: IntegritySeverity,
}

impl IntegrityIssue {
    fn quarantine(path: impl Into<String>, rule: &str, message: impl Into<String>) -> Self {
        Self {
            path: path.into(),
            rule: format!("integrity:{rule}"),
            message: message.into(),
            severity: IntegritySeverity::Quarantine,
        }
    }

    fn hard(path: impl Into<String>, rule: &str, message: impl Into<String>) -> Self {
        Self {
            path: path.into(),
            rule: format!("integrity:{rule}"),
            message: message.into(),
            severity: IntegritySeverity::Hard,
        }
    }
}

/// Check a schema-validated document for referential defects.
pub(crate) fn check(doc: &Value) -> Vec<IntegrityIssue> {
    let mut issues = Vec::new();
    check_duplicate_ids(doc, &mut issues);
    check_references(doc, &mut issues);
    issues
}

/// True when the loader cannot continue in place.
pub(crate) fn has_hard_failure(issues: &[IntegrityIssue]) -> bool {
    issues
        .iter()
        .any(|issue| issue.severity == IntegritySeverity::Hard)
}

/// Remove every quarantinable dangling reference, returning the dispositions.
///
/// Call only when there is no hard finding: removing entities cannot repair a
/// duplicate identity or an empty map list.
pub(crate) fn quarantine(doc: &mut Value) -> Vec<IntegrityIssue> {
    let mut issues = Vec::new();
    let valid_maps = id_set(doc, "maps");
    let valid_panels = id_set(doc, "panels");

    quarantine_markers(doc, &valid_maps, &valid_panels, &mut issues);
    quarantine_links(doc, &mut issues);
    quarantine_routes(doc, &valid_maps, &mut issues);
    quarantine_party_position(doc, &valid_maps, &mut issues);
    issues
}

fn check_duplicate_ids(doc: &Value, issues: &mut Vec<IntegrityIssue>) {
    let mut seen: Vec<(String, String)> = Vec::new();
    for (collection, label) in [
        ("maps", "Map"),
        ("panels", "Panel"),
        ("markers", "Pin"),
        ("journalLinks", "Event Link"),
        ("routes", "Route"),
    ] {
        for (index, item) in items(doc, collection).iter().enumerate() {
            let Some(id) = item.get("id").and_then(Value::as_str) else {
                continue;
            };
            let path = format!("/{collection}/{index}");
            if let Some((_, first_path)) = seen.iter().find(|(seen_id, _)| seen_id == id) {
                issues.push(IntegrityIssue::hard(
                    path,
                    "duplicate-id",
                    format!("{label} uses duplicate id \"{id}\" (already at {first_path})"),
                ));
            } else {
                seen.push((id.to_owned(), path));
            }
        }
    }
}

fn check_references(doc: &Value, issues: &mut Vec<IntegrityIssue>) {
    let maps = id_set(doc, "maps");
    let panels = id_set(doc, "panels");

    for (index, marker) in items(doc, "markers").iter().enumerate() {
        let path = format!("/markers/{index}");
        if !maps.contains(&string_field(marker, "mapId")) {
            issues.push(IntegrityIssue::quarantine(
                format!("{path}/mapId"),
                "orphan-marker-map",
                format!(
                    "Pin \"{}\" references a missing Map",
                    string_field(marker, "name")
                ),
            ));
        }
        for (panel_index, panel_id) in array_strings(marker, "panelIds").iter().enumerate() {
            if !panels.contains(panel_id) {
                issues.push(IntegrityIssue::quarantine(
                    format!("{path}/panelIds/{panel_index}"),
                    "orphan-marker-panel",
                    format!(
                        "Pin \"{}\" references a missing panel",
                        string_field(marker, "name")
                    ),
                ));
            }
        }
    }

    let entities = entity_ids(doc);
    for (index, link) in items(doc, "journalLinks").iter().enumerate() {
        let path = format!("/journalLinks/{index}");
        if !entities.contains(&string_field(link, "fromId")) {
            issues.push(IntegrityIssue::quarantine(
                format!("{path}/fromId"),
                "orphan-link-endpoint",
                "Event Link references a missing source",
            ));
        }
        if !entities.contains(&string_field(link, "toId")) {
            issues.push(IntegrityIssue::quarantine(
                format!("{path}/toId"),
                "orphan-link-endpoint",
                "Event Link references a missing target",
            ));
        }
    }

    for (index, route) in items(doc, "routes").iter().enumerate() {
        if !maps.contains(&string_field(route, "mapId")) {
            issues.push(IntegrityIssue::quarantine(
                format!("/routes/{index}/mapId"),
                "orphan-route-map",
                format!(
                    "Route \"{}\" references a missing Map",
                    string_field(route, "name")
                ),
            ));
        }
    }

    let party = doc.get("partyPosition").unwrap_or(&Value::Null);
    if !maps.contains(&string_field(party, "mapId")) {
        issues.push(IntegrityIssue::quarantine(
            "/partyPosition/mapId",
            "orphan-party-map",
            "party position references a missing Map",
        ));
    }
    for (index, entry) in array_items(party, "history").iter().enumerate() {
        if !maps.contains(&string_field(entry, "mapId")) {
            issues.push(IntegrityIssue::quarantine(
                format!("/partyPosition/history/{index}/mapId"),
                "orphan-party-map",
                "party position history references a missing Map",
            ));
        }
    }
}

fn quarantine_markers(
    doc: &mut Value,
    maps: &[String],
    panels: &[String],
    issues: &mut Vec<IntegrityIssue>,
) {
    let Some(markers) = doc.get_mut("markers").and_then(Value::as_array_mut) else {
        return;
    };

    let mut kept: Vec<Value> = Vec::with_capacity(markers.len());
    for (index, mut marker) in std::mem::take(markers).into_iter().enumerate() {
        let path = format!("/markers/{index}");
        let marker_name = string_field(&marker, "name");
        if !maps.contains(&string_field(&marker, "mapId")) {
            issues.push(IntegrityIssue::quarantine(
                format!("{path}/mapId"),
                "orphan-marker-map",
                format!("Pin \"{marker_name}\" references a missing Map"),
            ));
            continue;
        }

        if let Some(panel_ids) = marker.get_mut("panelIds").and_then(Value::as_array_mut) {
            let mut kept_panels = Vec::with_capacity(panel_ids.len());
            for (panel_index, panel_id) in std::mem::take(panel_ids).into_iter().enumerate() {
                let id = panel_id.as_str().unwrap_or_default().to_owned();
                if panels.contains(&id) {
                    kept_panels.push(panel_id);
                } else {
                    issues.push(IntegrityIssue::quarantine(
                        format!("{path}/panelIds/{panel_index}"),
                        "orphan-marker-panel",
                        format!("Pin \"{marker_name}\" references a missing panel"),
                    ));
                }
            }
            *panel_ids = kept_panels;
        }
        kept.push(marker);
    }
    *markers = kept;
}

fn quarantine_links(doc: &mut Value, issues: &mut Vec<IntegrityIssue>) {
    let entities = entity_ids(doc);
    let Some(links) = doc.get_mut("journalLinks").and_then(Value::as_array_mut) else {
        return;
    };

    let mut kept: Vec<Value> = Vec::with_capacity(links.len());
    for (index, link) in std::mem::take(links).into_iter().enumerate() {
        let path = format!("/journalLinks/{index}");
        let from_ok = entities.contains(&string_field(&link, "fromId"));
        let to_ok = entities.contains(&string_field(&link, "toId"));
        if !from_ok {
            issues.push(IntegrityIssue::quarantine(
                format!("{path}/fromId"),
                "orphan-link-endpoint",
                "Event Link references a missing source",
            ));
        }
        if !to_ok {
            issues.push(IntegrityIssue::quarantine(
                format!("{path}/toId"),
                "orphan-link-endpoint",
                "Event Link references a missing target",
            ));
        }
        if from_ok && to_ok {
            kept.push(link);
        }
    }
    *links = kept;
}

fn quarantine_routes(doc: &mut Value, maps: &[String], issues: &mut Vec<IntegrityIssue>) {
    let Some(routes) = doc.get_mut("routes").and_then(Value::as_array_mut) else {
        return;
    };

    let mut kept: Vec<Value> = Vec::with_capacity(routes.len());
    for (index, route) in std::mem::take(routes).into_iter().enumerate() {
        if maps.contains(&string_field(&route, "mapId")) {
            kept.push(route);
        } else {
            issues.push(IntegrityIssue::quarantine(
                format!("/routes/{index}/mapId"),
                "orphan-route-map",
                format!(
                    "Route \"{}\" references a missing Map",
                    string_field(&route, "name")
                ),
            ));
        }
    }
    *routes = kept;
}

fn quarantine_party_position(doc: &mut Value, maps: &[String], issues: &mut Vec<IntegrityIssue>) {
    let Some(party) = doc.get_mut("partyPosition").and_then(Value::as_object_mut) else {
        return;
    };
    if !maps.contains(&string_field_in_map(party, "mapId")) {
        issues.push(IntegrityIssue::quarantine(
            "/partyPosition/mapId",
            "orphan-party-map",
            "party position references a missing Map",
        ));
        if let Some(first_map) = maps.first() {
            party.insert("mapId".to_owned(), Value::String(first_map.clone()));
        }
    }

    if let Some(history) = party.get_mut("history").and_then(Value::as_array_mut) {
        let mut kept = Vec::with_capacity(history.len());
        for (index, entry) in std::mem::take(history).into_iter().enumerate() {
            if maps.contains(&string_field(&entry, "mapId")) {
                kept.push(entry);
            } else {
                issues.push(IntegrityIssue::quarantine(
                    format!("/partyPosition/history/{index}/mapId"),
                    "orphan-party-map",
                    "party position history references a missing Map",
                ));
            }
        }
        *history = kept;
    }
}

fn items<'a>(doc: &'a Value, key: &str) -> &'a [Value] {
    doc.get(key)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

fn array_items<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value
        .get(key)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

fn id_set(doc: &Value, key: &str) -> Vec<String> {
    items(doc, key)
        .iter()
        .filter_map(|item| item.get("id").and_then(Value::as_str))
        .map(str::to_owned)
        .collect()
}

fn entity_ids(doc: &Value) -> Vec<String> {
    let mut ids = id_set(doc, "maps");
    ids.extend(id_set(doc, "panels"));
    ids.extend(id_set(doc, "markers"));
    ids
}

fn string_field(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn string_field_in_map(value: &Map<String, Value>, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn array_strings(value: &Value, key: &str) -> Vec<String> {
    value
        .get(key)
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::{check, has_hard_failure, quarantine};
    use crate::test_support::minimal_document;

    fn document() -> Value {
        serde_json::from_str(&minimal_document()).expect("document")
    }

    #[test]
    fn in1_clean_document_has_no_findings() {
        let issues = check(&document());
        assert!(issues.is_empty(), "{issues:?}");
    }

    #[test]
    fn in2_orphan_panel_id_is_quarantined_and_removed() {
        let mut doc = document();
        doc["markers"][0]["panelIds"] = json!(["00000000-0000-4000-8000-000000000000"]);
        let mut issues = check(&doc);
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].rule, "integrity:orphan-marker-panel");
        assert!(!has_hard_failure(&issues));

        let removed = quarantine(&mut doc);
        assert_eq!(removed.len(), 1);
        assert_eq!(doc["markers"][0]["panelIds"], json!([]));
        issues.clear();
    }

    #[test]
    fn in3_orphan_link_endpoint_is_quarantined_with_the_link() {
        let mut doc = document();
        doc["journalLinks"] = json!([{
            "id": "55555555-5555-4555-8555-555555555555",
            "fromId": "33333333-3333-4333-8333-333333333333",
            "toId": "00000000-0000-4000-8000-000000000000",
            "label": "leads to"
        }]);

        let issues = check(&doc);
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].rule, "integrity:orphan-link-endpoint");

        quarantine(&mut doc);
        assert_eq!(doc["journalLinks"], json!([]));
    }

    #[test]
    fn in4_duplicate_id_is_a_hard_failure() {
        let mut doc = document();
        doc["markers"][0]["id"] = json!("22222222-2222-4222-8222-222222222222");
        let issues = check(&doc);
        assert!(has_hard_failure(&issues), "{issues:?}");
        assert_eq!(issues[0].rule, "integrity:duplicate-id");
    }

    #[test]
    fn in5_orphan_party_map_repoints_to_the_first_map() {
        let mut doc = document();
        doc["partyPosition"]["mapId"] = json!("00000000-0000-4000-8000-000000000000");
        let issues = check(&doc);
        assert_eq!(issues.len(), 1);

        quarantine(&mut doc);
        assert_eq!(doc["partyPosition"]["mapId"], doc["maps"][0]["id"]);
    }

    #[test]
    fn in6_removing_an_orphan_pin_removes_links_that_referenced_it() {
        let mut doc = document();
        doc["maps"] = json!([]);
        // Schema validation rejects an empty maps array before integrity runs in the
        // production pipeline; this test only exercises the quarantine order.
        let issues = check(&doc);
        assert!(issues
            .iter()
            .any(|issue| issue.rule == "integrity:orphan-marker-map"));

        quarantine(&mut doc);
        assert_eq!(doc["markers"], json!([]));
        assert_eq!(doc["journalLinks"], json!([]));
    }
}
