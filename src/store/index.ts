import { create } from 'zustand';
import type { CampaignDoc, IsoTimestamp, Uuid } from '../domain/campaign.js';
import type { DeletionTarget } from '../domain/deletion.js';
import type { ValidationIssue } from '../domain/schema.js';
import type { LockStatus, StorageClient } from '../storage/StorageClient.js';
import {
  loadCampaign,
  restoreCampaignBackup,
  type CampaignLoadResult,
} from './campaignLoader.js';
import {
  confirmDeletions as confirmSessionDeletions,
  documentForSave,
  markSaveFailed,
  markSaveSucceeded,
  redo as redoDeletionSession,
  requestDelete as requestSessionDelete,
  startDeletionSession,
  undo as undoDeletionSession,
  type DeletionSessionState,
} from './deletionSession.js';
import { createCampaignSaver } from './campaignSaver.js';

/**
 * Store shape reserved by Architecture Doc §5.5. Only serializable domain state
 * lives here; behaviour lands with the command layer in pp-00011+.
 *
 * `campaign` stays null until a load succeeds. A failed, recovery or safe-mode
 * load never synthesizes an empty Campaign over existing files (Tech Spec §4.3).
 */

export interface LookupState {
  open: boolean;
  query: string;
}

export interface UiState {
  activeMapId: Uuid | null;
  selection: Uuid[];
  lookup: LookupState;
}

export type SaveState = 'idle' | 'saving' | 'failed';

/**
 * What the last load decided. `none` is the normal hydrated state; every other
 * kind keeps the user on a recovery surface and never hydrates a partial document.
 */
export type RecoveryState =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'recoverable';
      readonly dir: string;
      readonly liveError: string;
      readonly bakRotatedAt: string | null;
      readonly warnings: readonly string[];
      readonly lock: LockStatus;
      readonly restoreError: string | null;
    }
  | {
      readonly kind: 'safe-mode';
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
    }
  | {
      readonly kind: 'failed';
      readonly dir: string;
      readonly detail: string;
    };

export interface StatusState {
  dirty: boolean;
  saving: SaveState;
  lastSavedAt: IsoTimestamp | null;
  /**
   * Folder of the currently hydrated campaign, or null before the first load.
   * `saveNow` refuses to write to any other folder: a failed load of folder B
   * leaves folder A's campaign hydrated, and saving it into B would persist
   * stale bytes under the wrong folder.
   */
  dir: string | null;
  /**
   * Lock observed by the last load. Load never acquires, takes over or deletes a
   * lock; blocking and takeover land with pp-00013, which reads this field.
   */
  lock: LockStatus;
  recovery: RecoveryState;
}

/**
 * Command entries are typed by the command layer (pp-00011). The scaffold
 * reserves the undo slots only; it does not invent a command vocabulary.
 */
export type UndoEntry = unknown;

export interface UndoState {
  past: UndoEntry[];
  future: UndoEntry[];
}

/** Load/recovery actions. UI components call these; they never set state directly. */
export interface SessionActions {
  /** Load a Campaign folder from disk. Returns the decision for callers/tests. */
  openCampaign(dir: string, storage: StorageClient): Promise<CampaignLoadResult['kind']>;
  /** Restore the offered backup, then reload. */
  restoreBackup(storage: StorageClient): Promise<'restored' | 'failed' | 'no-recovery'>;
  /** Retry the load for the folder currently on a recovery surface. */
  retryLoad(storage: StorageClient): Promise<CampaignLoadResult['kind'] | 'no-recovery'>;
  /** Soft-delete a Pin or panel (INV-4: undoable until confirm + successful save). */
  requestDelete(target: DeletionTarget): void;
  /** Undo the most recent soft deletion. */
  undoDelete(): void;
  /** Re-apply the most recently undone deletion. */
  redoDelete(): void;
  /** Confirm all pending deletions, marking them dirty for the next save. */
  confirmPendingDeletions(): void;
  /**
   * Save the current campaign through the INV-4-aware path: unconfirmed deletions
   * are restored in the save view, and only a save whose bytes match the confirmed
   * view hardens those deletions.
   */
  saveNow(dir: string, storage: StorageClient): Promise<'saved' | 'invalid' | 'failed' | 'error' | 'skipped'>;
}

export type AppState = {
  ui: UiState;
  campaign: CampaignDoc | null;
  status: StatusState;
  undo: UndoState;
  /** INV-4 deletion session; null until a campaign hydrates. */
  deletionSession: DeletionSessionState | null;
} & SessionActions;

/**
 * The storage seam as the UI sees it.
 *
 * Re-exported here so `ui/` depends on `store/` only (dependency rule §5.10): a
 * component may receive the client, but it must not reach into `storage/` itself.
 */
export type SessionStorage = StorageClient;

const initialState = {
  ui: {
    activeMapId: null,
    selection: [],
    lookup: { open: false, query: '' },
  },
  campaign: null,
  status: {
    dirty: false,
    saving: 'idle',
    lastSavedAt: null,
    dir: null,
    lock: { state: 'none' },
    recovery: { kind: 'none' },
  },
  undo: {
    past: [],
    future: [],
  },
  deletionSession: null,
} satisfies Omit<AppState, keyof SessionActions>;

/** The slices a non-hydrating load result leaves exactly as they were. */
function unchangedSession(state: AppState): Pick<AppState, 'campaign' | 'ui' | 'undo' | 'deletionSession'> {
  return { campaign: state.campaign, ui: state.ui, undo: state.undo, deletionSession: state.deletionSession };
}

/** Pure mapping from a load decision to the next store slices. */
export function stateForLoadResult(
  state: AppState,
  dir: string,
  result: CampaignLoadResult,
): Pick<AppState, 'campaign' | 'ui' | 'status' | 'undo' | 'deletionSession'> {
  switch (result.kind) {
    case 'loaded':
      return {
        campaign: result.doc,
        ui: {
          ...state.ui,
          activeMapId: result.doc.maps[0]?.id ?? null,
          selection: [],
        },
        status: {
          ...state.status,
          dirty: false,
          saving: 'idle',
          dir,
          lock: result.lock,
          recovery: { kind: 'none' },
        },
        undo: { past: [], future: [] },
        deletionSession: startDeletionSession(result.doc),
      };
    case 'recoverable':
      return {
        ...unchangedSession(state),
        status: {
          ...state.status,
          recovery: {
            kind: 'recoverable',
            dir,
            liveError: result.liveError,
            bakRotatedAt: result.bakRotatedAt,
            warnings: result.warnings,
            lock: result.lock,
            restoreError: null,
          },
        },
      };
    case 'safe-mode':
      return {
        ...unchangedSession(state),
        status: {
          ...state.status,
          recovery: {
            kind: 'safe-mode',
            dir,
            liveError: result.liveError,
            bakError: result.bakError,
            rawLive: result.rawLive,
            lock: result.lock,
          },
        },
      };
    case 'invalid':
      return {
        ...unchangedSession(state),
        status: {
          ...state.status,
          recovery: {
            kind: 'invalid',
            dir,
            detail: result.detail,
            issues: result.issues,
          },
        },
      };
    case 'failed':
      return {
        ...unchangedSession(state),
        status: {
          ...state.status,
          recovery: { kind: 'failed', dir, detail: result.error.message },
        },
      };
  }
}

/** The folder currently awaiting a recovery decision, if any. */
export function recoveryDir(state: AppState): string | null {
  return state.status.recovery.kind === 'none' ? null : state.status.recovery.dir;
}

/**
 * Apply a deletion-session transition to the store slices.
 *
 * `campaign` mirrors `session.doc`; `dirty` is the session's own flag OR-ed with
 * the store's, so confirming (or undoing) deletions never clears an unrelated
 * unsaved-edit flag once the command layer (pp-00019) shares `status.dirty`.
 */
function withSession(
  state: AppState,
  session: DeletionSessionState,
): Pick<AppState, 'campaign' | 'status' | 'deletionSession'> {
  return {
    deletionSession: session,
    campaign: session.doc,
    status: { ...state.status, dirty: session.dirty || state.status.dirty },
  };
}

export const useAppStore = create<AppState>((set, get) => ({
  ...initialState,

  async openCampaign(dir, storage) {
    const result = await loadCampaign(dir, storage);
    set((state) => stateForLoadResult(state, dir, result));
    return result.kind;
  },

  async restoreBackup(storage) {
    const current = get().status.recovery;
    if (current.kind !== 'recoverable') return 'no-recovery';

    const result = await restoreCampaignBackup(current.dir, storage);
    if (result.kind === 'failed') {
      set((state) => ({
        status: {
          ...state.status,
          recovery:
            state.status.recovery.kind === 'recoverable'
              ? {
                  ...state.status.recovery,
                  restoreError: result.error.message,
                }
              : state.status.recovery,
        },
      }));
      return 'failed';
    }

    set((state) => stateForLoadResult(state, current.dir, result.load));
    return 'restored';
  },

  async retryLoad(storage) {
    const dir = recoveryDir(get());
    if (dir === null) return 'no-recovery';
    const result = await loadCampaign(dir, storage);
    set((state) => stateForLoadResult(state, dir, result));
    return result.kind;
  },

  requestDelete(target) {
    set((state) =>
      state.deletionSession === null
        ? {}
        : withSession(state, requestSessionDelete(state.deletionSession, target)),
    );
  },

  undoDelete() {
    set((state) =>
      state.deletionSession === null
        ? {}
        : withSession(state, undoDeletionSession(state.deletionSession)),
    );
  },

  redoDelete() {
    set((state) =>
      state.deletionSession === null
        ? {}
        : withSession(state, redoDeletionSession(state.deletionSession)),
    );
  },

  confirmPendingDeletions() {
    set((state) =>
      state.deletionSession === null
        ? {}
        : withSession(state, confirmSessionDeletions(state.deletionSession)),
    );
  },

  async saveNow(dir, storage) {
    const current = get();
    // Refuse while a recovery surface is up, or when `dir` is not the hydrated
    // campaign's folder: `campaign` can belong to a previously loaded folder
    // while a failed load left a recovery decision for this one.
    if (current.status.recovery.kind !== 'none') return 'skipped';
    if (current.status.dir !== null && current.status.dir !== dir) return 'skipped';

    const saver = createCampaignSaver({
      dir,
      storage,
      // Re-read at save time (never a call-time snapshot): the saver contract
      // is "called per save so edits are never stale" (SV12).
      getCampaign: () => {
        const session = get().deletionSession;
        return session !== null ? documentForSave(session) : get().campaign;
      },
    });
    try {
      const outcome = await saver.saveNow();
      if (outcome.kind === 'saved') {
        set((s) => ({
          deletionSession:
            s.deletionSession !== null
              ? markSaveSucceeded(s.deletionSession, outcome.json)
              : s.deletionSession,
          status: {
            ...s.status,
            dirty: s.deletionSession?.dirty ?? false,
            saving: 'idle',
            lastSavedAt: outcome.savedAt,
          },
        }));
      } else if (outcome.kind === 'failed' || outcome.kind === 'error') {
        set((s) => ({
          deletionSession:
            s.deletionSession !== null ? markSaveFailed(s.deletionSession) : s.deletionSession,
          status: { ...s.status, saving: outcome.kind === 'error' ? 'failed' : s.status.saving },
        }));
      } else if (outcome.kind === 'invalid') {
        set((s) => ({ status: { ...s.status, saving: 'failed' } }));
      }
      return outcome.kind;
    } finally {
      saver.dispose();
    }
  },
}));
