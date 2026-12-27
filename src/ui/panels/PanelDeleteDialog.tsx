/**
 * Confirm deletion of a note (panel in the document model).
 *
 * Deletion stays soft until the GM confirms here and a save writes the result
 * (INV-4). Cancel takes focus so Enter does not delete, and Escape cancels
 * without bubbling to a containing modal.
 */
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react';
import type { Panel } from '../../store/index.js';
import { trapDialogTab } from '../dialogKeys.js';

export interface PanelDeleteDialogProps {
  readonly panel: Panel;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function PanelDeleteDialog({
  panel,
  onConfirm,
  onCancel,
}: PanelDeleteDialogProps): ReactElement {
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    event.stopPropagation();
    trapDialogTab(event);
    if (event.key !== 'Escape') return;
    event.preventDefault();
    onCancel();
  };

  return (
    <div
      className="panel-delete-dialog"
      role="alertdialog"
      aria-label={`Delete ${panel.title}?`}
      onKeyDown={onKeyDown}
    >
      <h3 className="panel-delete-title">Delete &ldquo;{panel.title}&rdquo;?</h3>
      <p className="surface-hint">
        The note is removed from the Campaign and from every Pin. You can undo until a save
        completes.
      </p>
      <div className="panel-delete-actions">
        <button type="button" className="panel-delete-button" onClick={onConfirm}>
          Delete Note
        </button>
        <button type="button" autoFocus onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
