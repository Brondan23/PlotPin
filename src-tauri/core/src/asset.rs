//! Contained Campaign asset reads (Architecture Doc §5.3, ADR-002).
//!
//! The Viewport Seam never touches the disk directly: the WebView asks the Storage
//! Seam for the bytes of one Campaign-relative asset path, and this module performs
//! the same containment check the save pipeline applies to every referenced path.
//! The read is stricter than validation because the bytes are about to be handed to
//! the WebView: the file must exist, must be a regular file, must stay inside the
//! campaign folder after symlink resolution, and must carry a supported raster
//! signature that matches its declared extension.

use std::path::Path;

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine};
use serde::Serialize;
use uuid::Uuid;

use crate::commit::{commit_bytes, open_campaign_dir, FileCommitTarget};
use crate::containment::validate_relative;
use crate::error::CoreError;
use crate::fs_ops::StdFs;

/// Supported raster media types.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaType {
    Png,
    Jpeg,
    Webp,
}

impl MediaType {
    /// The MIME media type string.
    pub const fn as_str(self) -> &'static str {
        match self {
            MediaType::Png => "image/png",
            MediaType::Jpeg => "image/jpeg",
            MediaType::Webp => "image/webp",
        }
    }

    /// Validate that `bytes` start with the signature this type promises.
    pub fn matches(self, bytes: &[u8]) -> bool {
        match self {
            MediaType::Png => bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]),
            MediaType::Jpeg => bytes.starts_with(&[0xFF, 0xD8, 0xFF]),
            MediaType::Webp => {
                bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP"
            }
        }
    }

    /// Infer from a file extension (case-insensitive). Rejects unsupported.
    pub fn from_extension(relative_path: &str) -> Result<MediaType, CoreError> {
        let extension = Path::new(relative_path)
            .extension()
            .and_then(|value| value.to_str())
            .map(str::to_ascii_lowercase);

        match extension.as_deref() {
            Some("png") => Ok(MediaType::Png),
            Some("jpg" | "jpeg") => Ok(MediaType::Jpeg),
            Some("webp") => Ok(MediaType::Webp),
            other => Err(CoreError::invalid_path(format!(
                "unsupported asset type {}: {relative_path}",
                other.map_or("<none>".to_owned(), |value| format!(".{value}"))
            ))),
        }
    }
}

/// One contained asset read: bytes plus the media type proven by their signature.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AssetPayload {
    /// One of the three supported `image/*` media types.
    pub media_type: MediaType,
    pub data: Vec<u8>,
}

/// Wire shape of an asset read (`read_asset` in the Tauri shell and the probe).
///
/// Bytes travel base64-encoded so the Tauri command and the process-level probe
/// keep one identical JSON envelope; the WebView decodes once per Map load, never
/// on the frame path.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetResponse {
    pub media_type: &'static str,
    pub data_base64: String,
}

impl AssetPayload {
    /// Convert into the IPC payload, encoding the bytes exactly once.
    pub fn into_response(self) -> AssetResponse {
        AssetResponse {
            media_type: self.media_type.as_str(),
            data_base64: BASE64_STANDARD.encode(&self.data),
        }
    }
}

/// Resolve a Campaign-relative asset path inside `root` and confirm it stays
/// inside the campaign folder. Returns the canonical path on success.
fn resolve_within(root: &Path, relative: &str) -> Result<std::path::PathBuf, CoreError> {
    validate_relative(relative)?;

    let resolved = root.join(relative).canonicalize().map_err(|error| {
        CoreError::invalid_path(format!("asset cannot be read ({relative}): {error}"))
    })?;
    if !resolved.starts_with(root) {
        return Err(CoreError::invalid_path(format!(
            "asset path escapes the campaign folder: {relative}"
        )));
    }
    Ok(resolved)
}

/// Read one Campaign-relative raster asset.
///
/// Rejects unsupported types, paths that escape the campaign folder (including
/// through a symlink), missing files and bytes whose signature contradicts the
/// extension. `dir` need not be canonical; it is canonicalized here so the same
/// containment rule holds for every caller.
pub fn read_asset(dir: &Path, relative_path: &str) -> Result<AssetPayload, CoreError> {
    let root = open_campaign_dir(dir)?;

    // Containment first: reject escapes before inspecting the extension.
    let resolved = resolve_within(&root, relative_path)?;

    if !resolved.is_file() {
        return Err(CoreError::invalid_path(format!(
            "asset path is not a file: {relative_path}"
        )));
    }

    let media_type = MediaType::from_extension(relative_path)?;
    let data = std::fs::read(&resolved).map_err(|error| CoreError::io("read-asset", &error))?;

    if !media_type.matches(&data) {
        return Err(CoreError::invalid_path(format!(
            "asset content does not match its extension: {relative_path}"
        )));
    }

    Ok(AssetPayload { media_type, data })
}

/// Receipt for a copied panel asset: its Campaign-relative path under `assets/`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetAttachReceipt {
    pub path: String,
}

/// Copy a panel image into `<dir>/assets/` and return its relative path.
///
/// The WebView hands over bytes plus the source file name; the core proves the
/// media type from the extension and the signature, sanitizes the name to a safe
/// stem, guarantees a collision-free target inside the canonical `assets/`
/// directory and commits it through the same tmp → fsync → rename → fsync-dir
/// sequence as the campaign document. A hostile file name can never escape the
/// folder, and an existing asset is never overwritten.
pub fn attach_asset(
    dir: &Path,
    file_name: &str,
    data_base64: &str,
) -> Result<AssetAttachReceipt, CoreError> {
    let root = open_campaign_dir(dir)?;
    let bytes = BASE64_STANDARD.decode(data_base64).map_err(|_| {
        CoreError::invalid_path(format!("asset payload is not valid base64: {file_name}"))
    })?;
    if bytes.is_empty() {
        return Err(CoreError::invalid_path(format!(
            "asset payload is empty: {file_name}"
        )));
    }

    let media_type = MediaType::from_extension(file_name)?;
    if !media_type.matches(&bytes) {
        return Err(CoreError::invalid_path(format!(
            "asset content does not match its extension: {file_name}"
        )));
    }

    let assets_dir = ensure_assets_dir(&root)?;
    let extension = extension_of(file_name);
    let stem = sanitize_stem(file_name);
    let target_name = format!("{stem}-{}.{extension}", short_id());
    let live = assets_dir.join(&target_name);
    let tmp = assets_dir.join(format!(".{target_name}.tmp"));
    commit_bytes(
        &StdFs,
        &FileCommitTarget::new(&assets_dir, &live, &tmp),
        &bytes,
        || Ok(()),
    )?;

    Ok(AssetAttachReceipt {
        path: format!("assets/{target_name}"),
    })
}

/// Create `<root>/assets` when needed and prove it still resolves inside `root`.
fn ensure_assets_dir(root: &Path) -> Result<std::path::PathBuf, CoreError> {
    let assets = root.join("assets");
    std::fs::create_dir_all(&assets).map_err(|error| CoreError::io("create-assets-dir", &error))?;
    let resolved = assets.canonicalize().map_err(|error| {
        CoreError::invalid_path(format!("assets folder cannot be resolved: {error}"))
    })?;
    if !resolved.starts_with(root) {
        return Err(CoreError::invalid_path(
            "assets folder escapes the campaign folder",
        ));
    }
    if !resolved.is_dir() {
        return Err(CoreError::invalid_path("assets folder is not a directory"));
    }
    Ok(resolved)
}

/// Lower-case extension without the dot, already proven supported by `MediaType`.
fn extension_of(file_name: &str) -> String {
    Path::new(basename(file_name))
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_else(|| "png".to_owned())
}

/// Last path segment for either separator; the only part a file name may keep.
fn basename(file_name: &str) -> &str {
    file_name.rsplit(['/', '\\']).next().unwrap_or(file_name)
}

/// Turn the source name into a short readable stem that is safe on every host.
fn sanitize_stem(file_name: &str) -> String {
    let base = basename(file_name);
    let without_extension = match base.rfind('.') {
        Some(dot) if dot > 0 => &base[..dot],
        _ => base,
    };

    let mut stem = String::new();
    let mut last_was_dash = false;
    for character in without_extension.chars() {
        if character.is_alphanumeric() || character == '_' {
            stem.push(character);
            last_was_dash = false;
        } else if !last_was_dash && !stem.is_empty() {
            stem.push('-');
            last_was_dash = true;
        }
        if stem.chars().count() >= 48 {
            break;
        }
    }

    let trimmed = stem.trim_matches('-');
    if trimmed.is_empty() {
        "asset".to_owned()
    } else {
        trimmed.to_owned()
    }
}

/// Twelve hex characters from a fresh UUID: enough to avoid collisions.
fn short_id() -> String {
    let id = Uuid::new_v4().simple().to_string();
    id[..12].to_owned()
}

#[cfg(test)]
mod tests {
    use base64::Engine;
    use std::fs;
    use std::path::{Path, PathBuf};
    use tempfile::TempDir;

    use super::{attach_asset, read_asset, AssetPayload, MediaType, BASE64_STANDARD};
    use crate::error::CoreError;

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];
    const JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3];
    const WEBP: &[u8] = b"RIFF\x10\x00\x00\x00WEBPVP8 \x00\x00\x00\x00";

    /// Canonical campaign folder plus its handle (kept alive by the caller).
    fn campaign_dir() -> (TempDir, PathBuf) {
        let temp = TempDir::new().expect("temp dir");
        let root = temp.path().canonicalize().expect("canonical temp dir");
        (temp, root)
    }

    fn write_asset(root: &Path, relative: &str, bytes: &[u8]) {
        let path = root.join(relative);
        fs::create_dir_all(path.parent().expect("asset parent")).expect("asset dir");
        fs::write(path, bytes).expect("write asset");
    }

    fn read(root: &Path, relative: &str) -> Result<AssetPayload, CoreError> {
        read_asset(root, relative)
    }

    fn rejection(root: &Path, relative: &str) -> String {
        match read(root, relative) {
            Err(CoreError::InvalidPath { detail }) => detail,
            Err(other) => panic!("expected InvalidPath, got {other:?}"),
            Ok(_) => panic!("expected the read to be rejected"),
        }
    }

    #[test]
    fn ar1_reads_png_bytes_with_their_media_type() {
        let (_temp, root) = campaign_dir();
        write_asset(&root, "maps/barovia/overview.png", PNG);

        let payload = read(&root, "maps/barovia/overview.png").expect("png read");
        assert_eq!(payload.media_type, MediaType::Png);
        assert_eq!(payload.data, PNG);
    }

    #[test]
    fn ar2_reads_jpeg_and_webp_and_accepts_uppercase_extensions() {
        let (_temp, root) = campaign_dir();
        write_asset(&root, "maps/photo.jpg", JPEG);
        write_asset(&root, "maps/photo.jpeg", JPEG);
        write_asset(&root, "maps/scan.WEBP", WEBP);

        assert_eq!(
            read(&root, "maps/photo.jpg").expect("jpg").media_type,
            MediaType::Jpeg
        );
        assert_eq!(
            read(&root, "maps/photo.jpeg").expect("jpeg").media_type,
            MediaType::Jpeg
        );
        assert_eq!(
            read(&root, "maps/scan.WEBP").expect("webp").media_type,
            MediaType::Webp
        );
    }

    #[test]
    fn ar3_rejects_parent_dir_traversal() {
        let (temp, root) = campaign_dir();
        let outside = TempDir::new().expect("outside dir");
        fs::write(outside.path().join("secret.png"), PNG).expect("secret");
        let detail = rejection(&root, "../secret.png");
        assert!(detail.contains("traverse"), "detail: {detail}");
        drop(temp);
    }

    #[test]
    fn ar4_rejects_absolute_and_windows_prefixed_paths() {
        let (_temp, root) = campaign_dir();
        for path in [
            "/etc/passwd.png",
            "C:/secrets.png",
            "c:\\secrets.png",
            "\\\\server\\x.png",
        ] {
            rejection(&root, path);
        }
    }

    #[cfg(unix)]
    #[test]
    fn ar5_rejects_symlink_escapes() {
        let (_temp, root) = campaign_dir();
        let outside = TempDir::new().expect("outside dir");
        fs::write(outside.path().join("secret.png"), PNG).expect("secret");
        std::os::unix::fs::symlink(outside.path(), root.join("link")).expect("symlink");
        let detail = rejection(&root, "link/secret.png");
        assert!(detail.contains("escapes"), "detail: {detail}");
    }

    #[cfg(unix)]
    #[test]
    fn ar6_accepts_a_symlink_that_stays_inside() {
        let (_temp, root) = campaign_dir();
        write_asset(&root, "assets/image.png", PNG);
        std::os::unix::fs::symlink(root.join("assets/image.png"), root.join("alias.png"))
            .expect("symlink");
        assert_eq!(read(&root, "alias.png").expect("alias read").data, PNG);
    }

    #[test]
    fn ar7_rejects_a_missing_file() {
        let (_temp, root) = campaign_dir();
        let detail = rejection(&root, "maps/missing.png");
        assert!(detail.contains("cannot be read"), "detail: {detail}");
    }

    #[test]
    fn ar8_rejects_unsupported_extensions() {
        let (_temp, root) = campaign_dir();
        write_asset(&root, "maps/anim.gif", b"GIF89a");
        let detail = rejection(&root, "maps/anim.gif");
        assert!(
            detail.contains("unsupported asset type"),
            "detail: {detail}"
        );
        rejection(&root, "maps/no-extension");
    }

    #[test]
    fn ar9_rejects_bytes_that_contradict_the_extension() {
        let (_temp, root) = campaign_dir();
        write_asset(&root, "maps/disguised.png", JPEG);
        let detail = rejection(&root, "maps/disguised.png");
        assert!(detail.contains("does not match"), "detail: {detail}");
    }

    #[test]
    fn ar10_rejects_a_directory() {
        let (_temp, root) = campaign_dir();
        fs::create_dir_all(root.join("maps/folder.png")).expect("dir");
        let detail = rejection(&root, "maps/folder.png");
        assert!(detail.contains("not a file"), "detail: {detail}");
    }

    #[test]
    fn ar11_rejects_an_unusable_campaign_folder() {
        let (_temp, root) = campaign_dir();
        let not_a_dir = root.join("file-not-dir");
        fs::write(&not_a_dir, b"x").expect("write");
        match read_asset(&not_a_dir, "image.png") {
            Err(CoreError::InvalidPath { detail }) => {
                assert!(detail.contains("not a directory"), "detail: {detail}");
            }
            other => panic!("expected InvalidPath, got {other:?}"),
        }
    }

    #[test]
    fn ar12_base64_matches_known_vectors() {
        assert_eq!(BASE64_STANDARD.encode(b""), "");
        assert_eq!(BASE64_STANDARD.encode(b"f"), "Zg==");
        assert_eq!(BASE64_STANDARD.encode(b"fo"), "Zm8=");
        assert_eq!(BASE64_STANDARD.encode(b"foo"), "Zm9v");
        assert_eq!(BASE64_STANDARD.encode(b"foob"), "Zm9vYg==");
        assert_eq!(BASE64_STANDARD.encode(b"fooba"), "Zm9vYmE=");
        assert_eq!(BASE64_STANDARD.encode(b"foobar"), "Zm9vYmFy");
        assert_eq!(BASE64_STANDARD.encode([0x00, 0xFF, 0x10]), "AP8Q");
    }

    #[test]
    fn ar13_response_carries_the_media_type_and_encoded_bytes() {
        let (_temp, root) = campaign_dir();
        write_asset(&root, "maps/image.png", PNG);

        let response = read(&root, "maps/image.png").expect("read").into_response();
        assert_eq!(response.media_type, "image/png");
        assert_eq!(BASE64_STANDARD.encode(PNG), response.data_base64);
    }

    fn encoded(bytes: &[u8]) -> String {
        BASE64_STANDARD.encode(bytes)
    }

    #[test]
    fn ar14_attach_copies_png_jpeg_and_webp_under_assets_and_reads_back() {
        let (_temp, root) = campaign_dir();
        for (name, content, media) in [
            ("sketch.png", PNG, MediaType::Png),
            ("photo.jpeg", JPEG, MediaType::Jpeg),
            ("map.WEBP", WEBP, MediaType::Webp),
        ] {
            let receipt = attach_asset(&root, name, &encoded(content)).expect("attach");
            assert!(
                receipt.path.starts_with("assets/"),
                "path: {}",
                receipt.path
            );
            assert!(!receipt.path.contains(".."), "path: {}", receipt.path);

            let payload = read_asset(&root, &receipt.path).expect("read back");
            assert_eq!(payload.media_type, media);
            assert_eq!(payload.data, content);
        }
    }

    #[test]
    fn ar15_attach_never_overwrites_an_existing_asset() {
        let (_temp, root) = campaign_dir();
        let first = attach_asset(&root, "map.png", &encoded(PNG)).expect("first");
        let second = attach_asset(&root, "map.png", &encoded(PNG)).expect("second");

        assert_ne!(first.path, second.path);
        assert!(root.join(&first.path).is_file());
        assert!(root.join(&second.path).is_file());
    }

    #[test]
    fn ar16_attach_sanitizes_hostile_file_names() {
        let (_temp, root) = campaign_dir();
        for name in ["../../escape.png", "C:\\secret\\map.png", "bad/../name.png"] {
            let receipt = attach_asset(&root, name, &encoded(PNG)).expect("attach");
            assert!(
                receipt.path.starts_with("assets/"),
                "{name} -> {}",
                receipt.path
            );
            let relative = receipt.path.strip_prefix("assets/").expect("under assets");
            assert!(!relative.contains('/'), "{name} -> {}", receipt.path);
            assert!(!relative.contains('\\'), "{name} -> {}", receipt.path);
            assert!(!relative.contains(".."), "{name} -> {}", receipt.path);
            assert!(
                root.join(&receipt.path).is_file(),
                "{name} -> {}",
                receipt.path
            );
        }
        // Nothing escaped the campaign folder.
        let sibling_escape = root.parent().expect("parent").join("escape.png");
        assert!(!sibling_escape.exists());
    }

    #[test]
    fn ar17_attach_rejects_bad_payloads_and_unsupported_types() {
        let (_temp, root) = campaign_dir();
        for (name, payload, expected) in [
            ("map.png", "not base64!!!", "base64"),
            ("map.png", "", "empty"),
            ("map.png", &encoded(JPEG), "does not match"),
            ("anim.gif", &encoded(PNG), "unsupported asset type"),
            ("no-extension", &encoded(PNG), "unsupported asset type"),
        ] {
            match attach_asset(&root, name, payload) {
                Err(CoreError::InvalidPath { detail }) => assert!(
                    detail.contains(expected),
                    "{name}: expected {expected:?} in {detail:?}"
                ),
                other => panic!("{name}: expected InvalidPath, got {other:?}"),
            }
        }
    }

    #[test]
    fn ar18_attach_rejects_an_assets_folder_that_escapes_through_a_symlink() {
        let (_temp, root) = campaign_dir();
        let outside = TempDir::new().expect("outside dir");
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), root.join("assets")).expect("symlink");

        #[cfg(unix)]
        {
            let detail = match attach_asset(&root, "map.png", &encoded(PNG)) {
                Err(CoreError::InvalidPath { detail }) => detail,
                other => panic!("expected InvalidPath, got {other:?}"),
            };
            assert!(detail.contains("escapes"), "detail: {detail}");
            assert!(std::fs::read_dir(outside.path())
                .expect("read")
                .next()
                .is_none());
        }
    }

    #[test]
    fn ar19_attach_rejects_an_unusable_campaign_folder() {
        let (_temp, root) = campaign_dir();
        let not_a_dir = root.join("file-not-dir");
        std::fs::write(&not_a_dir, b"x").expect("write");
        match attach_asset(&not_a_dir, "map.png", &encoded(PNG)) {
            Err(CoreError::InvalidPath { detail }) => {
                assert!(detail.contains("not a directory"), "detail: {detail}");
            }
            other => panic!("expected InvalidPath, got {other:?}"),
        }
    }

    #[test]
    fn ar20_attached_asset_survives_moving_the_campaign_folder() {
        let temp = TempDir::new().expect("temp dir");
        let root = temp.path().canonicalize().expect("canonical temp dir");
        let campaign = root.join("campaign");
        fs::create_dir(&campaign).expect("campaign dir");
        write_asset(&campaign, "campaign.json", b"{}");
        let receipt = attach_asset(&campaign, "map.png", &encoded(PNG)).expect("attach");

        let moved = root.join("moved-campaign");
        std::fs::rename(&campaign, &moved).expect("move");
        let moved = moved.canonicalize().expect("canonical moved");
        let payload = read_asset(&moved, &receipt.path).expect("read after move");
        assert_eq!(payload.data, PNG);
    }
}
