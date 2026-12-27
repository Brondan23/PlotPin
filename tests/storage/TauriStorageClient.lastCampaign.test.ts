/**
 * Last-opened Campaign adapter cases TA30–TA31 (docs/design/persistence-testing.md).
 *
 * The preference file lets startup resume the last Campaign without the chooser;
 * the adapter is the only place a malformed preference payload could reach the UI.
 */
import { describe, expect, it } from 'vitest';
import {
  clientRejecting,
  clientReturning,
  failureOf,
} from '../support/tauriStorageClientDoubles.js';

describe('TauriStorageClient last Campaign memory', () => {
  it('TA30 invokes last_campaign_dir, returns a remembered folder or null and rejects malformed payloads', async () => {
    const remembered = clientReturning('/home/gm/campaigns/barovia');
    await expect(remembered.client.lastCampaignDir()).resolves.toBe('/home/gm/campaigns/barovia');
    expect(remembered.invoke).toHaveBeenCalledWith('last_campaign_dir');

    const empty = clientReturning(null);
    await expect(empty.client.lastCampaignDir()).resolves.toBeNull();
    expect(empty.invoke).toHaveBeenCalledWith('last_campaign_dir');

    for (const payload of ['', '   ', 42, { dir: '/home/gm/campaigns/barovia' }, undefined]) {
      const failure = await failureOf(clientReturning(payload).client.lastCampaignDir());
      expect(failure.kind).toBe('Transport');
    }
  });

  it('TA31 invokes remember_campaign_dir with exactly dir and preserves typed rejections', async () => {
    const { invoke, client } = clientReturning(null);

    await expect(client.rememberCampaignDir('/home/gm/campaigns/barovia')).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledWith('remember_campaign_dir', {
      dir: '/home/gm/campaigns/barovia',
    });

    const rejected = clientRejecting({
      kind: 'IoFailure',
      op: 'create-settings-dir',
      errno: 'Permission denied',
    });
    const failure = await failureOf(rejected.client.rememberCampaignDir('/campaigns/barovia'));
    expect(failure).toEqual({
      kind: 'IoFailure',
      op: 'create-settings-dir',
      errno: 'Permission denied',
    });
  });
});
