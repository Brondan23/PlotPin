/**
 * Save orchestration (Architecture Doc §5.5).
 *
 * One path, three triggers: the 2 s idle autosave, an explicit save, and the
 * flush before the window closes. All of them serialize the *current* campaign
 * through the writer guard (`serializeCampaignDoc`) and hand the text to the
 * storage seam. Nothing else may call `StorageClient.save`.
 *
 * Why the guard runs here and not in Rust: the TS half of INV-2 includes
 * referential integrity (S3), which the core's *writer* deliberately does not
 * duplicate. A document that fails the guard never reaches the disk at all.
 * The load pipeline performs its own reader-side S3 check so orphan quarantine
 * can be reported before hydration (pp-00014).
 *
 * This module never imports the store: `src/store/index.ts` owns the saver
 * instance, passes `() => documentForSave(session)` as `getCampaign`, and feeds
 * the written JSON back to `markSaveSucceeded`. The 2 s autosave `tick()` wiring
 * and the close guard land with pp-00019/pp-00036.
 */
import type { CampaignDoc } from '../domain/campaign.js';
import { serializeCampaignDoc } from '../domain/serialize.js';
import type { ValidationIssue } from '../domain/schema.js';
import type { StorageClient } from '../storage/StorageClient.js';
import { asStorageError, type StorageError } from '../storage/errors.js';
import {
  createAutosaveScheduler,
  type AutosaveScheduler,
  type AutosaveSchedulerDeps,
} from './autosaveScheduler.js';

/** Result of one save attempt. Expected failures are outcomes, never throws. */
export type SaveOutcome =
  | {
      readonly kind: 'saved';
      readonly savedAt: string;
      readonly bytes: number;
      /** The exact text written, so callers can prove what reached disk. */
      readonly json: string;
    }
  | { readonly kind: 'invalid'; readonly issues: readonly ValidationIssue[] }
  /** The storage seam reported a failure (disk, path, schema, transport). */
  | { readonly kind: 'failed'; readonly error: StorageError }
  /** The save pipeline itself threw: a bug, not a storage condition. */
  | { readonly kind: 'error'; readonly error: Error }
  | { readonly kind: 'skipped'; readonly reason: 'no-campaign' };

export interface CampaignSaver {
  /** The docs' `AutosaveScheduler.tick()` entry point. */
  requestAutosave(): void;
  /** Save immediately, bypassing the debounce window. */
  saveNow(): Promise<SaveOutcome>;
  /** Cancel pending timers, await any save in flight, and report the result. */
  saveBeforeClose(): Promise<SaveOutcome>;
  dispose(): void;
}

export interface CampaignSaverDeps {
  /** Campaign folder the seam writes into. */
  readonly dir: string;
  /** Read the current campaign; called per save so edits are never stale. */
  readonly getCampaign: () => CampaignDoc | null;
  readonly storage: StorageClient;
  /** Debounce window; defaults to `AUTOSAVE_DEBOUNCE_MS`. */
  readonly debounceMs?: number;
  readonly setTimeout?: AutosaveSchedulerDeps['setTimeout'];
  readonly clearTimeout?: AutosaveSchedulerDeps['clearTimeout'];
}

export function createCampaignSaver(deps: CampaignSaverDeps): CampaignSaver {
  let lastOutcome: SaveOutcome = { kind: 'skipped', reason: 'no-campaign' };
  let inFlight: Promise<SaveOutcome> | null = null;

  /** Single-flight at the saver level, so explicit and automatic saves share one writer. */
  function startSave(): Promise<SaveOutcome> {
    if (inFlight !== null) return inFlight;

    const attempt = saveSafely().then((outcome) => {
      inFlight = null;
      return outcome;
    });
    inFlight = attempt;
    return attempt;
  }

  /**
   * `saveOnce` reports expected failures as outcomes, but an unexpected throw
   * (a circular document reaching `JSON.stringify`, a bug in the guard) must not
   * leave a rejected promise in `inFlight` — that would poison every later save.
   */
  async function saveSafely(): Promise<SaveOutcome> {
    try {
      return await saveOnce();
    } catch (error) {
      return { kind: 'error', error: error instanceof Error ? error : new Error(String(error)) };
    }
  }

  const scheduler: AutosaveScheduler = createAutosaveScheduler({
    save: async () => {
      lastOutcome = await startSave();
    },
    ...(deps.debounceMs === undefined ? {} : { debounceMs: deps.debounceMs }),
    ...(deps.setTimeout === undefined ? {} : { setTimeout: deps.setTimeout }),
    ...(deps.clearTimeout === undefined ? {} : { clearTimeout: deps.clearTimeout }),
  });

  /**
   * Save exactly once: reuse a save that is already running or pending in the
   * debounce window, otherwise run one now. Both explicit triggers need this
   * guarantee — a second concurrent writer would only re-serialize stale state.
   */
  async function ensureSaved(): Promise<SaveOutcome> {
    const savedDuringFlush = await scheduler.flush();
    if (savedDuringFlush) return lastOutcome;

    const outcome = await startSave();
    lastOutcome = outcome;
    return outcome;
  }

  async function saveOnce(): Promise<SaveOutcome> {
    const campaign = deps.getCampaign();
    if (campaign === null) {
      return { kind: 'skipped', reason: 'no-campaign' };
    }

    const serialized = serializeCampaignDoc(campaign);
    if (serialized.kind === 'invalid') {
      return { kind: 'invalid', issues: serialized.issues };
    }

    try {
      const receipt = await deps.storage.save(deps.dir, serialized.json);
      return {
        kind: 'saved',
        savedAt: receipt.savedAt,
        bytes: receipt.bytes,
        json: serialized.json,
      };
    } catch (error) {
      return { kind: 'failed', error: asStorageError(error) };
    }
  }

  return {
    requestAutosave() {
      scheduler.tick();
    },
    saveNow: ensureSaved,
    saveBeforeClose: ensureSaved,
    dispose() {
      scheduler.dispose();
    },
  };
}
