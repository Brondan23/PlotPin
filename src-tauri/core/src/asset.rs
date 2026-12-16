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

use crate::commit::open_campaign_dir;
use crate::containment::validate_relative;
use crate::error::CoreError;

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

#[cfg(test)]
mod tests {
    use base64::Engine;
    use std::fs;
    use std::path::{Path, PathBuf};
    use tempfile::TempDir;

    use super::{read_asset, AssetPayload, MediaType, BASE64_STANDARD};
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
        assert_eq!(BASE64_STANDARD.encode(&[0x00, 0xFF, 0x10]), "AP8Q");
    }

    #[test]
    fn ar13_response_carries_the_media_type_and_encoded_bytes() {
        let (_temp, root) = campaign_dir();
        write_asset(&root, "maps/image.png", PNG);

        let response = read(&root, "maps/image.png").expect("read").into_response();
        assert_eq!(response.media_type, "image/png");
        assert_eq!(BASE64_STANDARD.encode(PNG), response.data_base64);
    }
}
