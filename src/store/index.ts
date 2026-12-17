import { create } from 'zustand';
import type { CampaignDoc, IsoTimestamp, Uuid } from '../domain/campaign.js';
import type { DeletionTarget } from '../domain/deletion.js';
import type { LockStatus, StorageClient } from '../storage/StorageClient.js';
import {
  loadCampaign,
  restoreCampaignBackup,
  type CampaignLoadDecision,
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

/** The recoverable branch: the load decision plus action-owned restore failure. */
type RecoverableRecovery = Omit<
  Extract<CampaignLoadDecision, { kind: 'recoverable' }>,
  'lock'
> & { readonly restoreError: string | null };
type SafeModeRecovery = Omit<Extract<CampaignLoadDecision, { kind: 'safeMode' }>, 'lock'>;
type InvalidRecovery = Omit<Extract<CampaignLoadDecision, { kind: 'invalid' }>, 'lock'>;
/** The failed branch stores the message, not the error object. */
type FailedRecovery = Omit<
  Extract<CampaignLoadDecision, { kind: 'failed' }>,
  'error'
> & { readonly detail: string };

/**
 * What the last load decided. `none` is the normal hydrated state; every other
 * kind keeps the user on a recovery surface and never hydrates a partial document.
 *
 * Each branch projects the load decision's own shape, so the store never re-declares
 * the recovery protocol. The observed lock lives only in `status.lock`; only
 * `restoreError` is session action state.
 */
export type RecoveryState =
  | { readonly kind: 'none' }
  | RecoverableRecovery
  | SafeModeRecovery
  | InvalidRecovery
  | FailedRecovery;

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

/** Session actions. UI components call these; they never set state directly. */
export interface SessionActions {
  /** Load a Campaign folder from disk. Returns the decision for callers/tests. */
  openCampaign(dir: string, storage: StorageClient): Promise<CampaignLoadDecision['kind']>;
  /** Restore the offered backup, then reload. */
  restoreBackup(storage: StorageClient): Promise<'restored' | 'failed' | 'no-recovery'>;
  /** Retry the load for the folder currently on a recovery surface. */
  retryLoad(storage: StorageClient): Promise<CampaignLoadDecision['kind'] | 'no-recovery'>;
  /** Soft-delete a Pin or panel (INV-4: undoable until confirm + successful save). */
  requestDelete(target: DeletionTarget): void;
  /** Undo the most recent soft deletion. */
  undoDelete(): void;
  /** Re-apply the most recently undone deletion. */
  redoDelete(): void;
  /** Confirm all pending deletions, marking them dirty for the next save. */
  confirmPendingDeletions(): void;
  /**
   * Switch the active Map. UI/session state only (pp-00046): the Campaign
   * document, selection, dirty state, undo, deletion session and lookup stay
   * exactly as they were, and no save or autosave is triggered.
   */
  setActiveMap(mapId: Uuid): void;
  /**
   * Select one Pin, or clear the selection with null. UI/session state only
   * (pp-00048): the Campaign document, dirty state, undo, the deletion session
   * and lookup stay exactly as they were, and no save or autosave is triggered.
   */
  selectPin(pinId: Uuid | null): void;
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
export type { Marker, Uuid } from '../domain/campaign.js';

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

/** Pure projection from the load decision to the next store slices. */
function stateForLoadDecision(
  state: AppState,
  decision: CampaignLoadDecision,
): Pick<AppState, 'campaign' | 'ui' | 'status' | 'undo' | 'deletionSession'> {
  switch (decision.kind) {
    case 'hydrated':
      return {
        campaign: decision.doc,
        ui: {
          ...state.ui,
          activeMapId: decision.doc.maps[0]?.id ?? null,
          selection: [],
        },
        status: {
          ...state.status,
          dirty: false,
          saving: 'idle',
          dir: decision.dir,
          lock: decision.lock,
          recovery: { kind: 'none' },
        },
        undo: { past: [], future: [] },
        deletionSession: startDeletionSession(decision.doc),
      };
    case 'recoverable': {
      const { lock, ...recovery } = decision;
      return {
        ...unchangedSession(state),
        status: {
          ...state.status,
          lock,
          recovery: { ...recovery, restoreError: null },
        },
      };
    }
    case 'safeMode':
    case 'invalid': {
      const { lock, ...recovery } = decision;
      return {
        ...unchangedSession(state),
        status: {
          ...state.status,
          lock,
          recovery,
        },
      };
    }
    case 'failed':
      return {
        ...unchangedSession(state),
        status: {
          ...state.status,
          recovery: { kind: 'failed', dir: decision.dir, detail: decision.error.message },
        },
      };
  }
}

/** The folder currently awaiting a recovery decision, if any. */
function recoveryDir(state: AppState): string | null {
  return state.status.recovery.kind === 'none' ? null : state.status.recovery.dir;
}

/** Only a Pin of the hydrated Campaign can be selected; an unknown id is ignored. */
function markerExists(campaign: CampaignDoc | null, pinId: Uuid): boolean {
  return campaign !== null && campaign.markers.some((marker) => marker.id === pinId);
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
    const decision = await loadCampaign(dir, storage);
    set((state) => stateForLoadDecision(state, decision));
    return decision.kind;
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

    set((state) => stateForLoadDecision(state, result.load));
    return 'restored';
  },

  async retryLoad(storage) {
    const dir = recoveryDir(get());
    if (dir === null) return 'no-recovery';
    const decision = await loadCampaign(dir, storage);
    set((state) => stateForLoadDecision(state, decision));
    return decision.kind;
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

  setActiveMap(mapId) {
    set((state) => {
      if (state.campaign === null) return {};
      if (!state.campaign.maps.some((map) => map.id === mapId)) return {};
      if (state.ui.activeMapId === mapId) return {};
      return { ui: { ...state.ui, activeMapId: mapId } };
    });
  },

  selectPin(pinId) {
    set((state) => {
      if (pinId !== null && !markerExists(state.campaign, pinId)) return {};
      const nextSelection = pinId === null ? [] : [pinId];
      const unchanged = state.ui.selection.length === nextSelection.length
        && state.ui.selection.every((id, position) => id === nextSelection[position]);
      if (unchanged) return {};
      return { ui: { ...state.ui, selection: nextSelection } };
    });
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
