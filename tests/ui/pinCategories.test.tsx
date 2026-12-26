// @vitest-environment jsdom
/**
 * Pin category labels and emblems.
 *
 * The frozen schema category `note` is presented to the GM as Secret (the
 * wireframe's palette role), with its own emblem instead of the old Note page.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { MarkerCategory } from '../../src/domain/campaign.js';
import { CategoryIcon, IconSecret } from '../../src/ui/icons.js';
import { categoryLabel } from '../../src/ui/pinLabels.js';

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];

afterEach(cleanup);

describe('Pin categories', () => {
  it('labels the fourth Pin category Secret, never Note', () => {
    expect(categoryLabel('note')).toBe('Secret');
    expect(CATEGORIES.map(categoryLabel)).toEqual(['Location', 'NPC', 'Quest', 'Secret']);
    for (const category of CATEGORIES) {
      expect(categoryLabel(category)).not.toBe('Note');
    }
  });

  it('renders a distinct secret keyhole emblem for the Secret Pin category', () => {
    const rendered = Object.fromEntries(
      CATEGORIES.map((category) => {
        const view = render(<CategoryIcon category={category} />);
        const html = view.container.innerHTML;
        view.unmount();
        return [category, html];
      }),
    );
    expect(new Set(Object.values(rendered)).size).toBe(CATEGORIES.length);

    const secret = render(<IconSecret size={14} />);
    expect(rendered.note).toBe(secret.container.innerHTML);
    expect(secret.container.querySelector('circle')).not.toBeNull();
  });
});
