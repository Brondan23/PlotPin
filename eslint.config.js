import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig([
  // spike/** is the quarantined disposable prototype (pp-00002) — outside
  // production lint/typecheck by design; its contract is tested in
  // tests/perf/prototype.test.ts instead.
  { ignores: ['dist/**', 'build/**', 'src-tauri/target/**', 'playwright-report/**', 'spike/**'] },
  // Typed rules need parserOptions.projectService; scope them to TS files
  // only so JS/CJS config files (.dependency-cruiser.cjs, eslint.config.js)
  // are not type-checked (pre-existing config had no project wiring).
  ...tseslint.configs.strictTypeChecked.map((config) => ({
    ...config,
    files: ['**/*.ts', '**/*.tsx'],
  })),
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['src/domain/**/*.ts', 'src/storage/**/*.ts', 'src/viewport/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
    },
  },
  {
    // Zero-network compliance: Tech Spec §2 + Architecture Doc §6.
    // Any runtime network import fails the build.
    files: ['src/**/*.{ts,tsx}', 'src-tauri/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'node:http', message: 'PlotPin is zero-network: no runtime network imports.' },
            { name: 'node:https', message: 'PlotPin is zero-network: no runtime network imports.' },
            { name: 'node:net', message: 'PlotPin is zero-network: no runtime network imports.' },
            { name: 'node:dgram', message: 'PlotPin is zero-network: no runtime network imports.' },
          ],
          patterns: [
            { group: ['node-fetch*', 'axios', 'ws', 'socket.io*'], message: 'PlotPin is zero-network: no HTTP/socket clients.' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'PlotPin is zero-network: fetch is forbidden in src/.' },
        { name: 'WebSocket', message: 'PlotPin is zero-network: WebSocket is forbidden in src/.' },
        { name: 'XMLHttpRequest', message: 'PlotPin is zero-network: XHR is forbidden in src/.' },
      ],
    },
  },
  {
    // All mutations flow through domain commands (AGENTS.md).
    files: ['src/ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='setState']",
          message: 'Mutate via dispatch(command) in src/domain/ — no direct store mutation from components.',
        },
      ],
    },
  },
  {
    // Player Mode boundary INV-5: Player components never read the GM store directly.
    files: ['src/ui/**/*[Pp]layer*.{ts,tsx}', 'src/ui/**/player/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.name='store'][property.name='campaign']",
          message: 'INV-5: Player Mode renders only from PlayerProjection — never read store.campaign directly.',
        },
      ],
    },
  },
]);
