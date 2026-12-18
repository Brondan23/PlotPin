/**
 * Deletion command cases DL1–DL8 (docs/design/persistence-testing.md).
 *
 * INV-4's domain half: every deletion is a command with an inverse, and the cascade
 * rules keep the document referentially valid while the entity is soft-deleted.
 */
import { describe, expect, it } from 'vitest';
import type { CampaignDoc } from '../../src/domain/campaign.js';
import {
  applyDeletionCommand,
  CommandError,
  type DeletionCommand,
  type DeletionTarget,
} from '../../src/domain/deletion.js';
import { generateF0 } from '../fixtures/generateF0.js';

function clone(doc: CampaignDoc): CampaignDoc {
  return JSON.parse(JSON.stringify(doc)) as CampaignDoc;
}

function apply(doc: CampaignDoc, command: DeletionCommand): CampaignDoc {
  return applyDeletionCommand(doc, command).doc;
}

function targets(doc: CampaignDoc): readonly DeletionTarget[] {
  return [
    ...doc.markers.map((marker) => ({ entity: 'pin' as const, id: marker.id })),
    ...doc.panels.map((panel) => ({ entity: 'panel' as const, id: panel.id })),
  ];
}

describe('soft-delete commands (INV-4)', () => {
  it('DL1 apply ∘ inverse = identity for every Pin and panel', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const original = generateF0(seed);
      for (const target of targets(original)) {
        const deleted = applyDeletionCommand(original, { type: 'delete', target });
        const restored = apply(deleted.doc, deleted.inverse);
        expect(restored, `seed ${String(seed)} / ${target.entity} ${target.id}`).toEqual(original);
      }
    }
  });

  it('DL2 deleting a Pin removes the Event Links that reference it', () => {
    const doc = generateF0();
    const pin = doc.markers[0];
    if (pin === undefined) throw new Error('F0 must have a Pin');

    const deleted = apply(doc, { type: 'delete', target: { entity: 'pin', id: pin.id } });
    expect(deleted.markers.some((marker) => marker.id === pin.id)).toBe(false);
    expect(
      deleted.journalLinks.some((link) => link.fromId === pin.id || link.toId === pin.id),
    ).toBe(false);
  });

  it('DL3 restoring a Pin restores its Event Links at their original positions', () => {
    const doc = generateF0();
    const pin = doc.markers[0];
    if (pin === undefined) throw new Error('F0 must have a Pin');

    const deleted = applyDeletionCommand(doc, { type: 'delete', target: { entity: 'pin', id: pin.id } });
    const restored = apply(deleted.doc, deleted.inverse);
    expect(restored.journalLinks).toEqual(doc.journalLinks);
    expect(restored.markers).toEqual(doc.markers);
  });

  it('DL4 deleting a panel removes every panel reference', () => {
    const doc = generateF0();
    const panel = doc.panels[0];
    if (panel === undefined) throw new Error('F0 must have a panel');

    const deleted = apply(doc, { type: 'delete', target: { entity: 'panel', id: panel.id } });
    expect(deleted.panels.some((entry) => entry.id === panel.id)).toBe(false);
    expect(deleted.markers.every((marker) => !marker.panelIds.includes(panel.id))).toBe(true);
  });

  it('DL5 restoring a panel restores every panel reference in place', () => {
    const doc = generateF0();
    const panel = doc.panels[0];
    if (panel === undefined) throw new Error('F0 must have a panel');

    const deleted = applyDeletionCommand(doc, { type: 'delete', target: { entity: 'panel', id: panel.id } });
    const restored = apply(deleted.doc, deleted.inverse);
    expect(restored).toEqual(doc);
  });

  it('DL6 deleting a panel also removes Event Links that pointed at it', () => {
    const doc = clone(generateF0());
    const panel = doc.panels[0];
    const pin = doc.markers[0];
    if (panel === undefined || pin === undefined) throw new Error('F0 shape');

    doc.journalLinks.push({
      id: '99999999-9999-4999-8999-999999999999',
      fromId: panel.id,
      toId: pin.id,
      label: 'belongs to',
    });
    const original = clone(doc);

    const deleted = applyDeletionCommand(doc, { type: 'delete', target: { entity: 'panel', id: panel.id } });
    expect(deleted.doc.journalLinks.some((link) => link.fromId === panel.id)).toBe(false);

    const restored = apply(deleted.doc, deleted.inverse);
    expect(restored).toEqual(original);
  });

  it('DL7 deleting an entity that is not present is rejected', () => {
    const doc = generateF0();
    expect(() =>
      applyDeletionCommand(doc, {
        type: 'delete',
        target: { entity: 'pin', id: '00000000-0000-4000-8000-000000000000' },
      }),
    ).toThrow(CommandError);
  });

  it('DL8 delete → undo → redo returns to the deleted document', () => {
    const doc = generateF0();
    const pin = doc.markers[1];
    if (pin === undefined) throw new Error('F0 shape');

    const deleted = applyDeletionCommand(doc, { type: 'delete', target: { entity: 'pin', id: pin.id } });
    const undone = applyDeletionCommand(deleted.doc, deleted.inverse);
    const redone = apply(undone.doc, undone.inverse);
    expect(redone).toEqual(deleted.doc);
  });
});
