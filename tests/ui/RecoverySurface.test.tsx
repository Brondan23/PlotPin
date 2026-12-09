// @vitest-environment jsdom
/**
 * Recovery surface cases RU1–RU6 (docs/design/persistence-testing.md).
 *
 * The surface is a renderer over `status.recovery`. It must never offer an edit on
 * raw text, and every action must go through the store actions (and therefore the
 * storage seam) rather than touching disk itself.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RecoverySurface } from '../../src/ui/RecoverySurface.js';
import { useAppStore } from '../../src/store/index.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { createInMemoryStorageClient } from '../support/InMemoryStorageClient.js';

const DIR = '/campaigns/barovia';
const F0_JSON = JSON.stringify(generateF0());
const NO_LOCK = { state: 'none' } as const;
const NO_QUIT = (): void => undefined;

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
afterEach(cleanup);

describe('RecoverySurface', () => {
  it('RU1 renders nothing when the Campaign is healthy', () => {
    const { container } = render(
      <RecoverySurface storage={createInMemoryStorageClient()} onQuit={NO_QUIT} />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('RU2 Recovery Mode shows the live error, loss summary and restore/quit actions', () => {
    useAppStore.setState({
      status: {
        dirty: false,
        saving: 'idle',
        lastSavedAt: null,
        dir: null,
        lock: NO_LOCK,
        recovery: {
          kind: 'recoverable',
          dir: DIR,
          liveError: 'campaign.json could not be parsed',
          bakRotatedAt: '2026-03-04T05:00:00Z',
          warnings: ['Pin "Old Mill" references a missing Map'],
          lock: NO_LOCK,
          restoreError: null,
        },
      },
    });

    render(<RecoverySurface storage={createInMemoryStorageClient()} onQuit={NO_QUIT} />);

    expect(screen.getByRole('heading', { name: 'Recovery Mode' })).toBeTruthy();
    expect(screen.getByText('campaign.json could not be parsed')).toBeTruthy();
    expect(screen.getByText(/2026-03-04T05:00:00Z/)).toBeTruthy();
    expect(screen.getByText(/Changes saved after that time are not included/)).toBeTruthy();
    expect(screen.getByText(/Old Mill/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restore backup' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Quit' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry load' })).toBeNull();
  });

  it('RU7 Quit leaves recovery through the injected exit and writes nothing', () => {
    useAppStore.setState({
      status: {
        dirty: false,
        saving: 'idle',
        lastSavedAt: null,
        dir: null,
        lock: NO_LOCK,
        recovery: {
          kind: 'recoverable',
          dir: DIR,
          liveError: 'truncated',
          bakRotatedAt: null,
          warnings: [],
          lock: NO_LOCK,
          restoreError: null,
        },
      },
    });
    const storage = createInMemoryStorageClient();
    let quits = 0;

    render(
      <RecoverySurface
        storage={storage}
        onQuit={() => {
          quits += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Quit' }));

    expect(quits).toBe(1);
    expect(storage.loadCalls).toEqual([]);
    expect(storage.restoreCalls).toEqual([]);
    expect(storage.calls).toEqual([]);
  });

  it('RU3 Restore backup goes through the store and hydrates on success', async () => {
    useAppStore.setState({
      status: {
        dirty: false,
        saving: 'idle',
        lastSavedAt: null,
        dir: null,
        lock: NO_LOCK,
        recovery: {
          kind: 'recoverable',
          dir: DIR,
          liveError: 'truncated',
          bakRotatedAt: null,
          warnings: [],
          lock: NO_LOCK,
          restoreError: null,
        },
      },
    });
    const storage = createInMemoryStorageClient();
    storage.queueRestore({ restoredAt: '2026-03-04T05:06:07Z', corruptFile: null });
    storage.queueLoad({ kind: 'loaded', json: F0_JSON, warnings: [], lock: NO_LOCK });

    render(<RecoverySurface storage={storage} onQuit={NO_QUIT} />);
    fireEvent.click(screen.getByRole('button', { name: 'Restore backup' }));

    await waitFor(() => {
      expect(useAppStore.getState().campaign).not.toBeNull();
    });
    expect(storage.restoreCalls).toEqual([DIR]);
    expect(useAppStore.getState().status.recovery.kind).toBe('none');
  });

  it('RU4 a failed restore is shown without losing the offer', async () => {
    useAppStore.setState({
      status: {
        dirty: false,
        saving: 'idle',
        lastSavedAt: null,
        dir: null,
        lock: NO_LOCK,
        recovery: {
          kind: 'recoverable',
          dir: DIR,
          liveError: 'truncated',
          bakRotatedAt: null,
          warnings: [],
          lock: NO_LOCK,
          restoreError: null,
        },
      },
    });
    const storage = createInMemoryStorageClient();
    storage.queueRestore({ kind: 'SchemaRejected', detail: 'backup is invalid' });

    render(<RecoverySurface storage={storage} onQuit={NO_QUIT} />);
    fireEvent.click(screen.getByRole('button', { name: 'Restore backup' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
    expect(screen.getByRole('alert').textContent).toContain('backup is invalid');
    expect(screen.getByRole('button', { name: 'Restore backup' })).toBeTruthy();
  });

  it('RU5 Safe Mode shows the raw text read-only and offers no save', () => {
    useAppStore.setState({
      status: {
        dirty: false,
        saving: 'idle',
        lastSavedAt: null,
        dir: null,
        lock: NO_LOCK,
        recovery: {
          kind: 'safe-mode',
          dir: DIR,
          liveError: 'campaign.json could not be parsed',
          bakError: 'campaign.json.bak could not be parsed',
          rawLive: '{"schemaVersion": 1, "broken":',
          lock: NO_LOCK,
        },
      },
    });

    render(<RecoverySurface storage={createInMemoryStorageClient()} onQuit={NO_QUIT} />);

    expect(screen.getByRole('heading', { name: 'Safe Mode' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    const raw = screen.getByLabelText('Raw campaign.json');
    expect(raw.textContent).toContain('"broken"');
    expect(screen.getByRole('button', { name: 'Retry load' })).toBeTruthy();
  });

  it('RU6 a load stop lists the domain issues and can retry', async () => {
    useAppStore.setState({
      status: {
        dirty: false,
        saving: 'idle',
        lastSavedAt: null,
        dir: null,
        lock: NO_LOCK,
        recovery: {
          kind: 'invalid',
          dir: DIR,
          detail: 'the persistence core accepted campaign.json but the domain loader rejected it',
          issues: [
            { path: '/markers/0/panelIds/0', rule: 'integrity:orphan-marker-panel', message: 'missing panel' },
          ],
        },
      },
    });
    const storage = createInMemoryStorageClient();
    storage.queueLoad({ kind: 'loaded', json: F0_JSON, warnings: [], lock: NO_LOCK });

    render(<RecoverySurface storage={storage} onQuit={NO_QUIT} />);

    expect(screen.getByRole('heading', { name: 'Campaign load stopped' })).toBeTruthy();
    expect(screen.getByText(/orphan-marker-panel|missing panel/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Retry load' }));
    await waitFor(() => {
      expect(storage.loadCalls).toEqual([DIR]);
    });
  });
});
