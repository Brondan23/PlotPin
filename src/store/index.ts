import { create } from 'zustand';
import type { CampaignDoc, IsoTimestamp, Uuid } from '../domain/campaign.js';
import {
  newPanel,
  newPin,
  type CampaignCommand,
  type DeletionTarget,
  type PanelDraft,
  type PanelIdentity,
  type PinDraft,
  type PinIdentity,
} from '../domain/commands.js';
export type { PanelDraft, PanelPatch, PinPatch } from '../domain/commands.js';
export { isPanelAssetPath } from '../domain/panelAssetPath.js';
export { createPanelAssetPort } from './panelAssets.js';
export type { PanelAssetPort, PanelImageFile } from './panelAssets.js';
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

/** Outcome kind returned by `openCampaign`, derived from the loader decision. */
export type CampaignLoadKind = CampaignLoadDecision['kind'];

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

/** Identity for a new panel, filled the same way as a Pin's. */
function createPanelIdentity(): PanelIdentity {
  return { id: crypto.randomUUID(), now: new Date().toISOString() };
}

/** Session actions. UI components call these; they never set state directly. */
export interface SessionActions {
  /**
   * Load a Campaign folder from disk. Returns the decision for callers/tests.
   * Any decision other than `failed` remembers `dir` as the last opened Campaign.
   */
  openCampaign(dir: string, storage: StorageClient): Promise<CampaignLoadKind>;
  /**
   * Return from a failed load (nothing was hydrated) to the welcome state.
   * Used when startup cannot open the remembered Campaign and falls back to the
   * Campaign Chooser; recovery decisions are left untouched.
   */
  dismissFailedLoad(): void;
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
   * Save anything still pending now, awaiting a save already running. Resolves
   * `true` when the Campaign is clean afterwards. Called before the window closes.
   */
  flushAutosave(): Promise<boolean>;
  /**
   * Apply one command to the Campaign (apply → push the inverse → clear redo →
   * mark dirty → arm the 2 s autosave). A no-op while no Campaign is hydrated.
   * Throws `CommandError` when the command names an entity that is not there.
   */
  dispatch(command: CampaignCommand): void;
  /** Create a Pin on a Map and select it. Returns its id, or null without a Campaign. */
  addPin(draft: PinDraft): Uuid | null;
  /**
   * Create a panel, optionally attaching it to a Pin in the same undoable
   * command. Returns its id, or null without a Campaign.
   */
  addPanel(draft: PanelDraft, attachToPinId?: Uuid): Uuid | null;
  /** Soft-delete a Pin or panel (INV-4: undoable until confirm + successful save). */
  requestDelete(target: DeletionTarget): void;
  /**
   * Delete an entity the GM has confirmed in the delete dialog: soft-delete it
   * and mark it confirmed, so the next successful save makes the deletion hard.
   */
  confirmDelete(target: DeletionTarget): void;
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
   * Open or close the Quick Lookup palette. Closing clears the query. UI/session
   * state only: never mutates the Campaign document or triggers autosave.
   */
  setLookupOpen(open: boolean): void;
  /**
   * Update the Quick Lookup search query. UI/session state only.
   */
  setLookupQuery(query: string): void;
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
export type { CampaignDirEntry } from '../storage/StorageClient.js';
export type {
  CampaignDoc,
  CampaignMap,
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

/** Preference storage is advisory: failing to remember must never fail an open. */
async function rememberOpenedCampaign(dir: string, storage: StorageClient): Promise<void> {
  try {
    await storage.rememberCampaignDir(dir);
  } catch {
    // The Campaign stays open; the next successful open retries the preference.
  }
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
    if (decision.kind !== 'failed') await rememberOpenedCampaign(dir, storage);
    return decision.kind;
  },

  dismissFailedLoad() {
    if (get().status.recovery.kind !== 'failed') return;
    set((state) => ({
      status: { ...state.status, recovery: { kind: 'none' } },
    }));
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
      autosave = createAutosaveScheduler({ save: () => runAutosave().then(settleAutosave) });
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

  async flushAutosave(): Promise<boolean> {
    await autosave?.flush();
    // A failed write leaves the Campaign dirty, so "clean" means the last write landed.
    return !get().status.dirty;
  },

  dispatch(command) {
    // A deletion changes nothing on disk until it is confirmed; any other edit is unsaved work.
    transitionSession((session) => dispatchSessionCommand(session, command), command.type === 'delete' ? undefined : true);
  },

  addPin(draft) {
    if (get().deletionSession === null) return null;
    const pin = newPin(draft, createPinIdentity());
    get().dispatch({ type: 'addPin', pin });
    set((s) => ({ ui: { ...s.ui, selection: [pin.id] } }));
    return pin.id;
  },

  addPanel(draft, attachToPinId) {
    if (get().deletionSession === null) return null;
    const panel = newPanel(draft, createPanelIdentity());
    get().dispatch(
      attachToPinId === undefined
        ? { type: 'addPanel', panel }
        : { type: 'addPanel', panel, attachToPinId },
    );
    return panel.id;
  },

  requestDelete(target) {
    get().dispatch({ type: 'delete', target });
  },

  confirmDelete(target) {
    transitionSession(
      (session) => confirmSessionDeletions(dispatchSessionCommand(session, { type: 'delete', target })),
      true,
    );
  },

  undoCommand() {
    transitionSession(undoSessionCommand, true);
  },

  redoCommand() {
    transitionSession(redoSessionCommand, true);
  },

  confirmPendingDeletions() {
    transitionSession(confirmSessionDeletions, true);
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

  setLookupOpen(open) {
    set((state) => {
      const nextLookup: LookupState = open
        ? { ...state.ui.lookup, open: true }
        : { open: false, query: '' };
      if (state.ui.lookup.open === nextLookup.open && state.ui.lookup.query === nextLookup.query) {
        return {};
      }
      return { ui: { ...state.ui, lookup: nextLookup } };
    });
  },

  setLookupQuery(query) {
    set((state) => {
      if (state.ui.lookup.query === query) return {};
      return { ui: { ...state.ui, lookup: { ...state.ui.lookup, query } } };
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

/**
 * Run one session transition on the hydrated session and publish the result. A
 * transition that changes nothing leaves the store untouched; any change arms the
 * autosave. `dirty` overrides the flag the session would otherwise report.
 */
function transitionSession(
  transition: (session: DeletionSessionState) => DeletionSessionState,
  dirty?: boolean,
): void {
  const session = useAppStore.getState().deletionSession;
  if (session === null) return;
  const next = transition(session);
  if (next === session) return;
  publishSession(next, dirty);
  autosave?.tick();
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

/**
 * The scheduler retries a rejected save. Only a write that failed is retried; a
 * save that wrote, was skipped on purpose (recovery surface, another folder) or
 * refused an invalid Campaign is settled, so it does not re-arm every 2 s.
 */
function settleAutosave(result: SaveResult | null): Promise<void> {
  return result === 'failed' || result === 'error'
    ? Promise.reject(new Error(`autosave ${result}`))
    : Promise.resolve();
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
      // A skipped save never left the saving state, so release it without failing.
      if (outcome.kind === 'skipped') {
        useAppStore.setState((s) => ({ status: { ...s.status, saving: 'idle' } }));
      } else {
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
        // A save can retire history (a hard-deleted entity's inverses), so the
        // mirror the UI reads stays in step with the session.
        ...(hardened === null ? {} : { undo: { past: hardened.undo, future: hardened.redo } }),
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
