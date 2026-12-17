/**
 * Active-Map switching (pp-00046).
 *
 * Switching Maps is UI/session state: it changes `ui.activeMapId` and nothing
 * else. It is not a Campaign mutation — selection, dirty state, undo, the
 * deletion session, lookup and the campaign document stay exactly as they were,
 * and no save or autosave is triggered.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { generateF0 } from '../fixtures/generateF0.js';
import { useAppStore } from '../../src/store/index.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';

const DIR = '/campaigns/barovia';
const F0 = generateF0();
const NO_LOCK = { state: 'none' } as const;

const SECOND_MAP = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'F0 Second Map',
  imagePath: 'maps/f0-second/image.png',
  imageWidth: 4000,
  imageHeight: 3000,
  initialView: { x: 2000, y: 1500, zoom: 1 },
};

const TWO_MAP_CAMPAIGN = { ...F0, maps: [...F0.maps, SECOND_MAP] };
const TWO_MAP_JSON = JSON.stringify(TWO_MAP_CAMPAIGN);

function resetStore(): void {
  useAppStore.setState({
    campaign: null,
    ui: { activeMapId: null, selection: [], lookup: { open: false, query: '' } },
    status: {
      dirty: false,
      saving: 'idle',
      lastSavedAt: null,
      dir: null,
      lock: { state: 'none' },
      recovery: { kind: 'none' },
    },
    undo: { past: [], future: [] },
    deletionSession: null,
  });
}

beforeEach(resetStore);

async function openTwoMapCampaign() {
  const storage = createInMemoryStorageClient();
  storage.queueLoad({ kind: 'loaded', json: TWO_MAP_JSON, warnings: [], lock: NO_LOCK });
  const kind = await useAppStore.getState().openCampaign(DIR, storage);
  expect(kind).toBe('hydrated');
  return storage;
}

describe('active Map switching', () => {
  it('AM1 switches the active Map and switches back without touching Campaign state', async () => {
    await openTwoMapCampaign();
    const before = useAppStore.getState();
    const firstMapId = before.ui.activeMapId;
    expect(firstMapId).toBe(F0.maps[0]?.id);

    // Arrange some session state the switch must preserve.
    useAppStore.setState({
      ui: { ...before.ui, selection: [F0.markers[0]?.id ?? 'sel'], lookup: { open: true, query: 'bandit' } },
      status: { ...before.status, dirty: true, saving: 'idle', lastSavedAt: '2026-03-04T05:06:07Z' },
    });
    const sessionBefore = useAppStore.getState();

    useAppStore.getState().setActiveMap(SECOND_MAP.id);
    const afterSecond = useAppStore.getState();
    expect(afterSecond.ui.activeMapId).toBe(SECOND_MAP.id);
    expect(afterSecond.campaign).toBe(sessionBefore.campaign);
    expect(afterSecond.ui.selection).toEqual(sessionBefore.ui.selection);
    expect(afterSecond.ui.lookup).toEqual(sessionBefore.ui.lookup);
    expect(afterSecond.status).toEqual(sessionBefore.status);
    expect(afterSecond.undo).toBe(sessionBefore.undo);
    expect(afterSecond.deletionSession).toBe(sessionBefore.deletionSession);

    useAppStore.getState().setActiveMap(firstMapId ?? '');
    const afterBack = useAppStore.getState();
    expect(afterBack.ui.activeMapId).toBe(firstMapId);
    expect(afterBack.campaign).toBe(sessionBefore.campaign);
    expect(afterBack.ui.selection).toEqual(sessionBefore.ui.selection);
    expect(afterBack.ui.lookup).toEqual(sessionBefore.ui.lookup);
    expect(afterBack.status).toEqual(sessionBefore.status);
    expect(afterBack.undo).toBe(sessionBefore.undo);
    expect(afterBack.deletionSession).toBe(sessionBefore.deletionSession);
  });

  it('AM2 ignores a Map id that is not in the Campaign', async () => {
    await openTwoMapCampaign();
    const before = useAppStore.getState();

    useAppStore.getState().setActiveMap('99999999-9999-4999-8999-999999999999');

    expect(useAppStore.getState().ui.activeMapId).toBe(before.ui.activeMapId);
  });

  it('AM3 is a no-op when the Map is already active', async () => {
    await openTwoMapCampaign();
    const before = useAppStore.getState();

    useAppStore.getState().setActiveMap(before.ui.activeMapId ?? '');

    expect(useAppStore.getState().ui).toBe(before.ui);
  });

  it('AM4 does nothing while no Campaign is hydrated', () => {
    useAppStore.getState().setActiveMap(SECOND_MAP.id);

    expect(useAppStore.getState().ui.activeMapId).toBeNull();
  });

  it('AM5 never triggers a save or autosave', async () => {
    const storage = await openTwoMapCampaign();

    useAppStore.getState().setActiveMap(SECOND_MAP.id);
    useAppStore.getState().setActiveMap(F0.maps[0]?.id ?? '');

    expect(storage.calls).toEqual([]);
    expect(storage.loadCalls).toHaveLength(1); // only the initial openCampaign
    expect(useAppStore.getState().status.dirty).toBe(false);
  });
});
