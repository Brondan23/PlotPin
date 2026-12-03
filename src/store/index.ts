import { create } from 'zustand';
import type { CampaignDoc, IsoTimestamp, Uuid } from '../domain/campaign.js';

/**
 * Store shape reserved by Architecture Doc §5.5. Only serializable domain
 * state lives here; behaviour lands with the command layer in pp-00011+.
 *
 * The slices exist now so later work has one agreed shape, not so the
 * scaffold can mutate a Campaign. `campaign` stays null until load exists.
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

export interface StatusState {
  dirty: boolean;
  saving: SaveState;
  lastSavedAt: IsoTimestamp | null;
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

export interface AppState {
  ui: UiState;
  campaign: CampaignDoc | null;
  status: StatusState;
  undo: UndoState;
}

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
  },
  undo: {
    past: [],
    future: [],
  },
} satisfies AppState;

export const useAppStore = create<AppState>(() => initialState);
