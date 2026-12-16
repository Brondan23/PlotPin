//! Asset-path containment (Architecture Doc §6).
//!
//! A campaign folder is user-shareable data, so every referenced asset path must
//! resolve inside it. The check is syntactic first (portable across hosts) and then
//! canonical, which catches symlink escapes. Save must not require every asset to
//! exist yet, so a missing tail is allowed as long as its nearest existing ancestor
//! stays inside the campaign folder.

use std::path::{Component, Path};

use serde_json::Value;

use crate::error::CoreError;

/// Validate every `maps[].imagePath` and `panels[].assetPaths[]`.
///
/// `root` must already be canonical (see `CampaignPaths::for_dir`).
pub(crate) fn check_asset_paths(root: &Path, doc: &Value) -> Result<(), CoreError> {
    for (pointer, raw) in referenced_asset_paths(doc) {
        check_one(root, raw).map_err(|error| match error {
            CoreError::InvalidPath { detail } => {
                CoreError::invalid_path(format!("{pointer}: {detail}"))
            }
            other => other,
        })?;
    }
    Ok(())
}

/// Asset paths in document order, paired with their JSON pointer for messages.
fn referenced_asset_paths(doc: &Value) -> Vec<(String, &str)> {
    let mut found = Vec::new();

    if let Some(maps) = doc.get("maps").and_then(Value::as_array) {
        for (index, map) in maps.iter().enumerate() {
            if let Some(path) = map.get("imagePath").and_then(Value::as_str) {
                found.push((format!("/maps/{index}/imagePath"), path));
            }
        }
    }

    if let Some(panels) = doc.get("panels").and_then(Value::as_array) {
        for (panel_index, panel) in panels.iter().enumerate() {
            if let Some(paths) = panel.get("assetPaths").and_then(Value::as_array) {
                for (asset_index, path) in paths.iter().enumerate() {
                    if let Some(path) = path.as_str() {
                        found.push((
                            format!("/panels/{panel_index}/assetPaths/{asset_index}"),
                            path,
                        ));
                    }
                }
            }
        }
    }

    found
}

fn check_one(root: &Path, raw: &str) -> Result<(), CoreError> {
    validate_relative(raw)?;

    let canonical = deepest_existing_ancestor(&root.join(Path::new(raw)))
        .ok_or_else(|| CoreError::invalid_path(format!("asset path cannot be resolved: {raw}")))?;

    if !canonical.starts_with(root) {
        return Err(CoreError::invalid_path(format!(
            "asset path escapes the campaign folder: {raw}"
        )));
    }

    Ok(())
}

/// Validate the portable grammar of one Campaign-relative asset path.
///
/// This is the syntactic half of containment: a relative path with `/` separators,
/// no Windows prefix and no parent-directory segment. Callers that touch the disk
/// still canonicalize afterwards, because only that catches a symlink escape.
pub(crate) fn validate_relative(raw: &str) -> Result<(), CoreError> {
    if raw.is_empty() {
        return Err(CoreError::invalid_path("asset path is empty"));
    }

    // Portable interpretation: `\` is a separator on Windows and a file-name
    // character on Unix. Rejecting it keeps one path grammar on every host.
    if raw.contains('\\') {
        return Err(CoreError::invalid_path(format!(
            "asset path must use forward slashes: {raw}"
        )));
    }

    if has_windows_prefix(raw) {
        return Err(CoreError::invalid_path(format!(
            "asset path must be relative to the campaign folder: {raw}"
        )));
    }

    let relative = Path::new(raw);
    if relative.is_absolute() {
        return Err(CoreError::invalid_path(format!(
            "asset path must be relative to the campaign folder: {raw}"
        )));
    }

    for component in relative.components() {
        match component {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(CoreError::invalid_path(format!(
                    "asset path must not traverse out of the campaign folder: {raw}"
                )));
            }
            Component::CurDir | Component::Normal(_) => {}
        }
    }

    Ok(())
}

/// Windows drive (`C:`) or UNC (`\\server`) prefixes, rejected on every host.
fn has_windows_prefix(raw: &str) -> bool {
    let bytes = raw.as_bytes();
    let drive_letter = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
    drive_letter || raw.starts_with("\\\\")
}

/// Canonicalize the nearest existing ancestor of `candidate`.
fn deepest_existing_ancestor(candidate: &Path) -> Option<std::path::PathBuf> {
    let mut probe = candidate;
    loop {
        if probe.symlink_metadata().is_ok() {
            return probe.canonicalize().ok();
        }
        probe = probe.parent()?;
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use serde_json::{json, Value};
    use tempfile::TempDir;

    use super::check_asset_paths;
    use crate::error::CoreError;
    use crate::test_support::minimal_document;

    fn document() -> Value {
        serde_json::from_str(&minimal_document()).expect("test document must be JSON")
    }

    fn with_image_path(path: &str) -> Value {
        let mut value = document();
        value["maps"][0]["imagePath"] = json!(path);
        value
    }

    fn with_asset_path(path: &str) -> Value {
        let mut value = document();
        value["panels"][0]["assetPaths"] = json!([path]);
        value
    }

    /// Canonical campaign folder plus its handle (kept alive by the caller).
    fn campaign_dir() -> (TempDir, std::path::PathBuf) {
        let temp = TempDir::new().expect("temp dir");
        let root = temp.path().canonicalize().expect("canonical temp dir");
        (temp, root)
    }

    fn rejects(root: &Path, doc: &Value) -> String {
        match check_asset_paths(root, doc) {
            Err(CoreError::InvalidPath { detail }) => detail,
            Err(other) => panic!("expected InvalidPath, got {other:?}"),
            Ok(()) => panic!("expected the asset path to be rejected"),
        }
    }

    fn accepts(root: &Path, doc: &Value) {
        if let Err(error) = check_asset_paths(root, doc) {
            panic!("expected the asset path to be accepted, got {error:?}");
        }
    }

    #[test]
    fn cn1_accepts_plain_relative_path() {
        let (_temp, root) = campaign_dir();
        accepts(&root, &with_image_path("maps/image.png"));
    }

    #[test]
    fn cn2_accepts_nested_relative_path() {
        let (_temp, root) = campaign_dir();
        accepts(&root, &with_image_path("maps/barovia/overview.png"));
    }

    #[test]
    fn cn3_rejects_absolute_posix_path() {
        let (_temp, root) = campaign_dir();
        let detail = rejects(&root, &with_image_path("/etc/passwd"));
        assert!(detail.contains("relative"), "detail: {detail}");
    }

    #[test]
    fn cn4_rejects_windows_drive_paths_on_every_host() {
        let (_temp, root) = campaign_dir();
        for path in ["C:/secrets.png", "c:\\secrets.png"] {
            rejects(&root, &with_image_path(path));
        }
    }

    #[test]
    fn cn5_rejects_unc_path() {
        let (_temp, root) = campaign_dir();
        rejects(&root, &with_image_path("\\\\server\\share\\x.png"));
    }

    #[test]
    fn cn6_rejects_parent_dir_in_the_middle() {
        let (_temp, root) = campaign_dir();
        let detail = rejects(&root, &with_image_path("maps/../../etc/passwd"));
        assert!(detail.contains("traverse"), "detail: {detail}");
    }

    #[test]
    fn cn7_rejects_leading_parent_dir() {
        let (_temp, root) = campaign_dir();
        rejects(&root, &with_image_path("../escape.png"));
    }

    #[test]
    fn cn8_rejects_bare_parent_dir() {
        let (_temp, root) = campaign_dir();
        rejects(&root, &with_image_path(".."));
    }

    #[test]
    fn cn9_rejects_empty_path() {
        let (_temp, root) = campaign_dir();
        rejects(&root, &with_image_path(""));
    }

    #[test]
    fn cn10_accepts_current_dir_segments() {
        let (_temp, root) = campaign_dir();
        accepts(&root, &with_image_path("./maps/image.png"));
    }

    #[test]
    fn cn11_accepts_missing_tail_inside_the_folder() {
        let (_temp, root) = campaign_dir();
        accepts(&root, &with_image_path("maps/not/created/yet.png"));
    }

    #[cfg(unix)]
    #[test]
    fn cn12_rejects_symlink_escape() {
        let (temp, root) = campaign_dir();
        let outside = TempDir::new().expect("outside dir");
        fs::write(outside.path().join("secret.png"), b"secret").expect("write secret");
        std::os::unix::fs::symlink(outside.path(), root.join("link")).expect("symlink");
        let detail = rejects(&root, &with_image_path("link/secret.png"));
        assert!(detail.contains("escapes"), "detail: {detail}");
        drop(temp);
    }

    #[cfg(unix)]
    #[test]
    fn cn13_accepts_symlink_that_stays_inside() {
        let (_temp, root) = campaign_dir();
        fs::create_dir_all(root.join("assets")).expect("assets dir");
        std::os::unix::fs::symlink(root.join("assets"), root.join("alias")).expect("symlink");
        accepts(&root, &with_image_path("alias/image.png"));
    }

    #[test]
    fn cn14_checks_panel_asset_paths_too() {
        let (_temp, root) = campaign_dir();
        let detail = rejects(&root, &with_asset_path("assets/../../escape.png"));
        assert!(
            detail.contains("/panels/0/assetPaths/0"),
            "detail: {detail}"
        );
    }

    #[test]
    fn cn15_one_bad_path_rejects_the_document() {
        let (_temp, root) = campaign_dir();
        let mut value = document();
        value["panels"][0]["assetPaths"] = json!(["assets/ok.png", "../escape.png"]);
        rejects(&root, &value);
    }

    #[test]
    fn cn17_accepts_unicode_and_space_paths() {
        let (_temp, root) = campaign_dir();
        accepts(&root, &with_image_path("maps/Barovia Übersicht 1.png"));
    }
}
