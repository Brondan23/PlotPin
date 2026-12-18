/**
 * Return the session store to its pre-hydration state.
 *
 * Shared by the store and App tests so every suite starts from the same shape.
 */
import { useAppStore } from '../../src/store/index.js';

export function resetStore(): void {
  useAppStore.getState().detachStorage();
  useAppStore.setState({
    campaign: null,
    ui: { activeMapId: null, selection: [], lookup: { open: false, query: '' } },
    status: {
      dirty: false,
      saving: 'idle',
      lastSavedAt: null,
      dir: null,
      lock: { state: 'none' },
      recovery: { kind: 'none' },
    },
    undo: { past: [], future: [] },
    deletionSession: null,
  });
}
