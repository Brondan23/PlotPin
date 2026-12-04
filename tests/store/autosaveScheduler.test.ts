/**
 * Autosave scheduler cases AS1–AS14 (docs/design/persistence-testing.md).
 *
 * Timing is asserted with fake timers, so the suite is deterministic: no test
 * waits on a wall clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTOSAVE_DEBOUNCE_MS,
  createAutosaveScheduler,
} from '../../src/store/autosaveScheduler.js';

const DEBOUNCE = AUTOSAVE_DEBOUNCE_MS;

function setup() {
  const save = vi.fn().mockResolvedValue(undefined);
  const scheduler = createAutosaveScheduler({ save });
  return { save, scheduler };
}

/** Let queued microtasks (the save promise chain) settle. */
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('autosaveScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('AS1 does not save before the debounce window', () => {
    const { save, scheduler } = setup();
    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE - 1);
    expect(save).not.toHaveBeenCalled();
  });

  it('AS2 saves exactly once at the debounce boundary', async () => {
    const { save, scheduler } = setup();
    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('AS3 a tick just before the boundary re-arms the timer', async () => {
    const { save, scheduler } = setup();
    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE - 1);
    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE - 1);
    await settle();
    expect(save).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('AS4 ten rapid ticks produce one save', async () => {
    const { save, scheduler } = setup();
    for (let index = 0; index < 10; index += 1) {
      scheduler.tick();
      vi.advanceTimersByTime(100);
    }
    vi.advanceTimersByTime(DEBOUNCE);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('AS5 a failed save re-arms the timer', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('disk gone')).mockResolvedValue(undefined);
    const scheduler = createAutosaveScheduler({ save });

    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(DEBOUNCE);
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('AS6 a tick during an in-flight save produces exactly one follow-up save', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const scheduler = createAutosaveScheduler({ save });

    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);
    // The save promise is still unresolved here (only its call was recorded).
    scheduler.tick();
    await settle();
    expect(save).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(DEBOUNCE);
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('AS7 two ticks during an in-flight save coalesce into one follow-up', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const scheduler = createAutosaveScheduler({ save });

    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);
    scheduler.tick();
    scheduler.tick();
    await settle();

    vi.advanceTimersByTime(DEBOUNCE);
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('AS8 flush cancels the timer and awaits the in-flight save', async () => {
    let resolveSave: (value?: unknown) => void = () => undefined;
    const save = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const scheduler = createAutosaveScheduler({ save });

    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);
    expect(save).toHaveBeenCalledTimes(1);

    let flushed: boolean | null = null;
    const flush = scheduler.flush().then((value) => {
      flushed = value;
    });
    await settle();
    expect(flushed).toBeNull();

    resolveSave();
    await flush;
    // It awaited a real save, so the caller must not start a second write.
    expect(flushed).toBe(true);
  });

  it('AS9 flush with nothing pending does not save', async () => {
    const { save, scheduler } = setup();
    expect(await scheduler.flush()).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it('AS10 dispose cancels the timer so no save follows', async () => {
    const { save, scheduler } = setup();
    scheduler.tick();
    scheduler.dispose();
    vi.advanceTimersByTime(DEBOUNCE * 3);
    await settle();
    expect(save).not.toHaveBeenCalled();
  });

  it('AS11 dispose during an in-flight save does not throw and schedules nothing', async () => {
    let resolveSave: (value?: unknown) => void = () => undefined;
    const save = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const scheduler = createAutosaveScheduler({ save });

    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);
    scheduler.tick();
    scheduler.dispose();

    resolveSave();
    await settle();
    vi.advanceTimersByTime(DEBOUNCE * 3);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('AS12 a rejecting save is handled and the scheduler stays usable', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('nope')).mockResolvedValue(undefined);
    const scheduler = createAutosaveScheduler({ save });

    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);
    await settle();

    vi.advanceTimersByTime(DEBOUNCE);
    await settle();
    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);
    await settle();
    expect(save.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('AS13 the default debounce is 2000 ms', () => {
    expect(AUTOSAVE_DEBOUNCE_MS).toBe(2000);
  });

  it('AS15 flush with an armed timer during an in-flight save runs the pending save', async () => {
    const resolvers: Array<(value?: unknown) => void> = [];
    const save = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const scheduler = createAutosaveScheduler({ save });

    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);
    expect(save).toHaveBeenCalledTimes(1);

    // The first save is still running when a new change arms the timer again.
    scheduler.tick();
    const flush = scheduler.flush();

    resolvers[0]?.();
    await settle();
    expect(save).toHaveBeenCalledTimes(2);

    resolvers[1]?.();
    await flush;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('AS16 flush honours a request that fired and queued behind an in-flight save', async () => {
    const resolvers: Array<(value?: unknown) => void> = [];
    const save = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const scheduler = createAutosaveScheduler({ save });

    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);
    expect(save).toHaveBeenCalledTimes(1);

    // The next tick's timer *fires* while the first save is still running, so the
    // request is queued behind it instead of leaving an armed timer.
    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);
    expect(save).toHaveBeenCalledTimes(1);

    const flush = scheduler.flush();
    resolvers[0]?.();
    await settle();
    expect(save).toHaveBeenCalledTimes(2);

    resolvers[1]?.();
    await flush;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('AS17 an edit that lands during the flush save is still written', async () => {
    const resolvers: Array<(value?: unknown) => void> = [];
    const save = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const scheduler = createAutosaveScheduler({ save });

    scheduler.tick();
    const flush = scheduler.flush();
    expect(save).toHaveBeenCalledTimes(1);

    // The user types while the flush's own save is running.
    scheduler.tick();
    vi.advanceTimersByTime(DEBOUNCE);

    resolvers[0]?.();
    await settle();
    expect(save).toHaveBeenCalledTimes(2);

    resolvers[1]?.();
    await flush;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('AS14 no timers remain after dispose', async () => {
    const { save, scheduler } = setup();
    scheduler.tick();
    scheduler.dispose();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(DEBOUNCE * 2);
    await settle();
    expect(save).not.toHaveBeenCalled();
  });
});
