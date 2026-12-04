/**
 * The only door to disk (Architecture Doc §5.3).
 *
 * The seam is deliberately bytes-only: `save` takes the already-serialized text
 * and returns a receipt. It knows nothing about `CampaignDoc`, validation or
 * autosave — that orchestration lives in `store/campaignSaver.ts`, which keeps
 * `storage/ → domain` limited to types.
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

export interface StorageClient {
  /**
   * Persist `json` as `<dir>/campaign.json`.
   *
   * The text is written byte-for-byte, so unknown fields and key order survive
   * (S1). Rejects with `StorageError`; it never resolves on failure.
   */
  save(dir: string, json: string): Promise<SaveReceipt>;
}

export type { StorageError };
