// @vitest-environment jsdom
/**
 * Player-boundary pre-wiring for panel bodies (pp-00021, Tech Spec §4.4, §5.6).
 *
 * `PanelBody` is a pure renderer: Player Mode can hand it only panels taken from
 * `projectPlayerView`, with no GM store reads. GM-only and force-hidden panels
 * never reach the render tree because they are absent from the projection.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { projectPlayerView } from '../../../src/domain/playerProjection.js';
import { useAppStore } from '../../../src/store/index.js';
import { PanelBody } from '../../../src/ui/panels/PanelBody.js';
import { generateF0 } from '../../fixtures/generateF0.js';
import { must } from '../../fixtures/shared.js';

afterEach(() => {
  cleanup();
});

describe('PanelBody projection boundary', () => {
  it('PV1 renders only panels present in the PlayerProjection', () => {
    const doc = generateF0();
    const visiblePin = must(doc.markers.find((marker) => marker.playerVisible === true), 'visible Pin');
    const hiddenPin = must(doc.markers.find((marker) => marker.playerVisible !== true), 'hidden Pin');
    const visiblePanel = must(
      doc.panels.find((panel) => visiblePin.panelIds.includes(panel.id)),
      'visible panel',
    );
    const hiddenPanel = must(
      doc.panels.find((panel) => hiddenPin.panelIds.includes(panel.id)),
      'hidden panel',
    );
    // Force-hide another visible Pin's panel through the S9 override.
    const forceHiddenPin = must(
      doc.markers.find(
        (marker) =>
          marker.playerVisible === true &&
          marker.id !== visiblePin.id &&
          marker.panelIds.length > 0,
      ),
      'second visible Pin',
    );
    const forceHiddenPanelId = must(forceHiddenPin.panelIds[0], 'force-hidden panel id');
    const forceHiddenPanel = must(
      doc.panels.find((panel) => panel.id === forceHiddenPanelId),
      'force-hidden panel',
    );
    forceHiddenPanel.playerVisible = false;
    visiblePanel.bodyMarkdown = '## Visible\n\nKept for players.\n\n<script>alert(1)</script>';
    hiddenPanel.bodyMarkdown = 'GM-only body must not render.';
    forceHiddenPanel.bodyMarkdown = 'Force-hidden body must not render.';

    const projection = projectPlayerView(doc);
    expect(projection.panels.map((panel) => panel.id)).toEqual([visiblePanel.id]);

    // The renderer needs no GM store: campaign is deliberately not hydrated.
    expect(useAppStore.getState().campaign).toBeNull();
    render(
      <div>
        {projection.panels.map((panel) => (
          <PanelBody key={panel.id} panel={panel} />
        ))}
      </div>,
    );

    expect(screen.getByRole('heading', { name: 'Visible' })).toBeTruthy();
    expect(screen.getByText('Kept for players.')).toBeTruthy();
    expect(screen.queryByText(/alert\(1\)/)).toBeNull();
    expect(screen.queryByText('GM-only body must not render.')).toBeNull();
    expect(screen.queryByText('Force-hidden body must not render.')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
  });
});
