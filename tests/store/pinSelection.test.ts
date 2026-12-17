/**
 * Pin selection (pp-00048).
 *
 * Selecting a Pin is UI/session state: it changes `ui.selection` and nothing
 * else. It is not a Campaign mutation — the document, dirty state, undo and the
 * deletion session stay exactly as they were, and no save or autosave runs.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { generateF0, serializeF0 } from '../fixtures/generateF0.js';
import { useAppStore } from '../../src/store/index.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';
import { must } from '../fixtures/shared.js';

const DIR = '/campaigns/barovia';
const NO_LOCK = { state: 'none' } as const;
const F0 = generateF0();
const F0_JSON = serializeF0(F0);
const FIRST_PIN = must(F0.markers[0], 'Pin');
const SECOND_PIN = must(F0.markers[1], 'Pin');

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

async function openCampaign() {
  const storage = createInMemoryStorageClient();
  storage.queueLoad({ kind: 'loaded', json: F0_JSON, warnings: [], lock: NO_LOCK });
  const kind = await useAppStore.getState().openCampaign(DIR, storage);
  expect(kind).toBe('hydrated');
  return storage;
}

describe('Pin selection', () => {
  it('PS1 selects one Pin and changes nothing but the selection', async () => {
    await openCampaign();
    const before = useAppStore.getState();

    useAppStore.getState().selectPin(FIRST_PIN.id);

    const after = useAppStore.getState();
    expect(after.ui.selection).toEqual([FIRST_PIN.id]);
    expect(after.ui.activeMapId).toBe(before.ui.activeMapId);
    expect(after.ui.lookup).toBe(before.ui.lookup);
    expect(after.campaign).toBe(before.campaign);
    expect(after.status).toBe(before.status);
    expect(after.status.dirty).toBe(false);
    expect(after.undo).toBe(before.undo);
    expect(after.deletionSession).toBe(before.deletionSession);
  });

  it('PS2 selecting another Pin replaces the selection', async () => {
    await openCampaign();

    useAppStore.getState().selectPin(FIRST_PIN.id);
    useAppStore.getState().selectPin(SECOND_PIN.id);

    expect(useAppStore.getState().ui.selection).toEqual([SECOND_PIN.id]);
  });

  it('PS3 clears the selection when given no Pin', async () => {
    await openCampaign();
    useAppStore.getState().selectPin(FIRST_PIN.id);

    useAppStore.getState().selectPin(null);

    expect(useAppStore.getState().ui.selection).toEqual([]);
  });

  it('PS4 ignores a Pin that is not in the Campaign', async () => {
    await openCampaign();
    const before = useAppStore.getState().ui;

    useAppStore.getState().selectPin('99999999-9999-4999-8999-999999999999');

    expect(useAppStore.getState().ui).toBe(before);
  });

  it('PS5 does nothing while no Campaign is hydrated', () => {
    useAppStore.getState().selectPin(FIRST_PIN.id);

    expect(useAppStore.getState().ui.selection).toEqual([]);
  });

  it('PS6 never triggers a save or autosave', async () => {
    const storage = await openCampaign();

    useAppStore.getState().selectPin(FIRST_PIN.id);
    useAppStore.getState().selectPin(null);

    expect(storage.calls).toEqual([]);
  });
});
