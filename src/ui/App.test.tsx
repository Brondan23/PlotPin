// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionStorage } from '../store/index.js';
import { App } from './App.js';

afterEach(cleanup);

/** The healthy shell never calls storage; any call is a defect worth failing loudly. */
const storage: SessionStorage = {
  save: () => Promise.reject(new Error('App must not save on mount')),
  load: () => Promise.reject(new Error('App must not load on mount')),
  restoreBackup: () => Promise.reject(new Error('App must not restore on mount')),
};

describe('App scaffold', () => {
  it('mounts the PlotPin shell with its working surfaces', () => {
    render(<App storage={storage} onQuit={() => undefined} />);

    expect(screen.getByRole('heading', { name: 'PlotPin' })).toBeTruthy();
    expect(screen.getByText('Your campaign, pinned.')).toBeTruthy();
    expect(screen.getByLabelText('Map')).toBeTruthy();
    expect(screen.getByLabelText('Inspector')).toBeTruthy();
  });
});
