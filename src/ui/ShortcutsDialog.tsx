/**
 * Keyboard shortcuts reference modal.
 *
 * Keeps only ratified bindings (never claims unassigned open-question shortcuts
 * such as DD-5 GM/Player hotkeys).
 */
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react';
import { trapDialogTab } from './dialogKeys.js';
import { IconClose, IconKeyboard } from './icons.js';

export interface ShortcutsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const SHORTCUT_GROUPS = [
  {
    heading: 'Map navigation',
    items: [
      { keys: ['+', '−'], action: 'Zoom in or out on the active Map' },
      { keys: ['Shift', 'Arrows'], action: 'Pan across the active Map' },
      { keys: ['Double-click'], action: 'Place a new Pin on the Map' },
      { keys: ['Drag a Pin'], action: 'Move it; snaps within 8 px of another Pin' },
    ],
  },
  {
    heading: 'Pin browsing',
    items: [
      { keys: ['Arrows'], action: 'Step across Pins on the active Map' },
      { keys: ['Enter'], action: 'Select the highlighted Pin' },
      { keys: ['Shift', 'F10'], action: 'Open Pin actions menu' },
      { keys: ['Delete'], action: 'Delete the focused or selected Pin' },
      { keys: ['Esc'], action: 'Cancel overlay or clear Pin selection' },
    ],
  },
  {
    heading: 'Authoring & lookup',
    items: [
      { keys: ['Ctrl', 'K'], action: 'Quick lookup across Pins, Panels & Maps' },
      { keys: ['Ctrl', 'Z'], action: 'Undo last Pin or Panel command' },
      { keys: ['Ctrl', 'Shift', 'Z'], action: 'Redo undone command' },
      { keys: ['Ctrl', 'S'], action: 'Save Campaign immediately' },
      { keys: ['Ctrl', 'O'], action: 'Open Campaign folder' },
      { keys: ['?'], action: 'Show this shortcuts reference' },
    ],
  },
] as const;

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps): ReactElement | null {
  if (!open) return null;

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    trapDialogTab(event);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card shortcuts-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onKeyDown={onKeyDown}
      >
        <div className="modal-header">
          <div className="modal-title-group">
            <IconKeyboard size={18} />
            <h2 className="modal-title">Keyboard shortcuts</h2>
          </div>
          <button
            type="button"
            className="icon-action-btn"
            aria-label="Close shortcuts"
            autoFocus
            onClick={onClose}
          >
            <IconClose size={15} />
          </button>
        </div>

        <div className="shortcuts-grid">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.heading} className="shortcuts-group">
              <h3 className="shortcuts-group-title">{group.heading}</h3>
              <dl className="shortcuts-list">
                {group.items.map((item) => (
                  <div key={item.action} className="shortcuts-row">
                    <dt className="shortcuts-keys">
                      {item.keys.map((key) => (
                        <kbd key={key} className="kbd-pill">
                          {key}
                        </kbd>
                      ))}
                    </dt>
                    <dd className="shortcuts-desc">{item.action}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
