/**
 * pp-00002 contract tests: the disposable prototype stays quarantined
 * and its archived G4 report stays internally consistent.
 *
 * These tests never launch a browser — they assert the static
 * contract (files, hooks, no production imports) and validate the
 * committed report in docs/spike/ against the pp-00001 protocol.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { G4_P95_BUDGET_MS, INTERACTION_CLASSES, assertProtocol } from './harness.js';
import type { G4Report } from './harness.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const protoDir = join(root, 'spike/leaflet-prototype');

function read(rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

describe('pp-00002 prototype quarantine', () => {
  it('prototype lives in its own directory with its own package.json', () => {
    expect(existsSync(join(protoDir, 'package.json'))).toBe(true);
    expect(existsSync(join(protoDir, 'index.html'))).toBe(true);
    expect(existsSync(join(protoDir, 'prototype.js'))).toBe(true);
    expect(existsSync(join(protoDir, 'measure-g4.mjs'))).toBe(true);
    const pkg = JSON.parse(read('spike/leaflet-prototype/package.json')) as {
      private?: boolean;
      scripts?: Record<string, string>;
    };
    expect(pkg.private).toBe(true);
    // Leaflet is a production dependency since the Viewport Seam (pp-00044); the
    // spike's browser automation stays spike-local.
    expect(read('package.json')).not.toContain('"playwright"');
  });

  it('prototype uses CRS.Simple, full raster, and canvas Pins — no network, no tiling', () => {
    const proto = read('spike/leaflet-prototype/prototype.js');
    const html = read('spike/leaflet-prototype/index.html');
    expect(proto).toContain('L.CRS.Simple');
    expect(proto).toContain('L.imageOverlay');
    expect(proto).toContain('L.canvas');
    expect(proto).toContain('8000');
    expect(proto).toContain('6000');
    expect(proto).not.toMatch(/L\.tileLayer|GridLayer/);
    // Vendored locally: no CDN / remote script or style references.
    expect(html).not.toMatch(/https?:\/\//);
    expect(proto).not.toMatch(/https?:\/\//);
  });

  it('exposes explicit timing hooks for every harness interaction class', () => {
    const proto = read('spike/leaflet-prototype/prototype.js');
    expect(proto).toContain('window.__G4_PROTO__');
    expect(proto).toContain('measureSample');
    for (const cls of INTERACTION_CLASSES) {
      expect(proto, `missing measurer for ${cls}`).toContain(cls);
      expect(proto).toContain('requestAnimationFrame');
    }
  });

  it('nothing in production code imports the spike, and the spike imports no production code', () => {
    const srcFiles: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) srcFiles.push(full);
      }
    };
    walk(join(root, 'src'));
    for (const file of srcFiles) {
      expect(readFileSync(file, 'utf8'), `${file} imports spike`).not.toContain('spike/');
    }
    const measure = read('spike/leaflet-prototype/measure-g4.mjs');
    // The sampler imports the pp-00001 harness *types/protocol* only
    // (tests/perf/harness.ts) — never src/ runtime production code.
    expect(measure).toContain('tests/perf/harness.ts');
    expect(measure).not.toMatch(/from ['"]\.\.\/\.\.\/src\//);
  });
});

describe('pp-00002 archived G4 report (docs/spike/)', () => {
  const report = JSON.parse(read('docs/spike/g4-report.json')) as G4Report;

  it('covers every interaction class under a valid thermal-drift protocol', () => {
    expect(() => {
      assertProtocol(report.protocol);
    }).not.toThrow();
    expect(report.fixtureId).toMatch(/^F2-seed\d+-[a-f0-9]{12}$/);
    expect(report.hardwareNote).toContain('leaflet=');
    expect(report.hardwareNote).toContain('chromium/');
    for (const cls of INTERACTION_CLASSES) {
      const summary = report.results[cls];
      expect(summary.interactionClass).toBe(cls);
      expect(summary.count).toBe(report.protocol.interleavedPasses * report.protocol.samplesPerPass);
      expect(summary.p50).toBeLessThanOrEqual(summary.p95);
      expect(summary.p95).toBeLessThanOrEqual(summary.max);
    }
  });

  it('verdict is consistent with the p95 budget (green iff all classes pass)', () => {
    const allUnder = INTERACTION_CLASSES.every(
      (cls) => report.results[cls].p95 < G4_P95_BUDGET_MS,
    );
    expect(report.pass).toBe(allUnder);
    const human = read('docs/spike/G4-REPORT.md');
    expect(human).toContain(report.pass ? 'Verdict: GREEN' : 'Verdict: RED');
    expect(human).toContain(report.fixtureId);
    for (const cls of INTERACTION_CLASSES) {
      expect(human, `human report missing class ${cls}`).toContain(cls);
    }
  });
});
