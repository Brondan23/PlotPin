/**
 * Pin command cases PC1–PC8 (docs/design/persistence-testing.md §4.24).
 *
 * Pin authoring is command-shaped like deletion (pp-00019): every command
 * returns the next document plus the exact inverse, so create, move, edit and
 * the visibility toggle share the GM undo stack with soft deletion (INV-4).
 */
import { describe, expect, it } from 'vitest';
import type { CampaignDoc, Marker, Point } from '../../src/domain/campaign.js';
import { applyCommand, CommandError, type CampaignCommand } from '../../src/domain/commands.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';

const NEW_PIN: Marker = {
  id: '99999999-9999-4999-8999-999999999999',
  mapId: 'unused', // set per test to the F0 Map
  name: 'New Pin',
  category: 'quest',
  geometry: { type: 'point', x: 10, y: 20 },
  visitedAt: null,
  panelIds: [],
  journalEntryIds: [],
  createdAt: '2026-03-04T05:06:07Z',
  updatedAt: '2026-03-04T05:06:07Z',
};

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function roundTrip(doc: CampaignDoc, command: CampaignCommand, label: string): void {
  const applied = applyCommand(doc, command);
  const restored = applyCommand(applied.doc, applied.inverse);
  expect(restored.doc, label).toEqual(doc);
}

describe('Pin commands (pp-00019)', () => {
  it('PC1 addPin appends the Pin and its inverse removes it exactly', () => {
    const doc = generateF0();
    const pin = { ...NEW_PIN, mapId: must(doc.maps[0], 'Map').id };

    const applied = applyCommand(doc, { type: 'addPin', pin });

    expect(applied.doc.markers).toEqual([...doc.markers, pin]);
    expect(applied.inverse).toEqual({ type: 'delete', target: { entity: 'pin', id: pin.id } });
    roundTrip(doc, { type: 'addPin', pin }, 'addPin');
  });

  it('PC2 addPin rejects a Pin whose id is already in the Campaign', () => {
    const doc = generateF0();
    const existing = must(doc.markers[0], 'Pin');

    expect(() => applyCommand(doc, { type: 'addPin', pin: existing })).toThrow(CommandError);
  });

  it('PC3 movePin moves the Pin and the inverse restores the position', () => {
    const doc = generateF0();
    const pin = must(doc.markers[0], 'Pin');
    const to: Point = { x: 123, y: 456 };

    const applied = applyCommand(doc, { type: 'movePin', pinId: pin.id, to });
    const moved = must(applied.doc.markers[0], 'Pin');
    expect(moved.geometry).toEqual({ type: 'point', ...to });
    expect(moved.name).toBe(pin.name);

    roundTrip(doc, { type: 'movePin', pinId: pin.id, to }, 'movePin');
  });

  it('PC4 updatePin renames and recategorizes; the inverse restores both', () => {
    const doc = generateF0();
    const pin = must(doc.markers[1], 'Pin');

    const applied = applyCommand(doc, {
      type: 'updatePin',
      pinId: pin.id,
      patch: { name: 'Renamed', category: 'npc' },
    });
    const updated = must(applied.doc.markers[1], 'Pin');
    expect(updated.name).toBe('Renamed');
    expect(updated.category).toBe('npc');
    expect(updated.geometry).toEqual(pin.geometry);

    roundTrip(doc, { type: 'updatePin', pinId: pin.id, patch: { name: 'Renamed', category: 'npc' } }, 'updatePin');
  });

  it('PC5 the visibility toggle is persisted, and undo keeps an absent field absent (S7)', () => {
    // F0's third Pin has `playerVisible` from the seed; strip it to test absence.
    const doc = clone(generateF0());
    const hidden = must(doc.markers[0], 'Pin');
    const bare: Marker = { ...hidden };
    delete bare.playerVisible;
    doc.markers[0] = bare;
    expect('playerVisible' in bare).toBe(false);

    const shown = applyCommand(doc, { type: 'updatePin', pinId: bare.id, patch: { playerVisible: true } });
    expect(must(shown.doc.markers[0], 'Pin').playerVisible).toBe(true);

    const undone = applyCommand(shown.doc, shown.inverse);
    expect(undone.doc).toEqual(doc);
    expect('playerVisible' in must(undone.doc.markers[0], 'Pin')).toBe(false);
  });

  it('PC6 hiding a visible Pin writes an explicit false and undo restores true', () => {
    const doc = generateF0();
    const visible = must(doc.markers.find((marker) => marker.playerVisible === true), 'visible Pin');

    const hidden = applyCommand(doc, { type: 'updatePin', pinId: visible.id, patch: { playerVisible: false } });
    expect(must(hidden.doc.markers.find((m) => m.id === visible.id), 'Pin').playerVisible).toBe(false);
    roundTrip(doc, { type: 'updatePin', pinId: visible.id, patch: { playerVisible: false } }, 'updatePin');
  });

  it('PC7 editing or moving a Pin that is not in the Campaign is rejected', () => {
    const doc = generateF0();
    const missing = '00000000-0000-4000-8000-000000000000';

    expect(() => applyCommand(doc, { type: 'movePin', pinId: missing, to: { x: 1, y: 2 } })).toThrow(CommandError);
    expect(() => applyCommand(doc, { type: 'updatePin', pinId: missing, patch: { name: 'x' } })).toThrow(CommandError);
  });

  it('PC8 apply ∘ inverse = identity for every Pin and every command across F0 seeds', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const original = generateF0(seed);
      for (const pin of original.markers) {
        const commands: readonly CampaignCommand[] = [
          { type: 'movePin', pinId: pin.id, to: { x: pin.geometry.x + 7, y: pin.geometry.y + 9 } },
          { type: 'updatePin', pinId: pin.id, patch: { name: 'X' } },
          { type: 'updatePin', pinId: pin.id, patch: { category: 'note' } },
          { type: 'updatePin', pinId: pin.id, patch: { playerVisible: !pin.playerVisible } },
        ];
        for (const command of commands) {
          roundTrip(original, command, `seed ${String(seed)} ${command.type} ${pin.id}`);
        }
      }
    }
  });
});
