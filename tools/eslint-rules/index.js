/**
 * Local PlotPin ESLint plugin (pp-00015).
 *
 * Kept as a real plugin rather than a `no-restricted-syntax` selector so the rule
 * can be unit-tested with ESLint's `Linter` and wired by name in the config.
 */
import noGmStoreRead from './no-gm-store-read.js';

const plugin = {
  rules: {
    'no-gm-store-read': noGmStoreRead,
  },
};

export default plugin;
