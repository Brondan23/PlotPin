/**
 * Campaign Chooser adapter cases TA27–TA29 (docs/design/persistence-testing.md).
 *
 * `homeDir` and `listCampaignDir` feed the mouse-driven Campaign Chooser; the
 * adapter is the only place a malformed listing payload could reach the UI.
 */
import { describe, expect, it, vi } from 'vitest';
import { createTauriStorageClient } from '../../src/storage/TauriStorageClient.js';
import { StorageError } from '../../src/storage/errors.js';

function clientReturning(value: unknown) {
  const invoke = vi.fn().mockResolvedValue(value);
  return { invoke, client: createTauriStorageClient({ invoke }) };
}

function clientRejecting(error: unknown) {
  const invoke = vi.fn().mockRejectedValue(error);
  return { invoke, client: createTauriStorageClient({ invoke }) };
}

async function failureOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof StorageError) return error.failure;
    throw error;
  }
  throw new Error('expected the call to fail');
}

describe('TauriStorageClient Campaign Chooser', () => {
  it('TA27 invokes home_dir, returns the home path and rejects malformed payloads', async () => {
    const { invoke, client } = clientReturning('/home/gm');

    await expect(client.homeDir()).resolves.toBe('/home/gm');
    expect(invoke).toHaveBeenCalledWith('home_dir');

    for (const payload of ['', null, 42, { path: '/home/gm' }]) {
      const failure = await failureOf(clientReturning(payload).client.homeDir());
      expect(failure.kind).toBe('Transport');
    }
  });

  it('TA28 invokes list_campaign_dir with exactly dir and maps the folder entries', async () => {
    const { invoke, client } = clientReturning([
      { name: 'barovia', isCampaign: true, campaignName: 'Barovia' },
      { name: 'notes', isCampaign: false, campaignName: null },
    ]);

    await expect(client.listCampaignDir('/home/gm/campaigns')).resolves.toEqual([
      { name: 'barovia', isCampaign: true, campaignName: 'Barovia' },
      { name: 'notes', isCampaign: false, campaignName: null },
    ]);
    expect(invoke).toHaveBeenCalledWith('list_campaign_dir', { dir: '/home/gm/campaigns' });
  });

  it('TA29 rejects malformed folder entries as Transport and preserves core errors', async () => {
    const payloads = [
      null,
      { entries: [] },
      [{ name: '', isCampaign: true, campaignName: null }],
      [{ name: 'barovia', campaignName: null }],
      [{ name: 'barovia', isCampaign: 'yes', campaignName: null }],
      [{ name: 'barovia', isCampaign: true, campaignName: 7 }],
    ];
    for (const payload of payloads) {
      const failure = await failureOf(clientReturning(payload).client.listCampaignDir('/x'));
      expect(failure.kind).toBe('Transport');
    }

    const rejected = clientRejecting({
      kind: 'IoFailure',
      op: 'list-dir',
      errno: 'Permission denied',
    });
    const failure = await failureOf(rejected.client.listCampaignDir('/root'));
    expect(failure).toEqual({ kind: 'IoFailure', op: 'list-dir', errno: 'Permission denied' });
  });
});
