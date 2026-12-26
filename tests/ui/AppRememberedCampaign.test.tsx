// @vitest-environment jsdom
/**
 * App-level last-opened Campaign memory (docs/design/persistence-testing.md RM6).
 *
 * A Campaign opened from the chooser is remembered; the next launch opens that
 * Campaign directly without resolving or browsing the home folder.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as mapSurface from '../../src/viewport/leafletMapSurface.js';
import type { RasterSource } from '../../src/viewport/RasterSource.js';
import { useAppStore } from '../../src/store/index.js';
import { App } from '../../src/ui/App.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';
import { fakeMapSurface } from '../support/fakeMapSurface.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';
import { resetStore } from '../support/resetStore.js';

const F0 = generateF0();
const FIRST_MAP = must(F0.maps[0], 'first Map');
const HOME = '/home/gm';
const CAMPAIGN_DIR = `${HOME}/barovia`;
const NO_LOCK = { state: 'none' } as const;
const rasterSource: RasterSource = { kind: 'single-image', load: () => new Promise(() => undefined) };

beforeEach(resetStore);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('App remembered Campaign', () => {
  it('RM6 opens a remembered Campaign on launch and remembers a newly chosen one for the next launch', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLastCampaignDir(null);
    storage.queueHomeDir(HOME);
    storage.queueCampaignDir([{ name: 'barovia', isCampaign: true, campaignName: 'Barovia' }]);
    storage.queueLoad({
      kind: 'loaded',
      json: JSON.stringify(F0),
      warnings: [],
      lock: NO_LOCK,
    });
    const fake = fakeMapSurface();
    vi.spyOn(mapSurface, 'createLeafletMapSurface').mockImplementation(fake.createSurface);

    const firstLaunch = render(
      <App storage={storage} rasterSource={rasterSource} onQuit={() => undefined} />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Open Campaign Barovia' }));
    await waitFor(() => {
      expect(useAppStore.getState().campaign?.meta.id).toBe(F0.meta.id);
    });
    expect(storage.loadCalls).toEqual([CAMPAIGN_DIR]);
    expect(storage.rememberedDirs).toEqual([CAMPAIGN_DIR]);
    expect(useAppStore.getState().status.dir).toBe(CAMPAIGN_DIR);

    firstLaunch.unmount();
    resetStore();
    storage.queueLoad({
      kind: 'loaded',
      json: JSON.stringify(F0),
      warnings: [],
      lock: NO_LOCK,
    });

    render(<App storage={storage} rasterSource={rasterSource} onQuit={() => undefined} />);

    await waitFor(() => {
      expect(useAppStore.getState().campaign?.meta.id).toBe(F0.meta.id);
    });
    expect(storage.loadCalls).toEqual([CAMPAIGN_DIR, CAMPAIGN_DIR]);
    expect(storage.listedDirs).toEqual([HOME]);
    expect(useAppStore.getState().ui.activeMapId).toBe(FIRST_MAP.id);
    expect(screen.queryByRole('heading', { name: 'Open a Campaign' })).toBeNull();
  });
});
