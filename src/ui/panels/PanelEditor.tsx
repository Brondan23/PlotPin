/**
 * Note editor (pp-00021, Architecture Doc §5.8; panels in the document model).
 *
 * The title and markdown body are a local draft: typing never dispatches a
 * command. Save note submits one `addPanel` (new) or `updatePanel` (existing)
 * command, so only then does the note enter the dirty state, undo stack and
 * autosave pipeline — the same mechanism as the inline Pin title editor.
 * Cancel or closing discards the draft. Preview renders through the sanitized
 * CommonMark renderer; attached images are copied through the PanelAssetPort
 * and referenced from the draft until Save note commits them.
 */
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import {
  useAppStore,
  type Panel,
  type PanelAssetPort,
  type PanelPatch,
  type Uuid,
} from '../../store/index.js';
import { PanelBody } from './PanelBody.js';
import { usePanelImages } from './usePanelImages.js';

export const NEW_NOTE_TITLE = 'Untitled Note';

interface Draft {
  readonly title: string;
  readonly bodyMarkdown: string;
  readonly assetPaths: readonly string[];
}

interface EditorError {
  readonly message: string;
}

function draftOf(panel: Panel): Draft {
  return {
    title: panel.title,
    bodyMarkdown: panel.bodyMarkdown,
    assetPaths: panel.assetPaths,
  };
}

function newNoteDraft(): Draft {
  return { title: NEW_NOTE_TITLE, bodyMarkdown: '', assetPaths: [] };
}

function sameAssetPaths(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((path, index) => path === right[index]);
}

/** The fields that differ from the last committed revision, or null when equal. */
function patchFor(candidate: Draft, baseline: Draft): PanelPatch | null {
  const patch: { title?: string; bodyMarkdown?: string; assetPaths?: string[] } = {};
  const title = candidate.title.trim();
  if (title.length > 0 && title !== baseline.title) patch.title = title;
  if (candidate.bodyMarkdown !== baseline.bodyMarkdown) patch.bodyMarkdown = candidate.bodyMarkdown;
  if (!sameAssetPaths(candidate.assetPaths, baseline.assetPaths)) {
    patch.assetPaths = [...candidate.assetPaths];
  }
  return Object.keys(patch).length === 0 ? null : patch;
}

function appendImageReference(body: string, fileName: string, path: string): string {
  const withoutExtension = fileName.replace(/\.[^.]+$/, '');
  const alt =
    withoutExtension.replace(/\s+/g, ' ').replace(/[[\]\\]/g, '\\$&').trim() || 'image';
  const separator = body.length === 0 ? '' : body.endsWith('\n') ? '\n' : '\n\n';
  return `${body}${separator}![${alt}](${path})`;
}

export interface PanelEditorProps {
  /** Existing note being edited, or undefined while creating a new draft. */
  readonly panel?: Panel;
  readonly pinId: Uuid;
  readonly assetPort: PanelAssetPort;
  readonly onSaved: (panelId: Uuid) => void;
  readonly onCancel: () => void;
}

export function PanelEditor({
  panel,
  pinId,
  assetPort,
  onSaved,
  onCancel,
}: PanelEditorProps): ReactElement {
  const [draft, setDraft] = useState<Draft>(() =>
    panel === undefined ? newNoteDraft() : draftOf(panel),
  );
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const [error, setError] = useState<EditorError | null>(null);

  // Undo/redo or an external command can replace the saved panel revision.
  // The draft follows the committed note, like the inline Pin title editor.
  useEffect(() => {
    if (panel === undefined) return;
    setDraft(draftOf(panel));
  }, [panel]);

  const saveDraft = (): void => {
    const title = draft.title.trim();
    if (title.length === 0) return;
    setError(null);
    try {
      if (panel === undefined) {
        const panelId = useAppStore.getState().addPanel(
          {
            title,
            bodyMarkdown: draft.bodyMarkdown,
            assetPaths: [...draft.assetPaths],
          },
          pinId,
        );
        if (panelId === null) {
          setError({ message: 'Could not save the note.' });
          return;
        }
        onSaved(panelId);
        return;
      }

      const patch = patchFor(draft, draftOf(panel));
      if (patch !== null) {
        useAppStore.getState().dispatch({ type: 'updatePanel', panelId: panel.id, patch });
      }
      onSaved(panel.id);
    } catch (saveError) {
      setError({
        message: saveError instanceof Error ? saveError.message : 'Could not save the note.',
      });
    }
  };

  const images = usePanelImages(assetPort, draft.assetPaths);
  const resolveImageSrc = useCallback(
    (assetPath: string): string | null => images.get(assetPath) ?? null,
    [images],
  );
  const previewBody = useMemo(
    () => ({ bodyMarkdown: draft.bodyMarkdown, assetPaths: [...draft.assetPaths] }),
    [draft.bodyMarkdown, draft.assetPaths],
  );

  const onPickImage = (file: File): void => {
    setError(null);
    const attach = async (): Promise<void> => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const path = await assetPort.attachPanelAsset({ fileName: file.name, bytes });
        setDraft((current) => ({
          ...current,
          bodyMarkdown: appendImageReference(current.bodyMarkdown, file.name, path),
          assetPaths: [...current.assetPaths, path],
        }));
      } catch (attachError) {
        setError({
          message:
            attachError instanceof Error ? attachError.message : 'Could not attach that image.',
        });
      }
    };
    void attach();
  };

  const trimmedTitle = draft.title.trim();

  return (
    <section
      className="panel-editor"
      aria-label={panel === undefined ? 'New note' : `Edit ${panel.title}`}
    >
      <label className="panel-editor-field">
        <span>Title</span>
        <input
          className="panel-editor-input"
          aria-label="Note title"
          value={draft.title}
          onChange={(event) => {
            const value = event.target.value;
            setDraft((current) => ({ ...current, title: value }));
          }}
        />
      </label>

      <div className="panel-editor-toolbar">
        <div className="panel-editor-mode" role="group" aria-label="Note view">
          <button
            type="button"
            className="panel-mode-button"
            aria-pressed={mode === 'edit'}
            onClick={() => {
              setMode('edit');
            }}
          >
            Edit
          </button>
          <button
            type="button"
            className="panel-mode-button"
            aria-pressed={mode === 'preview'}
            onClick={() => {
              setMode('preview');
            }}
          >
            Preview
          </button>
        </div>
        <div className="panel-editor-actions">
          <label className="panel-attach">
            <span>Attach image</span>
            <input
              className="visually-hidden"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label="Attach image"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file !== undefined) onPickImage(file);
              }}
            />
          </label>
          <button
            type="button"
            className="panel-action-button panel-save-button"
            disabled={trimmedTitle.length === 0}
            onClick={saveDraft}
          >
            Save note
          </button>
          <button type="button" className="panel-cancel-button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>

      {error !== null ? (
        <p className="panel-editor-error" role="alert">
          {error.message}
        </p>
      ) : null}

      {mode === 'edit' ? (
        <label className="panel-editor-field panel-editor-body-field">
          <span>Body</span>
          <textarea
            className="panel-editor-textarea"
            aria-label="Note body"
            rows={12}
            value={draft.bodyMarkdown}
            onChange={(event) => {
              const value = event.target.value;
              setDraft((current) => ({ ...current, bodyMarkdown: value }));
            }}
          />
        </label>
      ) : (
        <div className="panel-editor-preview" aria-label="Note preview">
          <PanelBody panel={previewBody} resolveImageSrc={resolveImageSrc} />
        </div>
      )}
    </section>
  );
}
