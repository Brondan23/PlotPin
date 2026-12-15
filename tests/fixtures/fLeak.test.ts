import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkReferentialIntegrity, validateAgainstSchema } from '../../src/domain/schema.js';
import { writeLeakCorpus } from './generateFLeak.js';
import {
  LEAK_CORPUS_SIZE,
  LEAK_DEFAULT_SEED,
  generateLeakDoc,
  generateLeakDocs,
  generateLeakManifest,
  serializeLeakDoc,
  serializeLeakManifest,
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
    expect(manifest.fixture).toBe('F-leak');
    expect(manifest.seed).toBe(LEAK_DEFAULT_SEED);
    expect(manifest.count).toBe(LEAK_CORPUS_SIZE);
    expect(manifest.documents).toHaveLength(LEAK_CORPUS_SIZE);
    expect(serializeLeakManifest(manifest)).toBe(
      serializeLeakManifest(generateLeakManifest()),
    );
    expect(new Set(manifest.documents.map((entry) => entry.file)).size).toBe(LEAK_CORPUS_SIZE);
    for (const entry of manifest.documents) {
      expect(entry.seed).toBe(LEAK_DEFAULT_SEED + entry.index);
      const doc = generateLeakDoc(entry.seed);
      expect(entry.name).toBe(doc.meta.name);
      expect(entry.sha256).toBe(sha256(serializeLeakDoc(doc)));
    }
  });

  it('CLI corpus writer emits all documents plus the manifest byte-identically', () => {
    const root = mkdtempSync(join(tmpdir(), 'plotpin-fleak-'));
    try {
      const first = join(root, 'first');
      const second = join(root, 'second');
      writeLeakCorpus(first, LEAK_DEFAULT_SEED);
      writeFileSync(join(first, 'document-99.campaign.json'), 'stale', 'utf8');
      writeLeakCorpus(first, LEAK_DEFAULT_SEED);
      writeLeakCorpus(second, LEAK_DEFAULT_SEED);
      const files = readdirSync(first).sort();
      expect(files).toHaveLength(LEAK_CORPUS_SIZE + 1);
      expect(files).toContain('manifest.json');
      expect(readdirSync(second).sort()).toEqual(files);
      for (const file of files) {
        expect(readFileSync(join(first, file), 'utf8')).toBe(
          readFileSync(join(second, file), 'utf8'),
        );
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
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
