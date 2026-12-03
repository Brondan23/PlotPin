// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from './App.js';

afterEach(cleanup);

describe('App scaffold', () => {
  it('mounts the PlotPin shell with its working surfaces', () => {
    render(<App />);

    expect(screen.getByRole('heading', { name: 'PlotPin' })).toBeTruthy();
    expect(screen.getByText('Your campaign, pinned.')).toBeTruthy();
    expect(screen.getByLabelText('Map')).toBeTruthy();
    expect(screen.getByLabelText('Inspector')).toBeTruthy();
  });
});
