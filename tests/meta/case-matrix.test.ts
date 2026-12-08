/**
 * Traceability guard MT1 (docs/design/persistence-testing.md).
 *
 * The matrix is only a review artifact if it stays true. This test fails when a
 * documented case has no test, or when a test carries an id the matrix does not
 * describe — so "every case has a test" survives the PR that introduced it.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const MATRIX_DOC = join(REPO_ROOT, 'docs/design/persistence-testing.md');
const RUST_ROOT = join(REPO_ROOT, 'src-tauri/core/src');
const TS_ROOT = join(REPO_ROOT, 'tests');

const MATRIX_ROW = /^\|\s*([A-Z]{2}\d{1,3})\s*\|/;
const RUST_TEST = /\bfn\s+([a-z]{2}\d{1,3})_/;
const TS_TEST = /\b(?:it|test)(?:\.\w+)?\(\s*['"`]([A-Z]{2}\d{1,3})\b/;
function filesUnder(root: string, extension: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root)) {
    const path = join(root, entry);
    if (statSync(path).isDirectory()) {
      found.push(...filesUnder(path, extension));
    } else if (path.endsWith(extension)) {
      found.push(path);
    }
  }
  return found;
}

function documentedIds(): string[] {
  return readFileSync(MATRIX_DOC, 'utf8')
    .split('\n')
    .map((line) => MATRIX_ROW.exec(line)?.[1])
    .filter((id): id is string => id !== undefined);
}

interface TestId {
  readonly id: string;
  readonly file: string;
}

function testIds(): TestId[] {
  const ids: TestId[] = [];

  for (const file of filesUnder(RUST_ROOT, '.rs')) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const match = RUST_TEST.exec(line);
      if (match?.[1] !== undefined) {
        ids.push({ id: match[1].toUpperCase(), file: relative(REPO_ROOT, file) });
      }
    }
  }

  for (const file of [...filesUnder(TS_ROOT, '.ts'), ...filesUnder(TS_ROOT, '.tsx')]) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const match = TS_TEST.exec(line);
      if (match?.[1] !== undefined) {
        ids.push({ id: match[1], file: relative(REPO_ROOT, file) });
      }
    }
  }

  return ids;
}

describe('persistence case matrix', () => {
  it('MT1 every documented case has a test and every test id is documented', () => {
    const documented = documentedIds();
    const tests = testIds();
    const tested = new Set(tests.map((entry) => entry.id));
    const documentedSet = new Set(documented);

    const missing = [...documentedSet].filter((id) => !tested.has(id)).sort();
    const undocumented = [...tested].filter((id) => !documentedSet.has(id)).sort();
    const duplicated = documented.filter((id, index) => documented.indexOf(id) !== index);

    expect(missing, 'documented cases with no test').toEqual([]);
    expect(undocumented, 'tests with an id missing from the matrix').toEqual([]);
    expect(duplicated, 'case ids listed twice in the matrix').toEqual([]);
  });

  it('MT1 the matrix is not empty', () => {
    expect(documentedIds().length).toBeGreaterThan(100);
  });
});
