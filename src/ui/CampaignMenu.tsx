/**
 * Campaign & Studio dropdown menu (Wireframe Iteration 4 top-bar `⋯` menu).
 *
 * Implements WAI-ARIA menu keyboard navigation (ArrowDown, ArrowUp, Home, End,
 * Escape), outside-pointer dismissal, and focus restoration to the trigger.
 */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from 'react';
import {
  IconFitView,
  IconFolderOpen,
  IconKeyboard,
  IconLogOut,
  IconMenuDots,
  IconPlus,
  IconSave,
  IconSearch,
} from './icons.js';

export interface CampaignMenuProps {
  readonly hasCampaign: boolean;
  readonly hasActiveMap: boolean;
  readonly canSaveNow: boolean;
  readonly onOpenCampaignModal: () => void;
  readonly onSaveNow: () => void;
  readonly onOpenLookup: () => void;
  readonly onAddPinAtCentre: () => void;
  readonly onResetMapView: () => void;
  readonly onOpenShortcuts: () => void;
  readonly onQuit: () => void;
}

export function CampaignMenu({
  hasCampaign,
  hasActiveMap,
  canSaveNow,
  onOpenCampaignModal,
  onSaveNow,
  onOpenLookup,
  onAddPinAtCentre,
  onResetMapView,
  onOpenShortcuts,
  onQuit,
}: CampaignMenuProps): ReactElement {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    firstItemRef.current?.focus();

    const onPointerDown = (event: MouseEvent): void => {
      if (rootRef.current !== null && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onStudioShortcut = (event: KeyboardEvent): void => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const opensStudioModal =
        (mod && !event.altKey && (key === 'k' || key === 'o'))
        || (!mod && !event.altKey && event.key === '?');
      if (opensStudioModal) setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onStudioShortcut);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onStudioShortcut);
    };
  }, [open]);

  const closeAndReturnFocus = (): void => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const runAction = (action: () => void): void => {
    setOpen(false);
    triggerRef.current?.focus();
    action();
  };

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeAndReturnFocus();
      return;
    }
    if (
      event.key !== 'ArrowDown'
      && event.key !== 'ArrowUp'
      && event.key !== 'Home'
      && event.key !== 'End'
    ) {
      return;
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
    );
    if (items.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const current = items.findIndex((item) => item === document.activeElement);
    const base = current === -1 ? 0 : current;
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : event.key === 'ArrowDown'
            ? (base + 1) % items.length
            : (base - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <div className="menu-anchor" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`icon-action-btn${open ? ' is-open' : ''}`}
        aria-label="Campaign menu"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Campaign menu"
        onClick={() => {
          setOpen((prev) => !prev);
        }}
      >
        <IconMenuDots size={16} />
      </button>

      {open ? (
        <div
          className="dropdown-menu campaign-dropdown"
          role="menu"
          aria-label="Campaign menu"
          onKeyDown={onMenuKeyDown}
        >
          <div className="dropdown-section-label">Campaign</div>
          <button
            ref={firstItemRef}
            type="button"
            role="menuitem"
            className="dropdown-item"
            onClick={() => {
              runAction(onOpenCampaignModal);
            }}
          >
            <IconFolderOpen size={15} />
            <span className="dropdown-item-label">Open Campaign folder…</span>
            <kbd className="dropdown-kbd">Ctrl+O</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="dropdown-item"
            disabled={!canSaveNow}
            onClick={() => {
              runAction(onSaveNow);
            }}
          >
            <IconSave size={15} />
            <span className="dropdown-item-label">Save Campaign now</span>
            <kbd className="dropdown-kbd">Ctrl+S</kbd>
          </button>

          {hasCampaign ? (
            <>
              <div className="dropdown-divider" role="separator" />
              <div className="dropdown-section-label">Map &amp; Lookup</div>
              <button
                type="button"
                role="menuitem"
                className="dropdown-item"
                onClick={() => {
                  runAction(onOpenLookup);
                }}
              >
                <IconSearch size={15} />
                <span className="dropdown-item-label">Quick lookup…</span>
                <kbd className="dropdown-kbd">Ctrl+K</kbd>
              </button>
              {hasActiveMap ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="dropdown-item"
                    onClick={() => {
                      runAction(onAddPinAtCentre);
                    }}
                  >
                    <IconPlus size={15} />
                    <span className="dropdown-item-label">Add Pin at view centre</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="dropdown-item"
                    onClick={() => {
                      runAction(onResetMapView);
                    }}
                  >
                    <IconFitView size={15} />
                    <span className="dropdown-item-label">Reset Map view</span>
                  </button>
                </>
              ) : null}
            </>
          ) : null}

          <div className="dropdown-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="dropdown-item"
            onClick={() => {
              runAction(onOpenShortcuts);
            }}
          >
            <IconKeyboard size={15} />
            <span className="dropdown-item-label">Keyboard shortcuts…</span>
            <kbd className="dropdown-kbd">?</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="dropdown-item dropdown-item-danger"
            onClick={() => {
              runAction(onQuit);
            }}
          >
            <IconLogOut size={15} />
            <span className="dropdown-item-label">Quit PlotPin</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
