// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionStorage } from '../store/index.js';
import type { RasterSource } from '../viewport/RasterSource.js';
import { App } from './App.js';

afterEach(cleanup);

/** The healthy shell never calls storage; any call is a defect worth failing loudly. */
const storage: SessionStorage = {
  save: () => Promise.reject(new Error('App must not save on mount')),
  load: () => Promise.reject(new Error('App must not load on mount')),
  restoreBackup: () => Promise.reject(new Error('App must not restore on mount')),
  readAsset: () => Promise.reject(new Error('App must not read assets on mount')),
  attachAsset: () => Promise.reject(new Error('App must not copy assets on mount')),
  homeDir: () => Promise.reject(new Error('App must not resolve the home folder on mount')),
  listCampaignDir: () => Promise.reject(new Error('App must not browse folders on mount')),
  lastCampaignDir: () => Promise.resolve(null),
  rememberCampaignDir: () => Promise.reject(new Error('App must not remember Campaigns on mount')),
};

/** No Campaign is hydrated here, so the viewport must never ask for a raster. */
const rasterSource: RasterSource = {
  kind: 'single-image',
  load: () => Promise.reject(new Error('App must not load a raster on mount')),
};

describe('App scaffold', () => {
  it('mounts the PlotPin shell with its working surfaces', () => {
    render(<App storage={storage} rasterSource={rasterSource} onQuit={() => undefined} />);

    expect(screen.getByRole('heading', { name: 'PlotPin' })).toBeTruthy();
    expect(screen.getByText('Your campaign, pinned.')).toBeTruthy();
    expect(screen.getByLabelText('Map')).toBeTruthy();
    expect(screen.getByLabelText('Inspector')).toBeTruthy();
  });

  it('renders the empty Map surface instead of a placeholder ingest surface', () => {
    render(<App storage={storage} rasterSource={rasterSource} onQuit={() => undefined} />);

    expect(screen.getByText('No Campaign open yet.')).toBeTruthy();
    expect(screen.getByLabelText('Map').querySelector('.map-surface-canvas')).not.toBeNull();
  });
});
