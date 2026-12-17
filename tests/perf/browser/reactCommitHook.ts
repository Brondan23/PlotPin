/**
 * Counts React commits in the production bundle (pp-00049).
 *
 * React's `<Profiler>` callbacks are not invoked by production builds, so they cannot
 * prove "zero reconciliation during pan and zoom" on the artifact we ship. React DOM
 * reports every commit to a DevTools-style global hook when one is present, in
 * development and production alike. This module installs that hook.
 *
 * It must be imported before `react-dom` so the hook is in place when React DOM
 * initialises; `benchPage.tsx` imports it first for that reason.
 */

/** Commits observed since the page loaded, across every React root. */
export const reactCommits = { count: 0 };

const devToolsHook = {
  isDisabled: false,
  supportsFiber: true,
  renderers: new Map<number, unknown>(),
  inject(): number {
    return 1;
  },
  onCommitFiberRoot(): void {
    reactCommits.count += 1;
  },
  onCommitFiberUnmount(): void {
    return undefined;
  },
  onPostCommitFiberRoot(): void {
    return undefined;
  },
  checkDCE(): void {
    return undefined;
  },
};

Object.defineProperty(globalThis, '__REACT_DEVTOOLS_GLOBAL_HOOK__', {
  value: devToolsHook,
  configurable: true,
});
