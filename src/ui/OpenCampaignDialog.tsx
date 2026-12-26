/**
 * Modal wrapper around `OpenCampaignPanel` so the GM can open or switch to
 * another Campaign folder at any time via the Campaign menu or Ctrl+O.
 */
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react';
import type { SessionStorage } from '../store/index.js';
import { OpenCampaignPanel } from './OpenCampaignPanel.js';
import { trapDialogTab } from './dialogKeys.js';
import { IconClose, IconFolderOpen } from './icons.js';

export interface OpenCampaignDialogProps {
  readonly open: boolean;
  readonly storage: SessionStorage;
  readonly onClose: () => void;
}

export function OpenCampaignDialog({
  open,
  storage,
  onClose,
}: OpenCampaignDialogProps): ReactElement | null {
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
        className="modal-card open-campaign-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Open a Campaign"
        onKeyDown={onKeyDown}
      >
        <div className="modal-header">
          <div className="modal-title-group">
            <IconFolderOpen size={18} />
            <h2 className="modal-title">Switch or open Campaign</h2>
          </div>
          <button
            type="button"
            className="icon-action-btn"
            aria-label="Close open Campaign dialog"
            onClick={onClose}
          >
            <IconClose size={15} />
          </button>
        </div>
        <OpenCampaignPanel storage={storage} showHeading={false} onHydrated={onClose} />
      </div>
    </div>
  );
}
