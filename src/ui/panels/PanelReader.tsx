/**
 * Read-only note view (panels in the document model).
 *
 * Opening an attached note shows its title and sanitized rendered body without
 * editing controls; the Edit button switches the workspace to `PanelEditor`.
 */
import { useCallback, type ReactElement } from 'react';
import type { Panel, PanelAssetPort } from '../../store/index.js';
import { IconEdit } from '../icons.js';
import { PanelBody } from './PanelBody.js';
import { usePanelImages } from './usePanelImages.js';

export interface PanelReaderProps {
  readonly panel: Panel;
  readonly assetPort: PanelAssetPort;
  readonly onEdit: () => void;
}

export function PanelReader({ panel, assetPort, onEdit }: PanelReaderProps): ReactElement {
  const images = usePanelImages(assetPort, panel.assetPaths);
  const resolveImageSrc = useCallback(
    (assetPath: string): string | null => images.get(assetPath) ?? null,
    [images],
  );
  const isEmpty = panel.bodyMarkdown.trim().length === 0;

  return (
    <section className="panel-reader" aria-label={`Read ${panel.title}`}>
      <header className="panel-reader-head">
        <h4 className="panel-reader-title">{panel.title}</h4>
        <button
          type="button"
          className="panel-action-button panel-edit-button"
          aria-label="Edit note"
          title="Edit note"
          onClick={onEdit}
        >
          <IconEdit size={13} />
          <span>Edit</span>
        </button>
      </header>
      {isEmpty ? (
        <p className="surface-hint panel-reader-empty">This note is empty.</p>
      ) : (
        <div className="panel-reader-body" aria-label="Note content">
          <PanelBody panel={panel} resolveImageSrc={resolveImageSrc} />
        </div>
      )}
    </section>
  );
}
