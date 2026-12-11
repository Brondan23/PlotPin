/**
 * Player-boundary lint cases LK12/LK16 (docs/design/leak-testing.md).
 *
 * Two layers:
 * 1. `Linter#verify` proves the rule itself reports the covered bypass shapes
 *    (static banned names on any object; dynamic/reflective and whole-state
 *    acquisition shapes on store-derived expressions) and leaves legal reads —
 *    including ordinary local indexed/reflective code — alone.
 * 2. `ESLint#calculateConfigForFile` proves the rule is wired for every player-named
 *    module (including viewport overlays and capitalised directory trees) and
 *    disabled elsewhere. `npm run lint` then makes the promise CI-enforced; a
 *    deliberate violation in a player module fails the build.
 *
 * Filename-based enforcement has a known limit (a Player surface named otherwise is
 * not matched; a GM-selector indirection is not visible to a per-file rule). See
 * docs/design/leak-testing.md §3; pp-00028 adds the poisoned-store mount test.
 */
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import plotpinRules from '../../tools/eslint-rules/index.js';

const RULE_ID = 'plotpin/no-gm-store-read';
// No rule options: the banned-slice list has one source (the rule default).
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

const linter = new Linter();

function verify(code: string): Linter.LintMessage[] {
  return linter.verify(code, {
    languageOptions: {
      parser: tseslint.parser,
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    plugins: { plotpin: plotpinRules },
    rules: { [RULE_ID]: 'error' },
  });
}

async function configuredSeverity(eslint: ESLint, filePath: string): Promise<number | undefined> {
  // ESLint types `calculateConfigForFile` as `any`; narrow it explicitly (zero-any rule).
  const config = (await eslint.calculateConfigForFile(filePath)) as unknown;
  if (typeof config !== 'object' || config === null) return undefined;
  const rules = (config as { rules?: unknown }).rules;
  if (typeof rules !== 'object' || rules === null) return undefined;
  const entry = (rules as Record<string, unknown>)[RULE_ID];

  if (typeof entry === 'number') return entry;
  if (typeof entry === 'string') return Number(entry);
  if (Array.isArray(entry)) {
    const level = (entry as unknown[])[0];
    if (typeof level === 'number' || typeof level === 'string') return Number(level);
  }
  return undefined;
}

/** Paths under `root` whose basename or directory contains "player"/"Player". */
function playerNamedFiles(root: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root)) {
    const path = join(root, entry);
    if (statSync(path).isDirectory()) {
      found.push(...playerNamedFiles(path));
    } else if (/\.(?:ts|tsx)$/.test(entry)) {
      const relativePath = relative(REPO_ROOT, path).split('\\').join('/');
      if (relativePath.split('/').some((segment) => segment.includes('player') || segment.includes('Player'))) {
        found.push(relativePath);
      }
    }
  }
  return found;
}

describe('player boundary lint rule', () => {
  it('LK12 player module store reads fail lint; GM-only reads pass', async () => {
    const invalid: ReadonlyArray<readonly [code: string, messageIds: readonly string[]]> = [
      ['store.campaign.markers;', ['gmRead']],
      ['useAppStore((state) => state.campaign);', ['gmRead']],
      ['const { campaign } = useAppStore();', ['gmDestructure', 'gmReflective']],
      ['const { campaign: currentCampaign } = useAppStore();', ['gmDestructure', 'gmReflective']],
      ['store.deletionSession.doc;', ['gmRead']],
      ['const { undo } = useAppStore();', ['gmDestructure', 'gmReflective']],
      ['store.undo.past;', ['gmRead']],
      ["store['campaign'];", ['gmRead']],
      ["state?.['deletionSession'];", ['gmRead']],
      ['store[`campaign`];', ['gmRead']],
      ["store['cam' + 'paign'];", ['gmRead']],
      ["store['campaign' as keyof AppState];", ['gmRead']],
      ['store[key];', ['gmDynamicRead']],
      ["const { ['cam' + 'paign']: c } = useAppStore();", ['gmDestructure', 'gmReflective']],
      ['const { [key]: value } = useAppStore();', ['gmDynamicDestructure', 'gmReflective']],
      ['const { campaign: [, ...rest] } = useAppStore();', ['gmDestructure', 'gmReflective']],
      ['const all = useAppStore();', ['gmReflective']],
      ['const all = useAppStore((state) => state);', ['gmReflective']],
      ['const { ui, status } = useAppStore();', ['gmReflective']],
      ['const { ...all } = useAppStore();', ['gmReflective', 'gmReflective']],
      ['const { getState } = useAppStore; getState();', ['gmReflective']],
      ['useAppStore((state) => state[key]);', ['gmDynamicRead']],
      ['const all = useAppStore.getState(); all[key];', ['gmReflective', 'gmDynamicRead']],
      [
        'const all = useAppStore.getState(); Object.entries(all);',
        ['gmReflective', 'gmReflective'],
      ],
      ['const { [key]: value } = useAppStore.getState();', ['gmDynamicDestructure', 'gmReflective']],
      ['const alias = useAppStore; alias.getState();', ['gmReflective']],
      ['const copy = { ...useAppStore.getState() };', ['gmReflective', 'gmReflective']],
      ['JSON.stringify(useAppStore.getState());', ['gmReflective', 'gmReflective']],
      ["Reflect.get(useAppStore.getState(), 'campaign');", ['gmReflective', 'gmReflective']],
      ["Reflect['get'](state, 'campaign');", ['gmReflective']],
      ['Object.entries(useAppStore.getState());', ['gmReflective', 'gmReflective']],
      ['useAppStore.getState().campaign;', ['gmRead', 'gmReflective']],
      ['useAppStore?.getState();', ['gmReflective']],
      ['useAppStore.getState;', ['gmReflective']],
      ['useAppStore.subscribe((state) => state);', ['gmReflective']],
      ['Object.assign({}, useAppStore.getState());', ['gmReflective', 'gmReflective']],
      ['structuredClone(useAppStore.getState());', ['gmReflective', 'gmReflective']],
    ];

    for (const [code, messageIds] of invalid) {
      const messages = verify(code);
      expect(messages.map((message) => message.messageId), code).toEqual(messageIds);
      expect(
        messages.every((message) => message.ruleId === RULE_ID),
        code,
      ).toBe(true);
      expect(messages[0]?.message, code).toContain('INV-5');
      expect(messages[0]?.message, code).toContain('projectPlayerView');
    }

    const valid = [
      'store.ui.selection;',
      'store.status.dirty;',
      'doc.markers;',
      'const ui = useAppStore((state) => state.ui);',
      'const rows = [1, 2, 3]; rows[0]; rows[i];',
      'route.points[i];',
      'Object.values(localMap);',
      'Object.keys(localMap);',
      'Object.assign({}, defaults, props);',
      'structuredClone(localMap);',
      'JSON.stringify(localMap);',
      'const copy = { ...projection }; copy[key];',
      'const { [key]: value } = local;',
      'this.setState(next);',
      'items.at(index);',
    ];
    for (const code of valid) expect(verify(code), code).toEqual([]);

    const eslint = new ESLint({ cwd: REPO_ROOT });
    expect(await configuredSeverity(eslint, 'src/ui/PlayerFrame.tsx'), 'PlayerFrame').toBe(2);
    expect(await configuredSeverity(eslint, 'src/ui/player/Panel.tsx'), 'ui/player').toBe(2);
  });

  it('LK16 the lint glob covers player-named viewport overlays and spares GM modules', async () => {
    const eslint = new ESLint({ cwd: REPO_ROOT });

    expect(
      await configuredSeverity(eslint, 'src/viewport/player/RouteOverlay.ts'),
      'viewport/player',
    ).toBe(2);
    expect(
      await configuredSeverity(eslint, 'src/viewport/PlayerOverlay.ts'),
      'player-named viewport file',
    ).toBe(2);
    expect(
      await configuredSeverity(eslint, 'src/ui/Player/Frame.tsx'),
      'capitalised player directory',
    ).toBe(2);
    expect(
      await configuredSeverity(eslint, 'src/viewport/Player/Canvas.ts'),
      'capitalised viewport directory',
    ).toBe(2);

    expect(await configuredSeverity(eslint, 'src/ui/App.tsx'), 'App').toBeUndefined();
    expect(await configuredSeverity(eslint, 'src/ui/GmPanel.tsx'), 'GmPanel').toBeUndefined();

    // Every real player-named module under src/ is covered (the projection module
    // itself is player-named; it reads the document, never the store).
    const realPlayerFiles = playerNamedFiles(join(REPO_ROOT, 'src'));
    expect(realPlayerFiles.length).toBeGreaterThan(0);
    for (const filePath of realPlayerFiles) {
      expect(await configuredSeverity(eslint, filePath), filePath).toBe(2);
    }
  });
});
