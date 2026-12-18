import { create } from 'zustand';
import type { CampaignDoc, IsoTimestamp, Uuid } from '../domain/campaign.js';
import {
  newPin,
  type CampaignCommand,
  type DeletionTarget,
  type PinDraft,
  type PinIdentity,
} from '../domain/commands.js';
import type { LockStatus, StorageClient } from '../storage/StorageClient.js';
import {
  loadCampaign,
  restoreCampaignBackup,
  type CampaignLoadDecision,
} from './campaignLoader.js';
import {
  confirmDeletions as confirmSessionDeletions,
  dispatchCommand as dispatchSessionCommand,
  documentForSave,
  markSaveFailed,
  markSaveSucceeded,
  redo as redoSessionCommand,
  startDeletionSession,
  undo as undoSessionCommand,
  type DeletionSessionState,
} from './deletionSession.js';
import { createAutosaveScheduler, type AutosaveScheduler } from './autosaveScheduler.js';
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
 * The GM undo stack, mirrored from the deletion session on every command: the
 * inverse commands, oldest first, and the commands a redo would re-apply.
 */
export interface UndoState {
  past: readonly CampaignCommand[];
  future: readonly CampaignCommand[];
}

/** Identity for a new Pin: a fresh id and the moment of its creation. */
function createPinIdentity(): PinIdentity {
  return { id: crypto.randomUUID(), now: new Date().toISOString() };
}

/** Session actions. UI components call these; they never set state directly. */
export interface SessionActions {
  /** Load a Campaign folder from disk. Returns the decision for callers/tests. */
  openCampaign(dir: string, storage: StorageClient): Promise<CampaignLoadDecision['kind']>;
  /** Restore the offered backup, then reload. */
  restoreBackup(storage: StorageClient): Promise<'restored' | 'failed' | 'no-recovery'>;
  /** Retry the load for the folder currently on a recovery surface. */
  retryLoad(storage: StorageClient): Promise<CampaignLoadDecision['kind'] | 'no-recovery'>;
  /**
   * Hand the store a storage client for the autosave and the close-time
   * flush. Returns `detachStorage` for the caller's cleanup.
   */
  attachStorage(storage: StorageClient): () => void;
  /** Take the storage client back and cancel any armed autosave. */
  detachStorage(): void;
  /**
   * Save anything still pending now, awaiting a save already running. Called
   * before the window closes so the newest edit is not lost in the debounce.
   */
  flushAutosave(): Promise<void>;
  /**
   * Apply one command to the Campaign (apply → push the inverse → clear redo →
   * mark dirty → arm the 2 s autosave). A no-op while no Campaign is hydrated.
   * Throws `CommandError` when the command names an entity that is not there.
   */
  dispatch(command: CampaignCommand): void;
  /** Create a Pin on a Map and select it. Returns its id, or null without a Campaign. */
  addPin(draft: PinDraft): Uuid | null;
  /** Soft-delete a Pin or panel (INV-4: undoable until confirm + successful save). */
  requestDelete(target: DeletionTarget): void;
  /** Undo the most recent command; an undone deletion is pending again. */
  undoCommand(): void;
  /** Re-apply the most recently undone command. */
  redoCommand(): void;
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
export type {
  CampaignDoc,
  JournalLink,
  Marker,
  MarkerCategory,
  Panel,
  Point,
  Uuid,
} from '../domain/campaign.js';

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
 * `campaign` and `undo` mirror the session's document and stacks. `dirty` is
 * the session's own flag OR-ed with the store's, so confirming (or undoing)
 * deletions never clears an unrelated unsaved-edit flag. Only a successful
 * save clears it, and only for a document that did not change while it ran.
 */
function withSession(
  state: AppState,
  session: DeletionSessionState,
): Pick<AppState, 'campaign' | 'status' | 'undo' | 'deletionSession'> {
  return {
    deletionSession: session,
    campaign: session.doc,
    undo: { past: session.undo, future: session.redo },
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

  attachStorage(storage) {
    attachedStorage = storage;
    if (autosave === null) {
      // The scheduler re-arms after a rejected save; a failed outcome reaches
      // the GM through `status`, so it is turned into a rejection here.
      autosave = createAutosaveScheduler({ save: () => runAutosave().then(unsavedOnFailure) });
    }
    return () => {
      get().detachStorage();
    };
  },

  detachStorage() {
    attachedStorage = null;
    autosave?.dispose();
    autosave = null;
  },

  async flushAutosave() {
    await autosave?.flush();
  },

  dispatch(command) {
    const current = get();
    if (current.deletionSession === null) return;
    // A stale command throws here, before `set`, so the session stays untouched.
    const next = dispatchSessionCommand(current.deletionSession, command);
    // A deletion changes nothing on disk until confirmed; any other edit is unsaved work.
    publishSession(next, command.type === 'delete' ? undefined : true);
    autosave?.tick();
  },

  addPin(draft) {
    const current = get();
    if (current.deletionSession === null) return null;
    const pin = newPin(draft, createPinIdentity());
    publishSession(dispatchSessionCommand(current.deletionSession, { type: 'addPin', pin }), true);
    set((s) => ({ ui: { ...s.ui, selection: [pin.id] } }));
    autosave?.tick();
    return pin.id;
  },

  requestDelete(target) {
    const current = get();
    if (current.deletionSession === null) return;
    publishSession(dispatchSessionCommand(current.deletionSession, { type: 'delete', target }));
  },

  undoCommand() {
    const current = get();
    if (current.deletionSession === null) return;
    const next = undoSessionCommand(current.deletionSession);
    // Nothing to undo leaves the session object as it was.
    if (next === current.deletionSession) return;
    publishSession(next, true);
    autosave?.tick();
  },

  redoCommand() {
    const current = get();
    if (current.deletionSession === null) return;
    const next = redoSessionCommand(current.deletionSession);
    if (next === current.deletionSession) return;
    publishSession(next, true);
    autosave?.tick();
  },

  confirmPendingDeletions() {
    const current = get();
    if (current.deletionSession === null) return;
    const next = confirmSessionDeletions(current.deletionSession);
    if (next === current.deletionSession) return;
    publishSession(next, true);
    autosave?.tick();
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
    return runSave(dir, storage);
  },
}));

/**
 * Publish a session transition: `campaign` and `undo` mirror it, and the
 * Campaign is dirty — with `dirty` given, or whenever the session itself has
 * unsaved work when it is not.
 */
function publishSession(next: DeletionSessionState, dirty?: boolean): void {
  const current = useAppStore.getState();
  const slices = withSession(current, next);
  useAppStore.setState({ ...slices, status: { ...slices.status, dirty: dirty ?? slices.status.dirty } });
}

/** The storage client of the hydrated Campaign, handed over by the composition root. */
let attachedStorage: StorageClient | null = null;
/** The one autosave scheduler of the session; armed by every mutating command. */
let autosave: AutosaveScheduler | null = null;

/** One autosave attempt: the hydrated folder through the attached client. */
async function runAutosave(): Promise<SaveResult | null> {
  const { status } = useAppStore.getState();
  if (attachedStorage === null || status.dir === null) return null;
  return runSave(status.dir, attachedStorage);
}

/** Resolve when the save wrote the Campaign; reject when it did not. */
function unsavedOnFailure(result: SaveResult | null): Promise<void> {
  return result === 'saved' || result === null ? Promise.resolve() : Promise.reject(new Error('autosave failed'));
}

type SaveResult = 'saved' | 'invalid' | 'failed' | 'error' | 'skipped';

/**
 * Save once through the INV-4-aware path, then reconcile the session with what
 * was written: a write of the confirmed view hardens those deletions, and a
 * successful write clears `dirty` unless a command landed while it ran.
 */
async function runSave(dir: string, storage: StorageClient): Promise<SaveResult> {
  const current = useAppStore.getState();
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
      const { deletionSession, campaign } = useAppStore.getState();
      return deletionSession !== null ? documentForSave(deletionSession) : campaign;
    },
  });
  useAppStore.setState((s) => ({ status: { ...s.status, saving: 'saving' } }));
  try {
    const outcome = await saver.saveNow();
    if (outcome.kind !== 'saved') {
      // A failed write may be retried; nothing it would have hardened is hardened.
      if (outcome.kind !== 'skipped') {
        useAppStore.setState((s) => ({
          deletionSession: s.deletionSession === null ? null : markSaveFailed(s.deletionSession),
          status: { ...s.status, saving: 'failed' },
        }));
      }
      return outcome.kind;
    }

    useAppStore.setState((s) => {
      const session = s.deletionSession;
      const hardened = session === null ? null : markSaveSucceeded(session, outcome.json);
      return {
        deletionSession: hardened,
        status: {
          ...s.status,
          saving: 'idle',
          lastSavedAt: outcome.savedAt,
          // Each command replaces the session object, so a different object than
          // the one the save started from means an edit landed meanwhile.
          dirty: (hardened?.dirty ?? false) || s.deletionSession !== current.deletionSession,
        },
      };
    });
    return outcome.kind;
  } finally {
    saver.dispose();
  }
}
