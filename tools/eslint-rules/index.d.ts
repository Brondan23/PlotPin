import type { Rule } from 'eslint';

declare const plugin: {
  readonly rules: {
    readonly 'no-gm-store-read': Rule.RuleModule;
  };
};

export default plugin;
