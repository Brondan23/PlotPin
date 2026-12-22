/**
 * Panel body renderer (pp-00021, Tech Spec v1.1 §4.4).
 *
 * Pure presentation: the caller hands it a panel-shaped body and, optionally, a
 * resolver for declared `assets/` images. It never reads the GM store, so the
 * same component can render a panel passed from the PlayerProjection boundary
 * in Player Mode.
 */
import { useMemo, type ReactElement } from 'react';
import type { Panel } from '../../store/index.js';
import { renderPanelMarkdown } from './panelMarkdown.js';

export interface PanelBodyProps {
  readonly panel: Pick<Panel, 'bodyMarkdown' | 'assetPaths'>;
  /** Maps a declared `assets/` path to a displayable URL; null omits the image. */
  readonly resolveImageSrc?: (assetPath: string) => string | null;
}

export function PanelBody({ panel, resolveImageSrc }: PanelBodyProps): ReactElement {
  const html = useMemo(
    () =>
      renderPanelMarkdown(panel.bodyMarkdown, {
        assetPaths: panel.assetPaths,
        ...(resolveImageSrc === undefined ? {} : { resolveImageSrc }),
      }),
    [panel.bodyMarkdown, panel.assetPaths, resolveImageSrc],
  );

  return <div className="panel-markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}
