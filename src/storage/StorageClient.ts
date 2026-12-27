/**
 * The only door to disk (Architecture Doc §5.3).
 *
 * The seam is deliberately bytes-only: `save` takes the already-serialized text and
 * returns a receipt; `load` returns campaign text plus the recovery decision the core
 * made. It knows nothing about `CampaignDoc` or validation — that orchestration lives
 * in `store/campaignLoader.ts`, which keeps `storage/ → domain` limited to types.
 *
 * `load` also reports the lock state it observed. Loading never acquires, takes over
 * or deletes a lock; those stay explicit commands.
 */
import type { StorageError } from './errors.js';

/** Proof that a save completed (mirrors `SaveReceipt` in the Rust core). */
export interface SaveReceipt {
  /** RFC 3339 UTC instant of the commit. */
  readonly savedAt: string;
  /** Bytes written to `campaign.json`. */
  readonly bytes: number;
  /** Rotation instant when a previous live file moved to `.bak`, else `null`. */
  readonly previousBakAt: string | null;
}

/** Owner details for a lock the loader found. */
export interface LockHolder {
  readonly host: string;
  readonly pid: number;
  readonly startedAt: string;
  readonly lastHeartbeat: string;
  readonly token: string;
}

/** What the loader saw in `campaign.lock` (mirrors `LockStatus` in the Rust core). */
export type LockStatus =
  | { readonly state: 'none' }
  | ({ readonly state: 'live' } & LockHolder)
  | ({ readonly state: 'stale' } & LockHolder)
  | { readonly state: 'unreadable'; readonly detail: string };

/** The live file loaded, possibly after orphan quarantine. */
export interface LoadedOutcome {
  readonly kind: 'loaded';
  /** Sanitized campaign JSON text; the domain loader parses it. */
  readonly json: string;
  /** One line per quarantine event, for the status surface and report echo. */
  readonly warnings: readonly string[];
  readonly lock: LockStatus;
}

/** The live file failed and a fully validated backup is available. */
export interface RecoverableOutcome {
  readonly kind: 'recoverable';
  readonly liveError: string;
  /** Sanitized backup JSON text (used only after the explicit restore action). */
  readonly bakJson: string;
  /** `rotatedAt` from `.bak.meta`, when readable. */
  readonly bakRotatedAt: string | null;
  readonly warnings: readonly string[];
  readonly lock: LockStatus;
}

/** Neither live nor backup can be loaded; nothing was written. */
export interface SafeModeOutcome {
  readonly kind: 'safeMode';
  readonly liveError: string;
  readonly bakError: string | null;
  /** Raw live text for the read-only repair view, when it could be read. */
  readonly rawLive: string | null;
  readonly lock: LockStatus;
}

export type LoadOutcome = LoadedOutcome | RecoverableOutcome | SafeModeOutcome;

/** Proof that `campaign.json.bak` was restored over the live file. */
export interface RestoreReceipt {
  /** RFC 3339 UTC instant of the restore commit. */
  readonly restoredAt: string;
  /** Preserved `campaign.json.corrupt-<ts>` file name, or `null`. */
  readonly corruptFile: string | null;
}

/** Raster media types the Campaign folder may contain (Tech Spec §4.1). */
export type AssetMediaType = 'image/png' | 'image/jpeg' | 'image/webp';

/** One contained asset read: bytes plus the media type the core proved. */
export interface AssetBytes {
  readonly mediaType: AssetMediaType;
  /** ArrayBuffer-backed so the viewport seam can hand it to a Blob unchanged. */
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/** Proof that a panel image was copied into `<dir>/assets/`. */
export interface AssetAttachReceipt {
  /** Campaign-relative path under `assets/`, safe to store in `assetPaths`. */
  readonly path: string;
}

/** One browsable folder inside the Campaign Chooser's directory browser. */
export interface CampaignDirEntry {
  /** Folder name inside the listed directory. */
  readonly name: string;
  /** True when the folder contains a `campaign.json` file. */
  readonly isCampaign: boolean;
  /** `meta.name` from that file when it parses and carries a name; else `null`. */
  readonly campaignName: string | null;
}

export interface StorageClient {
  /**
   * Persist `json` as `<dir>/campaign.json`.
   *
   * The text is written byte-for-byte, so unknown fields and key order survive
   * (S1). Rejects with `StorageError`; it never resolves on failure.
   */
  save(dir: string, json: string): Promise<SaveReceipt>;

  /**
   * Load `<dir>/campaign.json` with `.bak` fallback and Safe Mode.
   *
   * Rejects with `StorageError` only for a broken bridge or an unreadable folder;
   * recovery outcomes resolve normally so the UI can offer the recovery action.
   */
  load(dir: string): Promise<LoadOutcome>;

  /**
   * Restore the validated `.bak` over the live file.
   *
   * The previous live file is preserved as `campaign.json.corrupt-<ts>` first.
   */
  restoreBackup(dir: string): Promise<RestoreReceipt>;

  /**
   * Read one Campaign-relative raster asset (Architecture Doc §5.3).
   *
   * The Rust core owns containment and media-type validation, so a path that
   * traverses, escapes through a symlink or names an unsupported type rejects with
   * `StorageError`. The Viewport Seam receives bytes, never a filesystem path.
   */
  readAsset(dir: string, path: string): Promise<AssetBytes>;

  /**
   * Copy one panel image into `<dir>/assets/` and return its relative path.
   *
   * The core proves the media type from the extension and signature, sanitizes
   * the source name, guarantees a collision-free target inside `assets/` and
   * commits it atomically. The WebView never chooses the final path or writes
   * the file itself.
   */
  attachAsset(dir: string, fileName: string, dataBase64: string): Promise<AssetAttachReceipt>;

  /**
   * The user's home directory; the Campaign Chooser starts browsing here so no
   * path has to be typed. Resolves through the shell's path resolver.
   */
  homeDir(): Promise<string>;

  /**
   * List the browsable subfolders inside `dir` for the Campaign Chooser.
   *
   * Read-only metadata: a folder containing `campaign.json` is marked as a
   * Campaign candidate with its `meta.name` when readable; the scan never
   * validates, opens or writes a Campaign.
   */
  listCampaignDir(dir: string): Promise<readonly CampaignDirEntry[]>;

  /**
   * The remembered folder of the last opened Campaign, or `null` when none is
   * stored. Advisory: startup falls back to the Campaign Chooser when absent.
   */
  lastCampaignDir(): Promise<string | null>;

  /**
   * Remember `dir` as the last opened Campaign folder so the next launch can
   * open it directly without browsing the Campaign Chooser.
   */
  rememberCampaignDir(dir: string): Promise<void>;
}

export type { StorageError };
