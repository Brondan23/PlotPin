/**
 * Panel command cases PD1–PD9.
 *
 * Panels join the one GM command vocabulary: create (optionally attached to a
 * Pin), edit, and pin↔panel binding. Every command returns the exact inverse, so
 * panel edits share the undo stack with Pin edits and soft deletion (INV-4).
 *
 * S9: an edit must never invent `playerVisible`; an absent flag stays absent and
 * an explicit `false` stays `false` unless a caller supplies it.
 */
import { describe, expect, it } from 'vitest';
import type { CampaignDoc, Panel } from '../../src/domain/campaign.js';
import {
  applyCommand,
  CommandError,
  newPanel,
  type CampaignCommand,
} from '../../src/domain/commands.js';
import { generateF0 } from '../fixtures/generateF0.js';
import { must } from '../fixtures/shared.js';

const PANEL_IDENTITY = {
  id: '99999999-9999-4999-8999-999999999999',
  now: '2026-03-04T05:06:07Z',
} as const;

const PANEL_DRAFT = {
  title: 'Bandit Ambush',
  bodyMarkdown: '## Ambush\n\nSix bandits.',
  assetPaths: [],
} as const;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function roundTrip(doc: CampaignDoc, command: CampaignCommand, label: string): void {
  const applied = applyCommand(doc, command);
  const restored = applyCommand(applied.doc, applied.inverse);
  expect(restored.doc, label).toEqual(doc);
}

describe('Panel commands (pp-00021)', () => {
  it('PD1 newPanel fills identity and timestamps without inventing playerVisible (S9)', () => {
    const panel = newPanel(PANEL_DRAFT, PANEL_IDENTITY);

    expect(panel).toEqual({
      ...PANEL_DRAFT,
      id: PANEL_IDENTITY.id,
      createdAt: PANEL_IDENTITY.now,
      updatedAt: PANEL_IDENTITY.now,
    });
    expect('playerVisible' in panel).toBe(false);
  });

  it('PD2 addPanel appends the panel and attaches it to the named Pin in one command', () => {
    const doc = generateF0();
    const pin = must(doc.markers[0], 'Pin');
    const panel = newPanel(PANEL_DRAFT, PANEL_IDENTITY);

    const applied = applyCommand(doc, {
      type: 'addPanel',
      panel,
      attachToPinId: pin.id,
    });

    expect(applied.doc.panels).toEqual([...doc.panels, panel]);
    expect(must(applied.doc.markers[0], 'Pin').panelIds).toEqual([...pin.panelIds, panel.id]);
    expect(applied.inverse).toEqual({ type: 'delete', target: { entity: 'panel', id: panel.id } });
    roundTrip(doc, { type: 'addPanel', panel, attachToPinId: pin.id }, 'addPanel attached');
  });

  it('PD3 addPanel rejects a duplicate panel id or an unknown Pin', () => {
    const doc = generateF0();
    const existing = must(doc.panels[0], 'panel');

    expect(() => applyCommand(doc, { type: 'addPanel', panel: existing })).toThrow(CommandError);
    expect(() =>
      applyCommand(doc, {
        type: 'addPanel',
        panel: newPanel(PANEL_DRAFT, PANEL_IDENTITY),
        attachToPinId: '00000000-0000-4000-8000-000000000000',
      }),
    ).toThrow(CommandError);
  });

  it('PD4 updatePanel edits title, body and assets; undo restores the exact revision', () => {
    const doc = clone(generateF0());
    const panel = must(doc.panels[0], 'panel');
    const patch = {
      title: 'Renamed panel',
      bodyMarkdown: '![map](assets/map.png)',
      assetPaths: ['assets/map.png'],
    };

    const applied = applyCommand(doc, { type: 'updatePanel', panelId: panel.id, patch });
    expect(must(applied.doc.panels[0], 'panel')).toEqual({ ...panel, ...patch });

    roundTrip(doc, { type: 'updatePanel', panelId: panel.id, patch }, 'updatePanel');
  });

  it('PD5 updatePanel preserves S9: absent stays absent and an explicit false stays false', () => {
    const doc = clone(generateF0());
    const absent = must(doc.panels[0], 'panel');
    delete absent.playerVisible;
    doc.panels[0] = absent;

    const forceHidden: Panel = { ...must(doc.panels[1], 'panel'), playerVisible: false };
    doc.panels[1] = forceHidden;

    const editedAbsent = applyCommand(doc, {
      type: 'updatePanel',
      panelId: absent.id,
      patch: { title: 'Edited' },
    });
    expect('playerVisible' in must(editedAbsent.doc.panels[0], 'panel')).toBe(false);

    const editedHidden = applyCommand(doc, {
      type: 'updatePanel',
      panelId: forceHidden.id,
      patch: { title: 'Edited' },
    });
    expect(must(editedHidden.doc.panels[1], 'panel').playerVisible).toBe(false);
  });

  it('PD6 updatePanel rejects a panel that is not in the Campaign', () => {
    const doc = generateF0();

    expect(() =>
      applyCommand(doc, {
        type: 'updatePanel',
        panelId: '00000000-0000-4000-8000-000000000000',
        patch: { title: 'x' },
      }),
    ).toThrow(CommandError);
  });

  it('PD7 attachPanelToPin and detachPanelFromPin are exact inverses', () => {
    const doc = clone(generateF0());
    const pin = must(doc.markers[1], 'Pin');
    const detached = must(
      doc.panels.find((panel) => !pin.panelIds.includes(panel.id)),
      'unattached panel',
    );

    const attached = applyCommand(doc, {
      type: 'attachPanelToPin',
      pinId: pin.id,
      panelId: detached.id,
    });
    expect(must(attached.doc.markers[1], 'Pin').panelIds).toEqual([...pin.panelIds, detached.id]);
    expect(attached.inverse).toEqual({
      type: 'detachPanelFromPin',
      pinId: pin.id,
      panelId: detached.id,
    });

    const detachedAgain = applyCommand(attached.doc, attached.inverse);
    expect(detachedAgain.doc).toEqual(doc);
    expect(detachedAgain.inverse).toEqual({
      type: 'attachPanelToPin',
      pinId: pin.id,
      panelId: detached.id,
    });
  });

  it('PD8 binding rejects duplicates, absent bindings and unknown entities', () => {
    const doc = generateF0();
    const pin = must(doc.markers[0], 'Pin');
    const attachedPanelId = must(pin.panelIds[0], 'attached panel id');
    const missing = '00000000-0000-4000-8000-000000000000';

    expect(() =>
      applyCommand(doc, { type: 'attachPanelToPin', pinId: pin.id, panelId: attachedPanelId }),
    ).toThrow(CommandError);
    expect(() =>
      applyCommand(doc, { type: 'detachPanelFromPin', pinId: pin.id, panelId: missing }),
    ).toThrow(CommandError);
    expect(() =>
      applyCommand(doc, { type: 'attachPanelToPin', pinId: missing, panelId: attachedPanelId }),
    ).toThrow(CommandError);
  });

  it('PD9 apply ∘ inverse = identity for every panel and binding command across F0 seeds', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const original = generateF0(seed);
      for (const panel of original.panels) {
        roundTrip(
          original,
          { type: 'updatePanel', panelId: panel.id, patch: { title: `Seed ${String(seed)}` } },
          `seed ${String(seed)} updatePanel ${panel.id}`,
        );
      }
      for (const pin of original.markers) {
        const unattached = original.panels.find((panel) => !pin.panelIds.includes(panel.id));
        if (unattached !== undefined) {
          roundTrip(
            original,
            { type: 'attachPanelToPin', pinId: pin.id, panelId: unattached.id },
            `seed ${String(seed)} attach ${pin.id}`,
          );
        }
        const attached = pin.panelIds[0];
        if (attached !== undefined) {
          roundTrip(
            original,
            { type: 'detachPanelFromPin', pinId: pin.id, panelId: attached },
            `seed ${String(seed)} detach ${pin.id}`,
          );
        }
      }
    }
  });
});
