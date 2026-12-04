/**
 * Test double for the storage seam.
 *
 * It records every call and can be scripted to fail or hang, so orchestration
 * tests assert what the saver *asked for* without touching a disk. The real
 * pipeline is covered by the Rust suite and the process-level E2E tests.
 */
import type { SaveReceipt, StorageClient } from '../../src/storage/StorageClient.js';
import { StorageError, type StorageFailure } from '../../src/storage/errors.js';

export interface SaveCall {
  readonly dir: string;
  readonly json: string;
}

export interface InMemoryStorageClient extends StorageClient {
  readonly calls: readonly SaveCall[];
  /** Fail upcoming saves with `failure`; `times` defaults to every save. */
  failWith(failure: StorageFailure, times?: number): void;
  /** Hold the next save until the returned function is called. */
  hold(): () => void;
}

const BASE_RECEIPT: SaveReceipt = {
  savedAt: '2026-03-04T05:06:07Z',
  bytes: 0,
  previousBakAt: null,
};

export function createInMemoryStorageClient(): InMemoryStorageClient {
  const calls: SaveCall[] = [];
  const failures: StorageFailure[] = [];
  let gate: Promise<void> | null = null;

  return {
    calls,

    failWith(failure, times = Number.POSITIVE_INFINITY) {
      for (let index = 0; index < times; index += 1) failures.push(failure);
    },

    hold() {
      let release: () => void = () => undefined;
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },

    async save(dir, json) {
      calls.push({ dir, json });

      const activeGate = gate;
      gate = null;
      if (activeGate !== null) await activeGate;

      const failure = failures.shift();
      if (failure !== undefined) throw new StorageError(failure);

      return { ...BASE_RECEIPT, bytes: json.length };
    },
  };
}
