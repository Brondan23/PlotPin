import { describe, expect, it } from 'vitest';
import { checkReferentialIntegrity, validateAgainstSchema } from '../../src/domain/schema.js';
import {
  LEAK_CORPUS_SIZE,
  LEAK_DEFAULT_SEED,
  generateLeakDoc,
  generateLeakDocs,
  generateLeakManifest,
  serializeLeakDoc,
} from './leakCases.js';
import { must, sha256, toJson } from './shared.js';

describe('F-leak packaged adversarial fixture (pp-00016)', () => {
  it('is deterministic: same seed regenerates byte-identical output', () => {
    expect(serializeLeakDoc(generateLeakDoc(LEAK_DEFAULT_SEED))).toBe(
      serializeLeakDoc(generateLeakDoc(LEAK_DEFAULT_SEED)),
    );
  });

  it('produces different output for a different seed', () => {
    expect(serializeLeakDoc(generateLeakDoc(LEAK_DEFAULT_SEED))).not.toBe(
      serializeLeakDoc(generateLeakDoc(LEAK_DEFAULT_SEED + 1)),
    );
  });

  it('generates the full seeded corpus deterministically', () => {
    const first = generateLeakDocs().map(serializeLeakDoc);
    const second = generateLeakDocs().map(serializeLeakDoc);
    expect(first).toHaveLength(LEAK_CORPUS_SIZE);
    expect(first).toEqual(second);
    expect(new Set(first).size).toBe(LEAK_CORPUS_SIZE);
  });

  it('manifest enumerates every corpus document with the matching content hash', () => {
    const manifest = generateLeakManifest();
    expect(manifest).toHaveLength(LEAK_CORPUS_SIZE);
    expect(manifest).toEqual(generateLeakManifest());
    for (const entry of manifest) {
      expect(entry.seed).toBe(LEAK_DEFAULT_SEED + entry.index);
      const doc = generateLeakDoc(entry.seed);
      expect(entry.name).toBe(doc.meta.name);
      expect(entry.sha256).toBe(sha256(serializeLeakDoc(doc)));
    }
  });

  it('every generated F-leak document is schema-valid and integrity-clean by construction', () => {
    for (const doc of generateLeakDocs()) {
      expect(validateAgainstSchema(toJson(doc)), doc.meta.name).toEqual([]);
      expect(checkReferentialIntegrity(doc), doc.meta.name).toEqual([]);
    }
  });

  it('rejects a schema-invalid F-leak variant by design (negative control)', () => {
    const invalid = toJson(generateLeakDoc()) as Record<string, unknown>;
    invalid['schemaVersion'] = 2;
    expect(validateAgainstSchema(invalid).length).toBeGreaterThan(0);
  });

  it('carries a GM-only panel linked from a visible Pin as an excluded endpoint', () => {
    const doc = generateLeakDoc();
    const hiddenPanel = must(
      doc.panels.find((panel) => panel.title.startsWith('HIDDEN-PANEL-GM-')),
      'GM-only panel',
    );
    const visiblePin = must(
      doc.markers.find((marker) => marker.name.startsWith('VISIBLE-PIN-CURRENT-')),
      'visible Pin',
    );
    const link = doc.journalLinks.find(
      (candidate) => candidate.fromId === visiblePin.id && candidate.toId === hiddenPanel.id,
    );
    expect(link?.label).toMatch(/^HIDDEN-LINK-GM-PANEL-/);
  });
});
