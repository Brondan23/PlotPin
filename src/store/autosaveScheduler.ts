/**
 * Autosave timing (Architecture Doc §5.5, Tech Spec v1.1 §5.1).
 *
 * This module owns *when* a save runs and nothing else: debounce, single-flight,
 * re-arm after a failure, and flush-on-close. It knows no documents and no
 * storage, which is why it stays small and fully testable with fake timers.
 *
 * The saver (`campaignSaver.ts`) owns *what* is saved.
 */

/** Idle delay before an autosave runs (Tech Spec §5.1: 2 s debounce). */
export const AUTOSAVE_DEBOUNCE_MS = 2000;

/** Opaque timer handle so tests can use Node's or the DOM's timer type. */
export type TimerHandle = ReturnType<typeof setTimeout>;

export interface AutosaveSchedulerDeps {
  /** Perform one save. Rejections are handled, never propagated to the caller. */
  readonly save: () => Promise<unknown>;
  /** Debounce window; defaults to `AUTOSAVE_DEBOUNCE_MS`. */
  readonly debounceMs?: number;
  readonly setTimeout?: (handler: () => void, delayMs: number) => TimerHandle;
  readonly clearTimeout?: (handle: TimerHandle) => void;
}

export interface AutosaveScheduler {
  /** Note that state changed; (re)arms the debounce timer. */
  tick(): void;
  /**
   * Cancel any pending timer and ensure a save is not left in flight.
   *
   * Resolves `true` when a save ran (or was awaited) during the flush, so callers
   * can distinguish "already saved" from "nothing was pending" and avoid a
   * redundant second write.
   */
  flush(): Promise<boolean>;
  /** Cancel timers and stop scheduling. Safe to call during a save. */
  dispose(): void;
}

export function createAutosaveScheduler(deps: AutosaveSchedulerDeps): AutosaveScheduler {
  const debounceMs = deps.debounceMs ?? AUTOSAVE_DEBOUNCE_MS;
  const schedule = deps.setTimeout ?? ((handler, delay) => setTimeout(handler, delay));
  const cancel =
    deps.clearTimeout ??
    ((handle) => {
      clearTimeout(handle);
    });

  let timer: TimerHandle | null = null;
  let inFlight: Promise<void> | null = null;
  let rerunRequested = false;
  let disposed = false;

  function cancelTimer(): void {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
  }

  function arm(): void {
    if (disposed) return;
    cancelTimer();
    timer = schedule(() => {
      timer = null;
      void run();
    }, debounceMs);
  }

  function run(): Promise<void> {
    // Single-flight: a running save owns the pipeline, so a concurrent request
    // becomes exactly one follow-up instead of a second writer.
    if (inFlight !== null) {
      rerunRequested = true;
      return inFlight;
    }

    const attempt: Promise<void> = (async () => {
      let failed = false;
      try {
        await deps.save();
      } catch {
        // A failed save must not reject into the caller: the saver reports the
        // outcome and the UI owns the "unsaved" banner (Architecture Doc §5.5).
        failed = true;
      }
      inFlight = null;

      // Changes that arrived during the save get one follow-up attempt; a failure
      // re-arms so a transient fault retries once the window passes again.
      if (rerunRequested || failed) {
        rerunRequested = false;
        arm();
      }
    })();

    inFlight = attempt;
    return attempt;
  }

  return {
    tick() {
      arm();
    },

    async flush() {
      // Pending work is either an armed timer or a request that already fired and
      // was queued behind a running save. Both must be honoured here, otherwise the
      // newest edit is dropped on close (the save in flight serialized older state).
      let pending = timer !== null || rerunRequested;
      cancelTimer();
      rerunRequested = false;

      if (inFlight !== null) {
        await inFlight;
        // Work that arrived during the wait re-sets one of the two signals.
        pending = pending || timer !== null || rerunRequested;
      }

      if (!pending) return false;

      cancelTimer();
      rerunRequested = false;
      await run();

      // A failed save re-arms the timer; flushing means the caller has taken over,
      // so leave no timer behind.
      cancelTimer();
      rerunRequested = false;
      return true;
    },

    dispose() {
      disposed = true;
      rerunRequested = false;
      cancelTimer();
    },
  };
}
