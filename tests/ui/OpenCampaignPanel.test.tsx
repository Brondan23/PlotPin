// @vitest-environment jsdom
/**
 * Campaign Chooser (Open Campaign panel) and last-opened Campaign memory
 * (RM1–RM5, RM7–RM8, docs/design/persistence-testing.md).
 *
 * The GM browses folders from their home directory with the mouse and opens a
 * Campaign folder directly; no path has to be typed. In welcome mode a remembered
 * Campaign opens before browsing, falling back to home when it cannot be loaded
 * or the preference is unreadable. A hydrated outcome loads the Campaign into the
 * store, anything else either surfaces an alert here (transport failure) or
 * projects into the recovery surface (handled by App).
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
const HOME = '/home/gm';
const CAMPAIGN_DIR = '/home/gm/campaigns/barovia';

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

describe('OpenCampaignPanel Campaign Chooser', () => {
  it('starts at the home folder and opens a Campaign with the mouse alone', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueHomeDir(HOME);
    storage.queueCampaignDir([
      { name: 'campaigns', isCampaign: false, campaignName: null },
      { name: 'notes', isCampaign: false, campaignName: null },
    ]);
    storage.queueCampaignDir([
      { name: 'barovia', isCampaign: true, campaignName: 'Barovia' },
    ]);
    storage.queueLoad({ kind: 'loaded', json: JSON.stringify(F0), warnings: [], lock: NO_LOCK });

    render(<OpenCampaignPanel storage={storage} />);

    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'Browse campaigns' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open Campaign Barovia' }));

    await waitFor(() => {
      expect(useAppStore.getState().campaign?.meta.id).toBe(F0.meta.id);
    });
    expect(storage.listedDirs).toEqual([HOME, `${HOME}/campaigns`]);
    expect(storage.loadCalls).toEqual([CAMPAIGN_DIR]);
  });

  it('shows the Campaign name from campaign.json and falls back to the folder name', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueHomeDir(HOME);
    storage.queueCampaignDir([
      { name: 'barovia', isCampaign: true, campaignName: 'Curse of Strahd' },
      { name: 'nameless-world', isCampaign: true, campaignName: null },
      { name: 'notes', isCampaign: false, campaignName: null },
    ]);

    render(<OpenCampaignPanel storage={storage} />);

    expect(await screen.findByRole('button', { name: 'Open Campaign Curse of Strahd' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Campaign nameless-world' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Browse notes' })).toBeTruthy();
  });

  it('navigates into folders, goes back up, and refreshes the listing', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueHomeDir(HOME);
    storage.queueCampaignDir([{ name: 'campaigns', isCampaign: false, campaignName: null }]);
    storage.queueCampaignDir([]);
    storage.queueCampaignDir([]);
    storage.queueCampaignDir([{ name: 'campaigns', isCampaign: false, campaignName: null }]);

    render(<OpenCampaignPanel storage={storage} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Browse campaigns' }));
    expect(await screen.findByText('/home/gm/campaigns')).toBeTruthy();
    expect(screen.getByText(/No subfolders here/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Up one folder' }));
    expect(await screen.findByText(HOME)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh folder' }));
    await waitFor(() => {
      expect(storage.listedDirs).toEqual([
        HOME,
        `${HOME}/campaigns`,
        HOME,
        HOME,
      ]);
    });
    expect(await screen.findByRole('button', { name: 'Browse campaigns' })).toBeTruthy();
  });

  it('surfaces a failed Campaign open without hydrating and clears it on navigation', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueHomeDir(HOME);
    storage.queueCampaignDir([
      { name: 'barovia', isCampaign: true, campaignName: 'Barovia' },
      { name: 'notes', isCampaign: false, campaignName: null },
    ]);
    storage.queueCampaignDir([]);
    storage.queueLoad({ kind: 'Transport', detail: 'ipc closed' });

    render(<OpenCampaignPanel storage={storage} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Open Campaign Barovia' }));

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringContaining('failed'),
    );
    expect(useAppStore.getState().campaign).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Browse notes' }));
    expect(await screen.findByText('/home/gm/notes')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not tell the GM to go up when the listing is already at the filesystem root', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueHomeDir('/');
    storage.queueCampaignDir([]);

    render(<OpenCampaignPanel storage={storage} />);

    expect(await screen.findByText('/')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Up one folder' })).toHaveProperty('disabled', true);
    const empty = screen.getByText(/No subfolders here/i);
    expect(empty.textContent).toContain('top of the folder tree');
    expect(empty.textContent).not.toMatch(/go up/i);
  });

  it('recovers from a missing home folder with Try again', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueHomeDir({ kind: 'IoFailure', op: 'home', errno: 'permission denied' });
    storage.queueHomeDir(HOME);
    storage.queueCampaignDir([{ name: 'campaigns', isCampaign: false, campaignName: null }]);

    render(<OpenCampaignPanel storage={storage} />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('permission denied');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('button', { name: 'Browse campaigns' })).toBeTruthy();
    expect(screen.getByText(HOME)).toBeTruthy();
  });

  it('recovers from a failed folder listing with Try again', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueHomeDir(HOME);
    storage.queueCampaignDir({ kind: 'IoFailure', op: 'list-dir', errno: 'disk unreadable' });
    storage.queueCampaignDir([{ name: 'campaigns', isCampaign: false, campaignName: null }]);

    render(<OpenCampaignPanel storage={storage} />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('disk unreadable');
    expect(screen.getByText(HOME)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('button', { name: 'Browse campaigns' })).toBeTruthy();
  });

  it('RM1 opens the remembered Campaign directly without browsing the home folder', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLastCampaignDir(CAMPAIGN_DIR);
    storage.queueLoad({ kind: 'loaded', json: JSON.stringify(F0), warnings: [], lock: NO_LOCK });

    render(<OpenCampaignPanel storage={storage} resumeRemembered />);

    await waitFor(() => {
      expect(useAppStore.getState().campaign?.meta.id).toBe(F0.meta.id);
    });
    expect(storage.loadCalls).toEqual([CAMPAIGN_DIR]);
    expect(storage.listedDirs).toEqual([]);
    expect(storage.rememberedDirs).toEqual([CAMPAIGN_DIR]);
  });

  it('RM2 starts at the home folder when no Campaign is remembered', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLastCampaignDir(null);
    storage.queueHomeDir(HOME);
    storage.queueCampaignDir([{ name: 'campaigns', isCampaign: false, campaignName: null }]);

    render(<OpenCampaignPanel storage={storage} resumeRemembered />);

    expect(await screen.findByRole('button', { name: 'Browse campaigns' })).toBeTruthy();
    expect(storage.loadCalls).toEqual([]);
    expect(storage.listedDirs).toEqual([HOME]);
  });

  it('RM3 falls back to the home chooser when the remembered Campaign cannot be opened', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLastCampaignDir('/home/gm/campaigns/gone');
    storage.queueLoad({ kind: 'Transport', detail: 'folder missing' });
    storage.queueHomeDir(HOME);
    storage.queueCampaignDir([{ name: 'campaigns', isCampaign: false, campaignName: null }]);

    render(<OpenCampaignPanel storage={storage} resumeRemembered />);

    expect(await screen.findByRole('button', { name: 'Browse campaigns' })).toBeTruthy();
    expect(storage.loadCalls).toEqual(['/home/gm/campaigns/gone']);
    expect(storage.listedDirs).toEqual([HOME]);
    expect(storage.rememberedDirs).toEqual([]);
    expect(useAppStore.getState().campaign).toBeNull();
    expect(useAppStore.getState().status.recovery.kind).toBe('none');
  });

  it('RM4 keeps a remembered Campaign on its recovery surface instead of browsing home', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLastCampaignDir(CAMPAIGN_DIR);
    storage.queueLoad({
      kind: 'recoverable',
      liveError: 'truncated',
      bakJson: JSON.stringify(F0),
      bakRotatedAt: null,
      warnings: [],
      lock: NO_LOCK,
    });

    render(<OpenCampaignPanel storage={storage} resumeRemembered />);

    await waitFor(() => {
      expect(useAppStore.getState().status.recovery.kind).toBe('recoverable');
    });
    expect(storage.loadCalls).toEqual([CAMPAIGN_DIR]);
    expect(storage.listedDirs).toEqual([]);
    expect(storage.rememberedDirs).toEqual([CAMPAIGN_DIR]);
  });

  it('RM5 falls back to the home chooser when reading the remembered preference fails', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLastCampaignDir({
      kind: 'IoFailure',
      op: 'read-last-campaign',
      errno: 'permission denied',
    });
    storage.queueHomeDir(HOME);
    storage.queueCampaignDir([{ name: 'campaigns', isCampaign: false, campaignName: null }]);

    render(<OpenCampaignPanel storage={storage} resumeRemembered />);

    expect(await screen.findByRole('button', { name: 'Browse campaigns' })).toBeTruthy();
    expect(storage.loadCalls).toEqual([]);
    expect(storage.listedDirs).toEqual([HOME]);
    expect(useAppStore.getState().status.recovery.kind).toBe('none');
  });

  it('RM7 keeps a remembered Safe Mode Campaign on its recovery surface', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLastCampaignDir(CAMPAIGN_DIR);
    storage.queueLoad({
      kind: 'safeMode',
      liveError: 'truncated',
      bakError: 'also broken',
      rawLive: '{truncated',
      lock: NO_LOCK,
    });

    render(<OpenCampaignPanel storage={storage} resumeRemembered />);

    await waitFor(() => {
      expect(useAppStore.getState().status.recovery.kind).toBe('safeMode');
    });
    expect(storage.loadCalls).toEqual([CAMPAIGN_DIR]);
    expect(storage.listedDirs).toEqual([]);
    expect(storage.rememberedDirs).toEqual([CAMPAIGN_DIR]);
  });

  it('RM8 keeps a remembered load-stop Campaign on its recovery surface', async () => {
    const storage = createInMemoryStorageClient();
    storage.queueLastCampaignDir(CAMPAIGN_DIR);
    storage.queueLoad({
      kind: 'loaded',
      json: JSON.stringify({ ...F0, schemaVersion: 2 }),
      warnings: [],
      lock: NO_LOCK,
    });

    render(<OpenCampaignPanel storage={storage} resumeRemembered />);

    await waitFor(() => {
      expect(useAppStore.getState().status.recovery.kind).toBe('invalid');
    });
    expect(storage.loadCalls).toEqual([CAMPAIGN_DIR]);
    expect(storage.listedDirs).toEqual([]);
    expect(storage.rememberedDirs).toEqual([CAMPAIGN_DIR]);
  });
});
