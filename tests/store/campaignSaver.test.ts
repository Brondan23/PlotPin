/**
 * Campaign saver cases SV1–SV17 (docs/design/persistence-testing.md).
 *
 * The saver is where INV-2 is enforced on the TypeScript side: a document that
 * fails the writer guard must never reach the storage seam.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignDoc } from '../../src/domain/campaign.js';
import { serializeCampaignDoc } from '../../src/domain/serialize.js';
import { AUTOSAVE_DEBOUNCE_MS } from '../../src/store/autosaveScheduler.js';
import { createCampaignSaver, type SaveOutcome } from '../../src/store/campaignSaver.js';
import { StorageError } from '../../src/storage/errors.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { generateF1 } from '../fixtures/generateF1.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';

const DIR = '/campaigns/barovia';

function harness(campaign: CampaignDoc | null = generateF0()) {
  const storage = createInMemoryStorageClient();
  let current = campaign;
  const saver = createCampaignSaver({
    dir: DIR,
    getCampaign: () => current,
    storage,
  });
  return {
    storage,
    saver,
    setCampaign: (next: CampaignDoc | null) => {
      current = next;
    },
  };
}

function serialized(doc: CampaignDoc): string {
  const result = serializeCampaignDoc(doc);
  if (result.kind !== 'serialized') throw new Error('expected the fixture to serialize');
  return result.json;
}

/**
 * Drain the microtask queue. The save path is several `await`s deep (scheduler →
 * saver → guard → storage), so a fixed handful of ticks is not enough to reach
 * quiescence; a loop is both simpler and stable when a frame is added.
 */
async function settle(): Promise<void> {
  for (let tick = 0; tick < 25; tick += 1) {
    await Promise.resolve();
  }
}

describe('campaignSaver', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('SV1 passes the serialized campaign to storage with the campaign folder', async () => {
    const doc = generateF0();
    const { storage, saver } = harness(doc);
    const outcome = await saver.saveNow();

    expect(outcome.kind).toBe('saved');
    expect(storage.calls).toEqual([{ dir: DIR, json: serialized(doc) }]);
  });

  it('SV2 refuses a schema-invalid campaign without calling storage (INV-2)', async () => {
    const doc = generateF0();
    const broken = { ...doc, schemaVersion: 2 } as unknown as CampaignDoc;
    const { storage, saver } = harness(broken);

    const outcome = await saver.saveNow();
    expect(outcome.kind).toBe('invalid');
    expect(storage.calls).toEqual([]);
  });

  it('SV3 refuses an integrity-invalid campaign without calling storage (INV-2)', async () => {
    const { storage, saver } = harness(generateF1());
    const outcome = await saver.saveNow();

    expect(outcome.kind).toBe('invalid');
    if (outcome.kind !== 'invalid') throw new Error('expected invalid');
    expect(outcome.issues.length).toBeGreaterThan(0);
    expect(storage.calls).toEqual([]);
  });

  it('SV4 reports skipped when no campaign is loaded', async () => {
    const { storage, saver } = harness(null);
    const outcome = await saver.saveNow();

    expect(outcome).toEqual({ kind: 'skipped', reason: 'no-campaign' });
    expect(storage.calls).toEqual([]);
  });

  it('SV5 reports a storage failure as failed with the same error', async () => {
    const { storage, saver } = harness();
    storage.failWith({ kind: 'IoFailure', op: 'sync-dir', errno: 'EIO' }, 1);

    const outcome = await saver.saveNow();
    expect(outcome.kind).toBe('failed');
    if (outcome.kind !== 'failed') throw new Error('expected failed');
    expect(outcome.error).toBeInstanceOf(StorageError);
    expect(outcome.error.failure).toEqual({ kind: 'IoFailure', op: 'sync-dir', errno: 'EIO' });
  });

  it('SV6 two autosave requests produce one save', async () => {
    const { storage, saver } = harness();
    saver.requestAutosave();
    saver.requestAutosave();
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
    await settle();

    expect(storage.calls).toHaveLength(1);
  });

  it('SV7 saveNow saves immediately without waiting for the debounce', async () => {
    const { storage, saver } = harness();
    const outcome = await saver.saveNow();

    expect(outcome.kind).toBe('saved');
    expect(storage.calls).toHaveLength(1);
  });

  it('SV8 saveNow during an in-flight save waits and does not double-save', async () => {
    const { storage, saver } = harness();
    const release = storage.hold();

    const first = saver.saveNow();
    await settle();
    const second = saver.saveNow();
    release();

    const [firstOutcome, secondOutcome] = await Promise.all([first, second]);
    expect(storage.calls).toHaveLength(1);
    expect(firstOutcome).toEqual(secondOutcome);
  });

  it('SV9 saveBeforeClose saves an armed autosave immediately and cancels it', async () => {
    const { storage, saver } = harness();
    saver.requestAutosave();

    const outcome = await saver.saveBeforeClose();
    expect(outcome.kind).toBe('saved');
    expect(storage.calls).toHaveLength(1);

    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 2);
    await settle();
    expect(storage.calls).toHaveLength(1);
  });

  it('SV10 saveBeforeClose during an in-flight save awaits it without a second save', async () => {
    const { storage, saver } = harness();
    const release = storage.hold();

    const inFlight = saver.saveNow();
    await settle();
    const closing = saver.saveBeforeClose();
    release();

    const [, closingOutcome] = await Promise.all([inFlight, closing]);
    expect(closingOutcome.kind).toBe('saved');
    expect(storage.calls).toHaveLength(1);
  });

  it('SV11 all three triggers write the same bytes', async () => {
    const doc = generateF0();
    const { storage, saver } = harness(doc);
    const expected = serialized(doc);

    saver.requestAutosave();
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
    await settle();

    await saver.saveNow();
    await saver.saveBeforeClose();

    expect(storage.calls.map((call) => call.dir)).toEqual([DIR, DIR, DIR]);
    expect(storage.calls.map((call) => call.json)).toEqual([expected, expected, expected]);
  });

  it('SV17 an explicit save during an in-flight autosave writes once', async () => {
    const { storage, saver } = harness();
    const release = storage.hold();

    saver.requestAutosave();
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);
    await settle();
    expect(storage.calls).toHaveLength(1);

    // The autosave is still writing when the user hits save: the explicit trigger
    // must await it instead of starting a second full write.
    const explicit = saver.saveNow();
    release();
    const outcome = await explicit;

    expect(outcome.kind).toBe('saved');
    expect(storage.calls).toHaveLength(1);
  });

  it('SV12 each save re-reads the campaign', async () => {
    const first = generateF0();
    const { storage, saver, setCampaign } = harness(first);
    await saver.saveNow();

    const second = generateF0(99);
    setCampaign(second);
    await saver.saveNow();

    expect(storage.calls).toHaveLength(2);
    expect(storage.calls[0]?.json).toBe(serialized(first));
    expect(storage.calls[1]?.json).toBe(serialized(second));
  });

  it('SV13 dispose prevents later autosaves', async () => {
    const { storage, saver } = harness();
    saver.requestAutosave();
    saver.dispose();

    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 3);
    await settle();
    expect(storage.calls).toEqual([]);
  });

  it('SV14 expected failures resolve as outcomes and never throw', async () => {
    const { storage, saver } = harness();
    storage.failWith({ kind: 'Transport', detail: 'ipc closed' }, 1);

    const outcomes: SaveOutcome[] = [];
    outcomes.push(await saver.saveNow());
    outcomes.push(await saver.saveBeforeClose());
    outcomes.push(await harness(null).saver.saveNow());

    expect(outcomes.map((outcome) => outcome.kind)).toEqual(['failed', 'saved', 'skipped']);
  });

  it('SV16 an unexpected throw is reported as error and does not poison later saves', async () => {
    const doc = generateF0();
    const storage = createInMemoryStorageClient();
    let reads = 0;
    const saver = createCampaignSaver({
      dir: DIR,
      getCampaign: () => {
        reads += 1;
        if (reads === 1) throw new Error('guard exploded');
        return doc;
      },
      storage,
    });

    const first = await saver.saveNow();
    expect(first.kind).toBe('error');
    if (first.kind !== 'error') throw new Error('expected error');
    expect(first.error.message).toBe('guard exploded');

    // The failed attempt must not leave a rejected promise behind: the next save
    // has to reach storage.
    const second = await saver.saveNow();
    expect(second.kind).toBe('saved');
    expect(storage.calls).toHaveLength(1);
  });

  it('SV15 propagates the receipt values and the written bytes in the saved outcome', async () => {
    const { saver, storage } = harness();
    const outcome = await saver.saveNow();

    expect(outcome.kind).toBe('saved');
    if (outcome.kind !== 'saved') throw new Error('expected saved');
    expect(outcome.savedAt).toBe('2026-03-04T05:06:07Z');
    expect(outcome.bytes).toBeGreaterThan(0);
    expect(outcome.json).toBe(storage.calls[0]?.json);
  });
});
