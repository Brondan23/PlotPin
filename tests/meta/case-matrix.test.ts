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
const RUST_ROOT = join(REPO_ROOT, 'src-tauri/core/src');
const TS_ROOT = join(REPO_ROOT, 'tests');

interface MatrixDoc {
  readonly path: string;
  readonly label: string;
  /** Exclusive lower bound on the number of documented ids. */
  readonly minimum: number;
}

const LEAK_MATRIX = join(REPO_ROOT, 'docs/design/leak-testing.md');

/**
 * Exclusive population floor for the leak matrix, derived from the range the
 * matrix itself declares (`LK1–LK16` in docs/design/leak-testing.md §3) so the
 * bound tracks the document instead of duplicating a magic number: deleting a
 * case row together with its test drops the count to the floor and fails MT2.
 */
function leakMatrixFloor(): number {
  const range = /LK1\s*[–-]\s*LK(\d+)/.exec(readFileSync(LEAK_MATRIX, 'utf8'));
  if (range?.[1] === undefined) {
    throw new Error('leak matrix must declare its LK1–LKn range');
  }
  return Number(range[1]) - 1;
}

/** Every traceability matrix MT1 guards. Add a row here when a new matrix lands. */
const MATRIX_DOCS: readonly MatrixDoc[] = [
  {
    path: join(REPO_ROOT, 'docs/design/persistence-testing.md'),
    label: 'persistence',
    minimum: 100,
  },
  {
    path: LEAK_MATRIX,
    label: 'leak',
    minimum: leakMatrixFloor(),
  },
  {
    // 152 documented rows for the Viewport Seam, the frozen Pin renderer and the
    // F2 frame-path proof (pp-00044, pp-00046, pp-00047, pp-00048, pp-00049, pp-00020).
    // The floor below is deliberately one lower than the current count, so deleting a
    // case row without its test fails MT2.
    path: join(REPO_ROOT, 'docs/design/viewport-testing.md'),
    label: 'viewport',
    minimum: 151,
  },
];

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

function documentedIds(matrixPath: string): string[] {
  return readFileSync(matrixPath, 'utf8')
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

describe('case matrices', () => {
  it('MT1 every documented case has a test and every test id is documented', () => {
    const documented = MATRIX_DOCS.flatMap((matrix) => documentedIds(matrix.path));
    const tests = testIds();
    const tested = new Set(tests.map((entry) => entry.id));
    const documentedSet = new Set(documented);

    const missing = [...documentedSet].filter((id) => !tested.has(id)).sort();
    const undocumented = [...tested].filter((id) => !documentedSet.has(id)).sort();

    expect(missing, 'documented cases with no test').toEqual([]);
    expect(undocumented, 'tests with an id missing from the matrix').toEqual([]);

    const duplicateTests = tests.filter(
      (entry, index) => tests.findIndex((other) => other.id === entry.id) !== index,
    );
    expect(
      duplicateTests.map((entry) => `${entry.id} (${entry.file})`),
      'test ids used more than once',
    ).toEqual([]);
  });

  it('MT2 every matrix is populated and no case id appears in more than one matrix', () => {
    const all: string[] = [];
    for (const matrix of MATRIX_DOCS) {
      const ids = documentedIds(matrix.path);
      expect(ids.length, matrix.label).toBeGreaterThan(matrix.minimum);
      all.push(...ids);
    }
    const duplicated = all.filter((id, index) => all.indexOf(id) !== index);
    expect(duplicated, 'case ids listed more than once').toEqual([]);
  });
});
