import { defineConfig } from 'vitest/config';

/**
 * Process-level persistence E2E (issue pp-00012).
 *
 * Separate from the default suite because these cases spawn the real Rust core
 * binary: they need `npm run build:probe` first and are slower. CI runs them in the
 * same `gates` job so INV-1 is gated on every push.
 */
export default defineConfig({
  test: {
    include: ['tests/e2e/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 60_000,
    // The crash matrix measures real processes; running files serially keeps the
    // timing meaningful and the temp dirs unambiguous.
    fileParallelism: false,
  },
});
