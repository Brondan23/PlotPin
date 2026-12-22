/**
 * Process-level panel editor E2E (pp-00021): cases AE3–AE4.
 *
 * Path under test: production store (panel commands, dirty state, saver) →
 * production `TauriStorageClient` → real `plotpin-core` probe (`attach_asset`,
 * `save_campaign`, `load_campaign`, `read_asset`) → real disk → production
 * loader. The panel image is picked through the production `PanelAssetPort` and
 * stored relatively, so moving the Campaign folder keeps the attachment working.
 */
import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseCampaignJson } from '../../../src/domain/load.js';
import { serializeCampaignDoc } from '../../../src/domain/serialize.js';
import {
  createPanelAssetPort,
  useAppStore,
  type Uuid,
} from '../../../src/store/index.js';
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
const PIN = must(F0.markers[0], 'Pin');
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const PNG_BASE64 = 'iVBORw0KGgoAAAAN';
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const JPEG_BASE64 = '/9j/4AAQSkY=';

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

function dataUrl(mediaType: string, base64: string): string {
  return `data:${mediaType};base64,${base64}`;
}

beforeEach(resetStore);

describe('panel editor process E2E', () => {
  it('AE3 creates a Pin-bound panel, edits markdown, attaches an image, autosaves and reloads', async () => {
    const dir = seedCampaign();
    const storage = createProbeStorageClient();
    expect(await useAppStore.getState().openCampaign(dir, storage)).toBe('hydrated');

    const panelId = must(
      useAppStore
        .getState()
        .addPanel({ title: 'Bandit Ambush', bodyMarkdown: '', assetPaths: [] }, PIN.id) ?? undefined,
      'new panel id',
    );
    expect(useAppStore.getState().status.dirty).toBe(true);
    expect(
      must(
        useAppStore.getState().campaign?.markers.find((pin) => pin.id === PIN.id),
        'Pin',
      ).panelIds,
    ).toContain(panelId);

    const assetPort = createPanelAssetPort({
      storage,
      getDir: () => useAppStore.getState().status.dir,
    });
    const assetPath = await assetPort.attachPanelAsset({
      fileName: 'ambush map.png',
      bytes: PNG_BYTES,
    });
    expect(assetPath).toMatch(/^assets\/ambush-map-[0-9a-f]{12}\.png$/);
    expect(existsSync(join(dir, assetPath))).toBe(true);

    const shotPath = await assetPort.attachPanelAsset({
      fileName: 'lookout.jpeg',
      bytes: JPEG_BYTES,
    });
    expect(existsSync(join(dir, shotPath))).toBe(true);

    useAppStore.getState().dispatch({
      type: 'updatePanel',
      panelId,
      patch: {
        bodyMarkdown: `## Ambush\n\nSix bandits hide near the bridge.\n\n![ambush map](${assetPath})`,
        assetPaths: [assetPath, shotPath],
      },
    });
    expect(useAppStore.getState().status.dirty).toBe(true);

    expect(await useAppStore.getState().saveNow(dir, storage)).toBe('saved');
    expect(useAppStore.getState().status.dirty).toBe(false);

    const onDisk = parseDisk(readCampaignFile(dir));
    const savedPanel = must(onDisk.panels.find((panel) => panel.id === panelId), 'panel');
    expect(savedPanel.title).toBe('Bandit Ambush');
    expect(savedPanel.bodyMarkdown).toContain(`![ambush map](${assetPath})`);
    expect(savedPanel.assetPaths).toEqual([assetPath, shotPath]);
    expect(savedPanel.playerVisible).toBeUndefined();
    expect(must(onDisk.markers.find((pin) => pin.id === PIN.id), 'Pin').panelIds).toContain(
      panelId,
    );

    // Reload from disk in a fresh session and resolve both images through the
    // production asset port.
    resetStore();
    const reloadedStorage = createProbeStorageClient();
    expect(await useAppStore.getState().openCampaign(dir, reloadedStorage)).toBe('hydrated');
    const reloadedPanel = must(
      useAppStore.getState().campaign?.panels.find((panel) => panel.id === panelId),
      'reloaded panel',
    );
    expect(reloadedPanel).toEqual(savedPanel);

    const reloadedPort = createPanelAssetPort({
      storage: reloadedStorage,
      getDir: () => useAppStore.getState().status.dir,
    });
    expect(await reloadedPort.readPanelAsset(assetPath)).toBe(dataUrl('image/png', PNG_BASE64));
    expect(await reloadedPort.readPanelAsset(shotPath)).toBe(dataUrl('image/jpeg', JPEG_BASE64));
  });

  it('AE4 moving the Campaign folder keeps relative panel asset references working', async () => {
    const dir = seedCampaign();
    const storage = createProbeStorageClient();
    expect(await useAppStore.getState().openCampaign(dir, storage)).toBe('hydrated');
    const panelId = must(
      useAppStore
        .getState()
        .addPanel({ title: 'Map Detail', bodyMarkdown: '', assetPaths: [] }, PIN.id) ?? undefined,
      'new panel id',
    );
    const assetPort = createPanelAssetPort({
      storage,
      getDir: () => useAppStore.getState().status.dir,
    });
    const assetPath = await assetPort.attachPanelAsset({ fileName: 'detail.png', bytes: PNG_BYTES });
    useAppStore.getState().dispatch({
      type: 'updatePanel',
      panelId,
      patch: {
        bodyMarkdown: `![detail](${assetPath})`,
        assetPaths: [assetPath],
      },
    });
    expect(await useAppStore.getState().saveNow(dir, storage)).toBe('saved');

    const movedDir = `${dir}-moved`;
    renameSync(dir, movedDir);
    expect(existsSync(join(dir, assetPath))).toBe(false);
    expect(existsSync(join(movedDir, assetPath))).toBe(true);

    resetStore();
    const movedStorage = createProbeStorageClient();
    expect(await useAppStore.getState().openCampaign(movedDir, movedStorage)).toBe('hydrated');
    const movedPanel = must(
      useAppStore.getState().campaign?.panels.find((panel: { id: Uuid }) => panel.id === panelId),
      'moved panel',
    );
    expect(movedPanel.assetPaths).toEqual([assetPath]);
    expect(movedPanel.bodyMarkdown).toBe(`![detail](${assetPath})`);

    const movedPort = createPanelAssetPort({
      storage: movedStorage,
      getDir: () => useAppStore.getState().status.dir,
    });
    expect(await movedPort.readPanelAsset(assetPath)).toBe(dataUrl('image/png', PNG_BASE64));
  });
});
