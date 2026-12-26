/**
 * Pending note-delete state shared by the Pin note workspace and Quick Lookup.
 *
 * Resolving the pending id against the live panel list keeps the confirmation
 * dialog tied to the current revision and hides it if the note disappears
 * (for example through undo).
 */
import { useCallback, useState } from 'react';
import { useAppStore, type Panel, type Uuid } from '../../store/index.js';

export interface PanelDeleteController {
  readonly panel: Panel | null;
  readonly request: (panelId: Uuid) => void;
  readonly cancel: () => void;
  /** Confirm the pending deletion and return the removed panel id, if any. */
  readonly confirm: () => Uuid | null;
}

export function usePanelDelete(panels: readonly Panel[]): PanelDeleteController {
  const [pendingId, setPendingId] = useState<Uuid | null>(null);
  const panel =
    pendingId === null
      ? null
      : panels.find((candidate) => candidate.id === pendingId) ?? null;

  const request = useCallback((panelId: Uuid): void => {
    setPendingId(panelId);
  }, []);
  const cancel = useCallback((): void => {
    setPendingId(null);
  }, []);
  const confirm = useCallback((): Uuid | null => {
    if (panel === null) return null;
    useAppStore.getState().confirmDelete({ entity: 'panel', id: panel.id });
    setPendingId(null);
    return panel.id;
  }, [panel]);

  return { panel, request, cancel, confirm };
}
