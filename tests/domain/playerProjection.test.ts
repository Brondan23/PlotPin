/**
 * PlayerProjection cases LK1–LK10, LK13–LK15 (docs/design/leak-testing.md).
 *
 * The leak matrix is normative: every test name starts with its case id, and
 * `tests/meta/case-matrix.test.ts` (MT1) fails when the matrix and this suite drift.
 *
 * Determinism: the F-leak generator is seeded and never reads the wall clock, so a
 * failure reproduces from the seed printed in the document name.
 */
import { describe, expect, it } from 'vitest';
import { isPlayerVisible, type CampaignDoc } from '../../src/domain/campaign.js';
import {
  createPlayerProjectionCache,
  getPlayerProjection,
  projectPlayerView,
} from '../../src/domain/playerProjection.js';
import { validateCampaignDoc } from '../../src/domain/schema.js';
import {
  expectedProjection,
  generateLeakDoc,
  generateLeakDocs,
} from '../fixtures/leakCases.js';

function clone(doc: CampaignDoc): CampaignDoc {
  return JSON.parse(JSON.stringify(doc)) as CampaignDoc;
}

describe('player projection boundary', () => {
  it('LK1 hidden Pins never appear (absent, false, or deleted field)', () => {
    const doc = generateLeakDoc();
    const unchanged = clone(doc);
    const projection = projectPlayerView(doc);

    expect(doc).toEqual(unchanged);

    const visibleIds = doc.markers.filter(isPlayerVisible).map((marker) => marker.id);
    expect(projection.pins.map((entry) => entry.pin.id)).toEqual(visibleIds);
    for (const entry of projection.pins) expect(entry.pinCardReadonly).toBe(true);

    const serialized = JSON.stringify(projection);
    for (const marker of doc.markers) {
      if (!isPlayerVisible(marker)) {
        expect(serialized, marker.id).not.toContain(marker.id);
        expect(serialized, marker.name).not.toContain(marker.name);
      }
    }

    // S7: deleting the field is the same as `false` — every Pin and Route hides.
    const stripped = clone(doc);
    for (const marker of stripped.markers) delete marker.playerVisible;
    for (const route of stripped.routes) delete route.playerVisible;
    const strippedProjection = projectPlayerView(stripped);
    expect(strippedProjection.pins).toEqual([]);
    expect(strippedProjection.routes).toEqual([]);
    expect(strippedProjection.panels).toEqual([]);
    expect(strippedProjection.journalLinks).toEqual([]);
    // Only the party position can still justify a Map once every Pin is hidden.
    expect(strippedProjection.maps.length).toBeGreaterThan(0);
    for (const map of strippedProjection.maps) {
      expect([stripped.partyPosition.mapId, ...stripped.partyPosition.history.map((entry) => entry.mapId)]).toContain(
        map.id,
      );
    }
  });

  it('LK2 a GM-only panel is structurally absent, not present-but-flagged', () => {
    const doc = generateLeakDoc();
    const hiddenPanels = doc.panels.filter(
      (panel) =>
        panel.title.startsWith('HIDDEN-PANEL-GM-') ||
        panel.title.startsWith('HIDDEN-PANEL-OVERRIDE-FALSE-'),
    );
    expect(hiddenPanels).toHaveLength(2);

    const projection = projectPlayerView(doc);
    const serialized = JSON.stringify(projection);
    for (const hiddenPanel of hiddenPanels) {
      expect(projection.panels.some((panel) => panel.id === hiddenPanel.id)).toBe(false);
      expect(serialized).not.toContain(hiddenPanel.id);
      expect(serialized).not.toContain(hiddenPanel.title);
      expect(serialized).not.toContain(hiddenPanel.bodyMarkdown);
      for (const entry of projection.pins) {
        expect(entry.pin.panelIds).not.toContain(hiddenPanel.id);
      }
    }

    const referenced = new Set(projection.pins.flatMap((entry) => entry.pin.panelIds));
    for (const panel of projection.panels) expect(referenced.has(panel.id)).toBe(true);
  });

  it('LK3 a shared panel is included when at least one referencing Pin is visible', () => {
    const doc = generateLeakDoc();
    const shared = doc.panels.find((panel) => panel.title.startsWith('VISIBLE-PANEL-SHARED-'));
    const trueOverride = doc.panels.find((panel) =>
      panel.title.startsWith('VISIBLE-PANEL-OVERRIDE-TRUE-'),
    );
    const trueOnHiddenOnly = doc.panels.find((panel) =>
      panel.title.startsWith('HIDDEN-PANEL-TRUE-ONLY-'),
    );
    expect(shared).toBeDefined();
    expect(trueOverride).toBeDefined();
    expect(trueOnHiddenOnly).toBeDefined();
    if (
      shared === undefined ||
      trueOverride === undefined ||
      trueOnHiddenOnly === undefined
    ) {
      throw new Error('fixture panel missing');
    }

    const projection = projectPlayerView(doc);
    const panelIds = projection.panels.map((panel) => panel.id);
    expect(panelIds).toContain(shared.id);
    expect(panelIds).toContain(trueOverride.id);

    // S9: true is a no-op — it cannot widen visibility for a hidden-only panel.
    expect(panelIds).not.toContain(trueOnHiddenOnly.id);
    const serialized = JSON.stringify(projection);
    expect(serialized).toContain(shared.bodyMarkdown);
    expect(serialized).toContain(trueOverride.bodyMarkdown);
    expect(serialized).not.toContain(trueOnHiddenOnly.id);
    expect(serialized).not.toContain(trueOnHiddenOnly.title);
    expect(serialized).not.toContain(trueOnHiddenOnly.bodyMarkdown);
  });

  it('LK4 hidden Routes are excluded and visible Routes are included', () => {
    const doc = generateLeakDoc();
    const projection = projectPlayerView(doc);
    const visibleRouteIds = doc.routes.filter(isPlayerVisible).map((route) => route.id);
    expect(projection.routes.map((route) => route.id)).toEqual(visibleRouteIds);

    const serialized = JSON.stringify(projection);
    for (const route of doc.routes) {
      if (!isPlayerVisible(route)) {
        expect(serialized, route.id).not.toContain(route.id);
        expect(serialized, route.name).not.toContain(route.name);
      }
    }
  });

  it('LK5 an Event Link is included only when both endpoints are included', () => {
    const doc = generateLeakDoc();
    const expected = expectedProjection(doc);
    const projection = projectPlayerView(doc);

    expect(projection.journalLinks.length).toBeGreaterThan(0);
    expect(projection.journalLinks.map((link) => link.id)).toEqual(expected.linkIds);

    for (const link of doc.journalLinks) {
      const bothIncluded = expected.entityIds.has(link.fromId) && expected.entityIds.has(link.toId);
      expect(expected.linkIds.includes(link.id), link.label).toBe(bothIncluded);
      if (!bothIncluded) expect(JSON.stringify(projection)).not.toContain(link.label);
    }

    // Fixed fixture shape: visible→visible, visible→panel, visible→map survive.
    const labels = projection.journalLinks.map((link) => link.label);
    expect(labels.some((label) => label.startsWith('VISIBLE-LINK-PIN'))).toBe(true);
    expect(labels.some((label) => label.startsWith('VISIBLE-LINK-PANEL'))).toBe(true);
    expect(labels.some((label) => label.startsWith('VISIBLE-LINK-MAP'))).toBe(true);
  });

  it('LK6 links to unreferenced Maps and force-hidden panels are excluded; included endpoints survive', () => {
    const doc = generateLeakDoc();
    const projection = projectPlayerView(doc);
    const labels = projection.journalLinks.map((link) => link.label);

    expect(labels.some((label) => label.includes('UNREFERENCED-MAP'))).toBe(false);
    expect(labels.some((label) => label.startsWith('VISIBLE-LINK-MAP'))).toBe(true);
    expect(labels.some((label) => label.startsWith('HIDDEN-LINK-HIDDEN-TO-MAP'))).toBe(false);

    // S9: a force-hidden panel endpoint excludes the link; a true no-op endpoint survives.
    expect(labels.some((label) => label.startsWith('HIDDEN-LINK-OVERRIDE-PANEL'))).toBe(false);
    expect(labels.some((label) => label.startsWith('VISIBLE-LINK-OVERRIDE-TRUE-PANEL'))).toBe(
      true,
    );

    const unreferenced = doc.maps.find((map) => map.name.startsWith('HIDDEN-MAP-UNREFERENCED-'));
    expect(unreferenced).toBeDefined();
    if (unreferenced === undefined) throw new Error('fixture map missing');
    expect(projection.maps.some((map) => map.id === unreferenced.id)).toBe(false);
  });

  it('LK7 journalEntryIds are filtered to included entity ids (DD-1 referent open)', () => {
    const doc = generateLeakDoc();
    const expected = expectedProjection(doc);
    const projection = projectPlayerView(doc);

    const source = doc.markers.find(
      (marker) => isPlayerVisible(marker) && marker.journalEntryIds.length > 0,
    );
    expect(source).toBeDefined();
    if (source === undefined) throw new Error('fixture Pin missing');

    const projected = projection.pins.find((entry) => entry.pin.id === source.id);
    expect(projected).toBeDefined();
    if (projected === undefined) throw new Error('projected Pin missing');

    const expectedEntryIds = expected.journalEntryIds.get(source.id);
    expect(expectedEntryIds).toBeDefined();
    if (expectedEntryIds === undefined) throw new Error('expected journalEntryIds missing');

    expect(projected.pin.journalEntryIds.length).toBeLessThan(source.journalEntryIds.length);
    expect(projected.pin.journalEntryIds).toEqual(expectedEntryIds);

    // rule 4 is fail-closed: an id that is not an included entity — including an id in
    // no collection at all — never reaches the player boundary.
    for (const id of source.journalEntryIds) {
      if (!expected.entityIds.has(id)) expect(projected.pin.journalEntryIds).not.toContain(id);
    }
  });

  it('LK8 partyPosition and visited badges project unchanged', () => {
    const doc = generateLeakDoc();
    const projection = projectPlayerView(doc);

    expect(projection.partyPosition).toBe(doc.partyPosition);
    expect(projection.pins.some((entry) => entry.pin.visitedAt !== null)).toBe(true);
    expect(projection.pins.some((entry) => entry.pin.visitedAt === null)).toBe(true);
    for (const entry of projection.pins) {
      const source = doc.markers.find((marker) => marker.id === entry.pin.id);
      expect(entry.pin.visitedAt).toBe(source?.visitedAt);
    }
  });

  it('LK9 randomized adversarial sweep leaves zero hidden ids, names or bodies', () => {
    for (const doc of generateLeakDocs()) {
      expect(validateCampaignDoc(doc).kind, doc.meta.name).toBe('valid');
      const expected = expectedProjection(doc);
      const projection = projectPlayerView(doc);
      const serialized = JSON.stringify(projection);

      expect(projection.pins.map((entry) => entry.pin.id)).toEqual(expected.pinIds);
      expect(projection.routes.map((route) => route.id)).toEqual(expected.routeIds);
      expect(projection.panels.map((panel) => panel.id)).toEqual(expected.panelIds);
      for (const entry of projection.pins) {
        const source = doc.markers.find((marker) => marker.id === entry.pin.id);
        expect(source, entry.pin.id).toBeDefined();
        if (source !== undefined) {
          expect(entry.pin.panelIds).toEqual(
            source.panelIds.filter((id) => expected.panelIds.includes(id)),
          );
        }
      }
      expect(projection.maps.map((map) => map.id)).toEqual(expected.mapIds);
      expect(projection.journalLinks.map((link) => link.id)).toEqual(expected.linkIds);

      expect(projection.pins.every((entry) => isPlayerVisible(entry.pin))).toBe(true);
      expect(projection.routes.every(isPlayerVisible)).toBe(true);
      expect(serialized).toContain('VISIBLE-PIN');
      expect(serialized).toContain('VISIBLE-PANEL');
      expect(serialized).toContain('VISIBLE-ROUTE');
      expect(serialized).toContain('VISIBLE-MAP');
      expect(serialized).not.toContain('HIDDEN-');

      for (const marker of doc.markers) {
        if (!isPlayerVisible(marker)) {
          expect(serialized, marker.id).not.toContain(marker.id);
        }
      }
      for (const route of doc.routes) {
        if (!isPlayerVisible(route)) {
          expect(serialized, route.id).not.toContain(route.id);
        }
      }

      for (const panel of doc.panels) {
        if (!expected.panelIds.includes(panel.id)) {
          expect(serialized, panel.id).not.toContain(panel.id);
          expect(serialized, panel.title).not.toContain(panel.title);
          expect(serialized, panel.bodyMarkdown).not.toContain(panel.bodyMarkdown);
        }
      }

      for (const map of doc.maps) {
        if (!expected.mapIds.includes(map.id)) {
          expect(serialized, map.id).not.toContain(map.id);
        }
      }

      for (const link of doc.journalLinks) {
        if (!expected.linkIds.includes(link.id)) {
          expect(serialized, link.id).not.toContain(link.id);
        }
      }

      for (const entry of projection.pins) {
        expect(entry.pin.journalEntryIds).toEqual(expected.journalEntryIds.get(entry.pin.id));
      }
    }
  });

  it('LK10 a cache hits on document identity and recomputes for a new document', () => {
    const cache = createPlayerProjectionCache();
    const doc = generateLeakDoc();
    const first = cache.of(doc);
    expect(cache.of(doc)).toBe(first);

    const equivalent = clone(doc);
    const second = cache.of(equivalent);
    expect(second).not.toBe(first);
    expect(second).toEqual(first);
  });

  it('LK13 maps are included iff referenced by included content or the party position', () => {
    const doc = generateLeakDoc();
    const expected = expectedProjection(doc);
    const projection = projectPlayerView(doc);
    const names = projection.maps.map((map) => map.name);

    expect(projection.maps.map((map) => map.id)).toEqual(expected.mapIds);
    expect(names.some((name) => name.startsWith('VISIBLE-MAP-CURRENT-'))).toBe(true);
    expect(names.some((name) => name.startsWith('VISIBLE-MAP-ROUTE-'))).toBe(true);
    expect(names.some((name) => name.startsWith('VISIBLE-MAP-PARTY-'))).toBe(true);
    expect(names.some((name) => name.startsWith('VISIBLE-MAP-HISTORY-'))).toBe(true);
    expect(names.some((name) => name.startsWith('HIDDEN-'))).toBe(false);
    expect(projection.maps.length).toBe(doc.maps.length - 2);

    // S9: panel flags never add or remove Maps — Maps are referenced by Pins,
    // Routes and the party position, not panels.
    const overrideHidden = doc.panels.find((panel) =>
      panel.title.startsWith('HIDDEN-PANEL-OVERRIDE-FALSE-'),
    );
    expect(overrideHidden).toBeDefined();
    if (overrideHidden !== undefined) {
      const referencingPin = doc.markers.find((pin) => pin.panelIds.includes(overrideHidden.id));
      expect(referencingPin).toBeDefined();
      if (referencingPin !== undefined) {
        expect(projection.maps.some((map) => map.id === referencingPin.mapId)).toBe(true);
      }
    }

    const serialized = JSON.stringify(projection);
    for (const map of doc.maps) {
      if (!expected.mapIds.includes(map.id)) {
        expect(serialized, map.id).not.toContain(map.id);
        expect(serialized, map.name).not.toContain(map.name);
      }
    }
  });

  it('LK14 freeze depth stops at projection-owned objects', () => {
    const doc = generateLeakDoc();
    const projection = projectPlayerView(doc);

    expect(Object.isFrozen(projection)).toBe(true);
    for (const array of [
      projection.pins,
      projection.routes,
      projection.panels,
      projection.journalLinks,
      projection.maps,
    ]) {
      expect(Object.isFrozen(array)).toBe(true);
    }
    for (const entry of projection.pins) {
      const source = doc.markers.find((marker) => marker.id === entry.pin.id);
      expect(source).toBeDefined();
      if (source === undefined) throw new Error('source Pin missing');

      expect(Object.isFrozen(entry)).toBe(true);
      expect(Object.isFrozen(entry.pin)).toBe(true);
      expect(Object.isFrozen(entry.pin.journalEntryIds)).toBe(true);

      // Nested collections are copied and frozen: a player surface cannot write
      // into the live document through the shared Pin.
      expect(Object.isFrozen(entry.pin.panelIds)).toBe(true);
      expect(Object.isFrozen(entry.pin.geometry)).toBe(true);
      expect(entry.pin.panelIds).not.toBe(source.panelIds);
      expect(entry.pin.geometry).not.toBe(source.geometry);
    }

    // Deep-freezing these would freeze the live store document through shared refs.
    for (const panel of projection.panels) expect(Object.isFrozen(panel)).toBe(false);
    for (const route of projection.routes) expect(Object.isFrozen(route)).toBe(false);
    expect(Object.isFrozen(projection.partyPosition)).toBe(false);
  });

  it('LK15 caches are isolated; the module singleton hits by identity', () => {
    const firstCache = createPlayerProjectionCache();
    const secondCache = createPlayerProjectionCache();
    const docA = generateLeakDoc(21);
    const docB = generateLeakDoc(22);

    expect(firstCache.of(docA)).not.toBe(secondCache.of(docA));
    expect(getPlayerProjection(docA)).toBe(getPlayerProjection(docA));
    expect(getPlayerProjection(docA)).not.toBe(getPlayerProjection(docB));

    const isolated = createPlayerProjectionCache();
    expect(isolated.of(docA)).not.toBe(getPlayerProjection(docA));
  });
});
