/**
 * Campaign load orchestration (Tech Spec v1.1 §4.3/§5.2).
 *
 * The storage seam returns the core's file-level outcome plus JSON text. This module
 * parses that text through the domain loader and produces the one session-facing
 * decision the store projects:
 *
 * - `hydrated` — load the Campaign (the core already quarantined orphan references
 *   and wrote `campaign.recovery-report.md` before returning).
 * - `recoverable` — offer the validated backup; do not hydrate until the user restores.
 * - `safeMode` — expose the raw live text read-only; never synthesize an empty Campaign.
 * - `invalid` — the core accepted a document the domain loader rejects; that is drift,
 *   so nothing is hydrated and no file is touched.
 * - `failed` — the seam itself failed (transport, path, I/O).
 *
 * Every variant names the folder it belongs to, so the store never has to reconstruct
 * the decision's context. `StorageClient.LoadOutcome` stays the seam type (ADR-001).
 *
 * Store composition, not domain: it imports storage and domain, and nothing above it.
 */
import type { CampaignDoc } from '../domain/campaign.js';
import { parseCampaignJson } from '../domain/load.js';
import type { ValidationIssue } from '../domain/schema.js';
import type {
  LoadOutcome,
  LockStatus,
  RestoreReceipt,
  StorageClient,
} from '../storage/StorageClient.js';
import { asStorageError, type StorageError } from '../storage/errors.js';

/** The one load decision the session projects into store state. */
export type CampaignLoadDecision =
  | {
      readonly kind: 'hydrated';
      readonly dir: string;
      readonly doc: CampaignDoc;
      readonly json: string;
      readonly warnings: readonly string[];
      readonly lock: LockStatus;
    }
  | {
      readonly kind: 'recoverable';
      readonly dir: string;
      readonly liveError: string;
      readonly bakRotatedAt: string | null;
      readonly warnings: readonly string[];
      readonly lock: LockStatus;
    }
  | {
      readonly kind: 'safeMode';
      readonly dir: string;
      readonly liveError: string;
      readonly bakError: string | null;
      readonly rawLive: string | null;
      readonly lock: LockStatus;
    }
  | {
      readonly kind: 'invalid';
      readonly dir: string;
      readonly detail: string;
      readonly issues: readonly ValidationIssue[];
      readonly lock: LockStatus;
    }
  | { readonly kind: 'failed'; readonly dir: string; readonly error: StorageError };

export type RestoreResult =
  | {
      readonly kind: 'restored';
      readonly receipt: RestoreReceipt;
      readonly load: CampaignLoadDecision;
    }
  | { readonly kind: 'failed'; readonly error: StorageError };

/** Load and classify a Campaign folder. Never throws for an expected outcome. */
export async function loadCampaign(
  dir: string,
  storage: StorageClient,
): Promise<CampaignLoadDecision> {
  let outcome: LoadOutcome;
  try {
    outcome = await storage.load(dir);
  } catch (error) {
    return { kind: 'failed', dir, error: asStorageError(error) };
  }
  return classify(outcome, dir);
}

/**
 * Restore `.bak`, then reload the folder.
 *
 * The restore is explicit: the caller must have shown the Recovery Mode summary and
 * received the user's confirmation. A restore failure leaves the offers intact.
 */
export async function restoreCampaignBackup(
  dir: string,
  storage: StorageClient,
): Promise<RestoreResult> {
  let receipt: RestoreReceipt;
  try {
    receipt = await storage.restoreBackup(dir);
  } catch (error) {
    return { kind: 'failed', error: asStorageError(error) };
  }
  return { kind: 'restored', receipt, load: await loadCampaign(dir, storage) };
}

function classify(outcome: LoadOutcome, dir: string): CampaignLoadDecision {
  switch (outcome.kind) {
    case 'loaded': {
      const parsed = parseCampaignJson(outcome.json);
      if (parsed.kind !== 'parsed') {
        return {
          kind: 'invalid',
          dir,
          detail: 'the persistence core accepted campaign.json but the domain loader rejected it',
          issues: parsed.issues,
          lock: outcome.lock,
        };
      }
      if (parsed.integrityIssues.length > 0) {
        // The core sanitizes before returning; a residual issue means the two S3
        // implementations disagree. Hydrating would drop data silently (INV-3).
        return {
          kind: 'invalid',
          dir,
          detail:
            'campaign.json contains references PlotPin cannot repair automatically. ' +
            'Nothing was written; open the file in a text editor to fix the listed issues.',
          issues: parsed.integrityIssues,
          lock: outcome.lock,
        };
      }
      return {
        kind: 'hydrated',
        dir,
        doc: parsed.doc,
        json: outcome.json,
        warnings: outcome.warnings,
        lock: outcome.lock,
      };
    }
    case 'recoverable':
      return {
        kind: 'recoverable',
        dir,
        liveError: outcome.liveError,
        bakRotatedAt: outcome.bakRotatedAt,
        warnings: outcome.warnings,
        lock: outcome.lock,
      };
    case 'safeMode':
      return {
        kind: 'safeMode',
        dir,
        liveError: outcome.liveError,
        bakError: outcome.bakError,
        rawLive: outcome.rawLive,
        lock: outcome.lock,
      };
  }
}
