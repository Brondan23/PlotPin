/**
 * Process-level authoring E2E (pp-00019): cases AE1–AE2
 * (docs/design/persistence-testing.md).
 *
 * Path under test: production store (commands, deletion session, saver) →
 * production `TauriStorageClient` → real `plotpin-core` probe → real disk →
 * production loader. Only the Tauri IPC transport is absent. (Playwright stays
 * quarantined in the spikes; this repo's E2E tier is process-level Vitest.)
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { parseCampaignJson } from '../../../src/domain/load.js';
import { serializeCampaignDoc } from '../../../src/domain/serialize.js';
import { useAppStore } from '../../../src/store/index.js';
import { generateF0 } from '../../fixtures/generateF0.js';
import { must } from '../../fixtures/shared.js';
import { resetStore } from '../../support/resetStore.js';
import {
  createProbeStorageClient,
  makeCampaignDir,
  readCampaignFile,
  seedFile,
} from '../persistence/harness.js';

const F0 = generateF0();
const F0_JSON = (() => {
  const serialized = serializeCampaignDoc(F0);
  if (serialized.kind !== 'serialized') throw new Error('F0 must serialize');
  return serialized.json;
})();

function seedCampaign(): string {
  const dir = makeCampaignDir();
  seedFile(dir, 'campaign.json', F0_JSON);
  return dir;
}

function parseDisk(json: string | null) {
  if (json === null) throw new Error('expected campaign.json on disk');
  const parsed = parseCampaignJson(json);
  if (parsed.kind !== 'parsed') {
    throw new Error(`disk campaign rejected: ${JSON.stringify(parsed.issues)}`);
  }
  expect(parsed.integrityIssues).toEqual([]);
  return parsed.doc;
}

beforeEach(resetStore);

describe('authoring process E2E', () => {
  it('AE1 creates, edits, moves, deletes, undoes, saves and reloads a Pin through the real core', async () => {
    const dir = seedCampaign();
    const storage = createProbeStorageClient();
    expect(await useAppStore.getState().openCampaign(dir, storage)).toBe('hydrated');
    const mapId = must(useAppStore.getState().ui.activeMapId ?? undefined, 'active Map');

    const added = useAppStore.getState().addPin({
      mapId,
      name: 'Watchtower',
      category: 'location',
      geometry: { x: 250, y: 250 },
    }) ?? undefined;
    const pinId = must(added, 'Pin');
    useAppStore.getState().dispatch({
      type: 'updatePin',
      pinId,
      patch: { name: 'Old Watchtower', category: 'quest', playerVisible: true },
    });
    useAppStore.getState().dispatch({ type: 'movePin', pinId, to: { x: 300, y: 260 } });

    useAppStore.getState().confirmDelete({ entity: 'pin', id: pinId });
    expect(useAppStore.getState().campaign?.markers.some((m) => m.id === pinId)).toBe(false);
    useAppStore.getState().undoCommand();
    expect(useAppStore.getState().campaign?.markers.some((m) => m.id === pinId)).toBe(true);

    expect(await useAppStore.getState().saveNow(dir, storage)).toBe('saved');
    const saved = must(parseDisk(readCampaignFile(dir)).markers.find((m) => m.id === pinId), 'Pin');
    expect(saved.name).toBe('Old Watchtower');
    expect(saved.category).toBe('quest');
    expect(saved.playerVisible).toBe(true);
    expect(saved.geometry).toEqual({ type: 'point', x: 300, y: 260 });

    // Reload from disk in a fresh session.
    resetStore();
    expect(await useAppStore.getState().openCampaign(dir, createProbeStorageClient())).toBe('hydrated');
    const reloaded = must(useAppStore.getState().campaign?.markers.find((m) => m.id === pinId), 'Pin');
    expect(reloaded.name).toBe('Old Watchtower');
    expect(reloaded.geometry).toEqual({ type: 'point', x: 300, y: 260 });
    expect(reloaded.playerVisible).toBe(true);
  });

  it('AE2 a confirmed deletion is permanent on disk and cascades to its Event Links', async () => {
    const dir = seedCampaign();
    const storage = createProbeStorageClient();
    expect(await useAppStore.getState().openCampaign(dir, storage)).toBe('hydrated');
    const pin = must(
      F0.markers.find((marker) =>
        F0.journalLinks.some((link) => link.fromId === marker.id || link.toId === marker.id)),
      'linked Pin',
    );
    const incidentLinks = F0.journalLinks.filter(
      (link) => link.fromId === pin.id || link.toId === pin.id,
    );
    expect(incidentLinks.length).toBeGreaterThan(0);

    useAppStore.getState().confirmDelete({ entity: 'pin', id: pin.id });
    expect(await useAppStore.getState().saveNow(dir, storage)).toBe('saved');

    const onDisk = parseDisk(readCampaignFile(dir));
    expect(onDisk.markers.some((m) => m.id === pin.id)).toBe(false);
    expect(onDisk.journalLinks.some((link) => link.fromId === pin.id || link.toId === pin.id)).toBe(false);
    expect(useAppStore.getState().undo.past).toEqual([]);

    resetStore();
    expect(await useAppStore.getState().openCampaign(dir, createProbeStorageClient())).toBe('hydrated');
    expect(useAppStore.getState().campaign?.markers.some((m) => m.id === pin.id)).toBe(false);
    expect(useAppStore.getState().undo.past).toEqual([]);
    useAppStore.getState().undoCommand();
    expect(useAppStore.getState().campaign?.markers.some((m) => m.id === pin.id)).toBe(false);
  });
});
