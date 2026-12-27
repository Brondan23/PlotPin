/**
 * Note editor (pp-00021, Architecture Doc §5.8; panels in the document model).
 *
 * The title, markdown body and attached images are a local draft: typing and
 * picking images never dispatch a command or write to the Campaign folder. Save
 * note copies any staged images through the PanelAssetPort and submits one
 * `addPanel` (new) or `updatePanel` (existing) command, so only then does the
 * note enter the dirty state, undo stack and autosave pipeline — the same
 * mechanism as the inline Pin title editor. Cancel or closing discards the
 * draft. Preview renders through the sanitized CommonMark renderer.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import {
  useAppStore,
  type Panel,
  type PanelAssetPort,
  type PanelPatch,
  type Uuid,
} from '../../store/index.js';
import { PanelBody } from './PanelBody.js';
import { usePanelImages } from './usePanelImages.js';

const NEW_NOTE_TITLE = 'Untitled Note';

interface DraftFields {
  readonly title: string;
  readonly bodyMarkdown: string;
  readonly assetPaths: readonly string[];
}

interface StagedImage {
  /** Draft-local `assets/` reference; replaced by the core path when saved. */
  readonly token: string;
  readonly reference: string;
  readonly fileName: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly previewSrc: string;
}

interface Draft extends DraftFields {
  readonly stagedImages: readonly StagedImage[];
}

interface EditorError {
  readonly message: string;
}

function draftOf(panel: Panel): Draft {
  return {
    title: panel.title,
    bodyMarkdown: panel.bodyMarkdown,
    assetPaths: panel.assetPaths,
    stagedImages: [],
  };
}

function newNoteDraft(): Draft {
  return { title: NEW_NOTE_TITLE, bodyMarkdown: '', assetPaths: [], stagedImages: [] };
}

function sameAssetPaths(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((path, index) => path === right[index]);
}

/** The fields that differ from the last committed revision, or null when equal. */
function patchFor(candidate: DraftFields, baseline: DraftFields): PanelPatch | null {
  const patch: { title?: string; bodyMarkdown?: string; assetPaths?: string[] } = {};
  const title = candidate.title.trim();
  if (title.length > 0 && title !== baseline.title.trim()) patch.title = title;
  if (candidate.bodyMarkdown !== baseline.bodyMarkdown) patch.bodyMarkdown = candidate.bodyMarkdown;
  if (!sameAssetPaths(candidate.assetPaths, baseline.assetPaths)) {
    patch.assetPaths = [...candidate.assetPaths];
  }
  return Object.keys(patch).length === 0 ? null : patch;
}

function createNote(fields: DraftFields, title: string, pinId: Uuid): Uuid | null {
  return useAppStore.getState().addPanel(
    {
      title,
      bodyMarkdown: fields.bodyMarkdown,
      assetPaths: [...fields.assetPaths],
    },
    pinId,
  );
}

function updateNote(panel: Panel, fields: DraftFields): void {
  const patch = patchFor(fields, draftOf(panel));
  if (patch !== null) {
    useAppStore.getState().dispatch({ type: 'updatePanel', panelId: panel.id, patch });
  }
}

function imageAltText(fileName: string): string {
  const withoutExtension = fileName.replace(/\.[^.]+$/, '');
  return withoutExtension.replace(/\s+/g, ' ').replace(/[[\]\\]/g, '\\$&').trim() || 'image';
}

function appendImageReference(body: string, reference: string): string {
  const separator = body.length === 0 ? '' : body.endsWith('\n') ? '\n' : '\n\n';
  return `${body}${separator}${reference}`;
}

function removeImageReference(body: string, reference: string): string {
  const index = body.indexOf(reference);
  if (index === -1) return body;
  const before = body.slice(0, index).replace(/\n+$/, '');
  const after = body.slice(index + reference.length).replace(/^\n+/, '');
  if (before.length === 0) return after;
  if (after.length === 0) return before;
  return `${before}\n\n${after}`;
}

function imageDataUrl(mediaType: string, bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${mediaType};base64,${btoa(binary)}`;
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
  const [saving, setSaving] = useState(false);
  const [pendingReads, setPendingReads] = useState(0);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const stagedCounterRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Undo/redo or an external command can replace the saved panel revision.
  // The draft follows the committed note, like the inline Pin title editor.
  useEffect(() => {
    if (panel === undefined) return;
    setDraft(draftOf(panel));
  }, [panel]);

  const persistDraft = (fields: DraftFields, title: string): void => {
    if (panel === undefined) {
      const panelId = createNote(fields, title, pinId);
      if (panelId === null) {
        setError({ message: 'Could not save the note.' });
        return;
      }
      onSaved(panelId);
      return;
    }
    updateNote(panel, fields);
    onSaved(panel.id);
  };

  const saveDraft = (): void => {
    const title = draft.title.trim();
    if (title.length === 0 || savingRef.current || pendingReads > 0) return;
    setError(null);
    const snapshot = draft;

    if (snapshot.stagedImages.length === 0) {
      try {
        persistDraft(snapshot, title);
      } catch (saveError) {
        setError({
          message: saveError instanceof Error ? saveError.message : 'Could not save the note.',
        });
      }
      return;
    }

    savingRef.current = true;
    setSaving(true);
    const save = async (): Promise<void> => {
      const staged = snapshot.stagedImages;
      let bodyMarkdown = snapshot.bodyMarkdown;
      const assetPaths = [...snapshot.assetPaths];
      let processed = 0;
      try {
        for (const image of staged) {
          if (!mountedRef.current) return;
          const path = await assetPort.attachPanelAsset({
            fileName: image.fileName,
            bytes: image.bytes,
          });
          bodyMarkdown = bodyMarkdown.split(image.token).join(path);
          assetPaths.push(path);
          processed += 1;
        }
        if (!mountedRef.current) return;
        const fields: DraftFields = { title: snapshot.title, bodyMarkdown, assetPaths };
        // Keep the draft aligned with copied assets if the commit itself fails,
        // so a retry does not copy the same bytes again.
        setDraft({ ...fields, stagedImages: [] });
        persistDraft(fields, title);
      } catch (saveError) {
        if (!mountedRef.current) return;
        const failed = staged[processed];
        const remainingStaged = staged.slice(processed + 1);
        setDraft({
          ...snapshot,
          bodyMarkdown:
            failed === undefined
              ? bodyMarkdown
              : removeImageReference(bodyMarkdown, failed.reference),
          assetPaths,
          stagedImages: remainingStaged,
        });
        setError({
          message: saveError instanceof Error ? saveError.message : 'Could not save the note.',
        });
      } finally {
        savingRef.current = false;
        if (mountedRef.current) setSaving(false);
      }
    };
    void save();
  };

  const persistedImages = usePanelImages(assetPort, draft.assetPaths);
  const stagedSources = useMemo(
    () => new Map(draft.stagedImages.map((image) => [image.token, image.previewSrc])),
    [draft.stagedImages],
  );
  const resolveImageSrc = useCallback(
    (assetPath: string): string | null =>
      stagedSources.get(assetPath) ?? persistedImages.get(assetPath) ?? null,
    [stagedSources, persistedImages],
  );
  const previewBody = useMemo(
    () => ({
      bodyMarkdown: draft.bodyMarkdown,
      assetPaths: [
        ...draft.assetPaths,
        ...draft.stagedImages.map((image) => image.token),
      ],
    }),
    [draft.bodyMarkdown, draft.assetPaths, draft.stagedImages],
  );

  const onPickImage = (file: File): void => {
    setError(null);
    setPendingReads((count) => count + 1);
    const stage = async (): Promise<void> => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!mountedRef.current) return;
        const tokenBase = stagedCounterRef.current + 1;
        stagedCounterRef.current = tokenBase;
        const previewSrc = imageDataUrl(
          file.type.startsWith('image/') ? file.type : 'image/png',
          bytes,
        );
        setDraft((current) => {
          let suffix = tokenBase;
          let token = `assets/staged-${String(suffix)}.png`;
          while (
            current.assetPaths.includes(token) ||
            current.stagedImages.some((image) => image.token === token)
          ) {
            suffix += 1;
            token = `assets/staged-${String(suffix)}.png`;
          }
          const reference = `![${imageAltText(file.name)}](${token})`;
          return {
            ...current,
            bodyMarkdown: appendImageReference(current.bodyMarkdown, reference),
            stagedImages: [
              ...current.stagedImages,
              { token, reference, fileName: file.name, bytes, previewSrc },
            ],
          };
        });
      } catch (stageError) {
        if (mountedRef.current) {
          setError({
            message:
              stageError instanceof Error ? stageError.message : 'Could not attach that image.',
          });
        }
      } finally {
        if (mountedRef.current) {
          setPendingReads((count) => Math.max(0, count - 1));
        }
      }
    };
    void stage();
  };

  const trimmedTitle = draft.title.trim();
  const busy = saving || pendingReads > 0;

  return (
    <section
      className="panel-editor"
      aria-label={panel === undefined ? 'New note' : `Edit ${panel.title}`}
      aria-busy={saving}
    >
      <label className="panel-editor-field">
        <span>Title</span>
        <input
          className="panel-editor-input"
          aria-label="Note title"
          value={draft.title}
          disabled={saving}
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
              disabled={saving}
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
            disabled={trimmedTitle.length === 0 || busy}
            onClick={saveDraft}
          >
            Save note
          </button>
          <button
            type="button"
            className="panel-cancel-button"
            disabled={saving}
            onClick={() => {
              if (!savingRef.current) onCancel();
            }}
          >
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
            disabled={saving}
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
