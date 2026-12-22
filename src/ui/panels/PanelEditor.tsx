/**
 * Panel editor (pp-00021, Architecture Doc §5.8).
 *
 * The textarea and title coalesce into one `updatePanel` command after 500 ms of
 * idle typing, flushed when the editor closes or unmounts. Every change therefore
 * enters the unified dirty state, undo stack and autosave pipeline. Preview
 * renders through the sanitized CommonMark renderer; attached images are read
 * through the PanelAssetPort, never from the WebView directly.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  useAppStore,
  type Panel,
  type PanelAssetPort,
  type PanelPatch,
} from '../../store/index.js';
import { PanelBody } from './PanelBody.js';

export const PANEL_EDIT_DEBOUNCE_MS = 500;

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

function panelStillExists(panelId: string): boolean {
  return useAppStore.getState().campaign?.panels.some((panel) => panel.id === panelId) ?? false;
}

function appendImageReference(body: string, fileName: string, path: string): string {
  const withoutExtension = fileName.replace(/\.[^.]+$/, '');
  const alt =
    withoutExtension.replace(/\s+/g, ' ').replace(/[[\]\\]/g, '\\$&').trim() || 'image';
  const separator = body.length === 0 ? '' : body.endsWith('\n') ? '\n' : '\n\n';
  return `${body}${separator}![${alt}](${path})`;
}

/** Resolve every declared asset path through the storage seam for preview. */
function usePanelImages(
  assetPort: PanelAssetPort,
  assetPaths: readonly string[],
): ReadonlyMap<string, string> {
  const pathsKey = assetPaths.join('\u0000');
  const [images, setImages] = useState<ReadonlyMap<string, string>>(() => new Map());

  useEffect(() => {
    let cancelled = false;
    const paths = pathsKey.length === 0 ? [] : pathsKey.split('\u0000');

    const load = async (): Promise<void> => {
      const entries = await Promise.all(
        paths.map(async (path) => [path, await assetPort.readPanelAsset(path)] as const),
      );
      if (cancelled) return;
      const next = new Map<string, string>();
      for (const [path, source] of entries) {
        if (source !== null) next.set(path, source);
      }
      setImages(next);
    };

    if (paths.length === 0) {
      setImages(new Map());
      return () => {
        cancelled = true;
      };
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [assetPort, pathsKey]);

  return images;
}

export function PanelEditor({
  panel,
  assetPort,
}: {
  readonly panel: Panel;
  readonly assetPort: PanelAssetPort;
}): ReactElement {
  const [draft, setDraft] = useState<Draft>(() => draftOf(panel));
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const [error, setError] = useState<EditorError | null>(null);

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const baselineRef = useRef<Draft>(draftOf(panel));
  const pendingRef = useRef<Draft | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushRef = useRef<() => void>(() => undefined);

  /**
   * Send the pending draft as one `updatePanel` command. Called by the debounce
   * timer and when the editor unmounts so no edit is dropped.
   */
  const flushPending = (): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending === null) return;

    const baseline = baselineRef.current;
    const patch = patchFor(pending, baseline);
    if (patch === null) return;

    baselineRef.current = {
      title: patch.title ?? baseline.title,
      bodyMarkdown: patch.bodyMarkdown ?? baseline.bodyMarkdown,
      assetPaths: patch.assetPaths ?? baseline.assetPaths,
    };
    if (!panelStillExists(panel.id)) return;
    try {
      useAppStore.getState().dispatch({ type: 'updatePanel', panelId: panel.id, patch });
    } catch (dispatchError) {
      setError({
        message:
          dispatchError instanceof Error ? dispatchError.message : 'Could not save the panel.',
      });
    }
  };
  flushRef.current = flushPending;

  const queue = (next: Draft): void => {
    draftRef.current = next;
    setDraft(next);
    pendingRef.current = next;
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      flushRef.current();
    }, PANEL_EDIT_DEBOUNCE_MS);
  };

  const commitNow = (next: Draft): void => {
    draftRef.current = next;
    setDraft(next);
    pendingRef.current = next;
    flushRef.current();
  };

  // Undo/redo or an external command can replace the panel revision. Sync the
  // fields only when no local edit is waiting to be dispatched.
  useEffect(() => {
    if (pendingRef.current !== null) return;
    const next = draftOf(panel);
    baselineRef.current = next;
    draftRef.current = next;
    setDraft(next);
  }, [panel]);

  // Flushing on unmount covers closing the editor, switching panels and closing
  // the Pin's workspace.
  useEffect(
    () => () => {
      flushRef.current();
    },
    [],
  );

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
        const current = draftRef.current;
        commitNow({
          title: current.title,
          bodyMarkdown: appendImageReference(current.bodyMarkdown, file.name, path),
          assetPaths: [...current.assetPaths, path],
        });
      } catch (attachError) {
        setError({
          message:
            attachError instanceof Error ? attachError.message : 'Could not attach that image.',
        });
      }
    };
    void attach();
  };

  return (
    <section className="panel-editor" aria-label={`Edit ${panel.title}`}>
      <label className="panel-editor-field">
        <span>Title</span>
        <input
          className="panel-editor-input"
          aria-label="Panel title"
          value={draft.title}
          onChange={(event) => {
            queue({ ...draftRef.current, title: event.target.value });
          }}
          onBlur={() => {
            // A title cannot be blank (schema minLength 1): restore the last good one.
            if (draftRef.current.title.trim().length === 0) {
              const restored = { ...draftRef.current, title: baselineRef.current.title };
              draftRef.current = restored;
              setDraft(restored);
            }
          }}
        />
      </label>

      <div className="panel-editor-toolbar">
        <div className="panel-editor-mode" role="group" aria-label="Panel view">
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
        <button
          type="button"
          className="panel-save-button"
          onClick={() => {
            flushPending();
            useAppStore.getState().clearPanelDirty();
          }}
          disabled={pendingRef.current === null}
        >
          Save
        </button>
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
            aria-label="Panel body"
            rows={12}
            value={draft.bodyMarkdown}
            onChange={(event) => {
              queue({ ...draftRef.current, bodyMarkdown: event.target.value });
            }}
          />
        </label>
      ) : (
        <div className="panel-editor-preview" aria-label="Panel preview">
          <PanelBody panel={previewBody} resolveImageSrc={resolveImageSrc} />
        </div>
      )}
    </section>
  );
}
