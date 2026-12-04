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

/** Whether one save attempt succeeded; `flush()` uses it to decide on a retry. */
interface SaveResult {
  readonly ok: boolean;
}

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
   * Cancel any pending timer and save everything that is pending.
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
  let inFlight: Promise<SaveResult> | null = null;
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

  function run(): Promise<SaveResult> {
    // Single-flight: a running save owns the pipeline, so a concurrent request
    // becomes exactly one follow-up instead of a second writer.
    if (inFlight !== null) {
      rerunRequested = true;
      return inFlight;
    }

    const attempt: Promise<SaveResult> = (async () => {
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
      return { ok: !failed };
    })();

    inFlight = attempt;
    return attempt;
  }

  return {
    tick() {
      arm();
    },

    async flush() {
      let ran = false;

      for (;;) {
        // A save already running owns the writer. Wait for it, then look at the
        // pending signals again: an edit may have arrived while it ran.
        if (inFlight !== null) {
          const result = await inFlight;
          ran = true;
          if (!result.ok) {
            // A failing disk must not spin here; the re-armed timer owns the retry.
            cancelTimer();
            rerunRequested = false;
            return true;
          }
          continue;
        }

        // Pending work is either an armed timer or a request that already fired and
        // was queued behind a running save. Both must be honoured here, otherwise the
        // newest edit is dropped on close (the save in flight serialized older state).
        const pending = timer !== null || rerunRequested;
        cancelTimer();
        rerunRequested = false;
        if (!pending) return ran;

        const result = await run();
        ran = true;
        if (!result.ok) {
          cancelTimer();
          rerunRequested = false;
          return true;
        }
        // Loop once more: an edit that landed during this save re-armed the timer,
        // and the close path must not drop it.
      }
    },

    dispose() {
      disposed = true;
      rerunRequested = false;
      cancelTimer();
    },
  };
}
