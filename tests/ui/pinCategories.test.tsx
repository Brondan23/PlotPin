// @vitest-environment jsdom
/**
 * Pin category labels and emblems.
 *
 * The frozen schema category `note` is presented to the GM as Secret, and every
 * Pin type renders the same icon the Map draws (`viewport/pinIcons`).
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MarkerCategory } from '../../src/domain/campaign.js';
import { CategoryIcon, PinGlyph } from '../../src/ui/icons.js';
import { categoryLabel, describePin } from '../../src/ui/pinLabels.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];

afterEach(cleanup);

describe('Pin categories', () => {
  it('labels the fourth Pin category Secret, never Note', () => {
    expect(categoryLabel('note')).toBe('Secret');
    expect(CATEGORIES.map(categoryLabel)).toEqual(['Location', 'NPC', 'Quest', 'Secret']);
    for (const category of CATEGORIES) {
      expect(categoryLabel(category)).not.toBe('Note');
    }

    const marker = must(generateF0().markers.find((pin) => pin.category === 'note'), 'Secret Pin');
    expect(describePin(marker)).toContain('Secret');
    expect(describePin(marker)).not.toMatch(/\bnote\b/i);
  });

  it('renders a distinct icon per Pin type and outlines hidden Pins', () => {
    const filled = Object.fromEntries(
      CATEGORIES.map((category) => {
        const view = render(<CategoryIcon category={category} />);
        const html = view.container.innerHTML;
        view.unmount();
        return [category, html];
      }),
    );
    expect(new Set(Object.values(filled)).size).toBe(CATEGORIES.length);

    const visible = render(<PinGlyph category="note" playerVisible />);
    const hidden = render(<PinGlyph category="note" playerVisible={false} />);
    expect(visible.container.innerHTML).not.toBe(hidden.container.innerHTML);
    expect(visible.container.querySelectorAll('path')).toHaveLength(2);
    expect(hidden.container.querySelectorAll('path')).toHaveLength(2);
    visible.unmount();
    hidden.unmount();
  });
});
