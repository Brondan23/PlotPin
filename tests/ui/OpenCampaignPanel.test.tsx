// @vitest-environment jsdom
/**
 * Open Campaign panel (Stage 1 minimal).
 *
 * The GM enters the absolute Campaign folder path; a hydrated outcome loads the
 * Campaign into the store, anything else either surfaces an alert here (transport
 * failure) or projects into the recovery surface (handled by App).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../../src/store/index.js';
import { OpenCampaignPanel } from '../../src/ui/OpenCampaignPanel.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';

afterEach(cleanup);

const F0 = generateF0();
const NO_LOCK = { state: 'none' } as const;
const DIR = '/campaigns/barovia';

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

describe('OpenCampaignPanel', () => {
  it('opens the Campaign at the entered path and hydrates the store', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLoad({ kind: 'loaded', json: JSON.stringify(F0), warnings: [], lock: NO_LOCK });

    render(<OpenCampaignPanel storage={storage} />);

    fireEvent.change(screen.getByLabelText('Campaign folder path'), { target: { value: DIR } });
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));

    await waitFor(() => {
      expect(useAppStore.getState().campaign?.meta.id).toBe(F0.meta.id);
    });
    expect(storage.loadCalls).toEqual([DIR]);
  });

  it('surfaces a transport failure instead of hydrating', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLoad({ kind: 'Transport', detail: 'ipc closed' });

    render(<OpenCampaignPanel storage={storage} />);

    fireEvent.change(screen.getByLabelText('Campaign folder path'), { target: { value: DIR } });
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('failed'));
    expect(useAppStore.getState().campaign).toBeNull();
  });
});
