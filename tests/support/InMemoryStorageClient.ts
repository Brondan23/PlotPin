/**
 * Test double for the storage seam.
 *
 * It records every call and can be scripted to fail or hang, so orchestration
 * tests assert what the saver *asked for* without touching a disk. The real
 * pipeline is covered by the Rust suite and the process-level E2E tests.
 *
 * `load` and `restoreBackup` are scripted explicitly: a test that reaches them
 * without a script gets a loud transport failure instead of a silent default.
 */
import type {
  AssetAttachReceipt,
  AssetBytes,
  CampaignDirEntry,
  LoadOutcome,
  RestoreReceipt,
  SaveReceipt,
  StorageClient,
} from '../../src/storage/StorageClient.js';
import { StorageError, type StorageFailure } from '../../src/storage/errors.js';

export interface SaveCall {
  readonly dir: string;
  readonly json: string;
}

export interface AssetCall {
  readonly dir: string;
  readonly path: string;
}

export interface AttachCall {
  readonly dir: string;
  readonly fileName: string;
  readonly dataBase64: string;
}

type Scripted<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: StorageFailure };

export interface InMemoryStorageClient extends StorageClient {
  readonly calls: readonly SaveCall[];
  readonly loadCalls: readonly string[];
  readonly restoreCalls: readonly string[];
  readonly assetCalls: readonly AssetCall[];
  readonly attachCalls: readonly AttachCall[];
  /** Fail upcoming saves with `failure`; `times` defaults to every save. */
  failWith(failure: StorageFailure, times?: number): void;
  /** Hold the next save until the returned function is called. */
  hold(): () => void;
  /** Queue the outcome of the next `load` call. */
  queueLoad(outcome: LoadOutcome | StorageFailure): void;
  /** Queue the outcome of the next `restoreBackup` call. */
  queueRestore(receipt: RestoreReceipt | StorageFailure): void;
  /** Queue the outcome of the next `readAsset` call. */
  queueAsset(asset: AssetBytes | StorageFailure): void;
  /** Queue the outcome of the next `attachAsset` call. */
  queueAttach(receipt: AssetAttachReceipt | StorageFailure): void;
  /** Directory listings requested by the Campaign Chooser, in order. */
  readonly listedDirs: readonly string[];
  /** Queue the outcome of the next `homeDir` call. */
  queueHomeDir(dir: string | StorageFailure): void;
  /** Queue the outcome of the next `listCampaignDir` call. */
  queueCampaignDir(entries: readonly CampaignDirEntry[] | StorageFailure): void;
  /** Folders passed to `rememberCampaignDir`, in call order. */
  readonly rememberedDirs: readonly string[];
  /** Queue the outcome of the next `lastCampaignDir` call. */
  queueLastCampaignDir(dir: string | null | StorageFailure): void;
}

const BASE_RECEIPT: SaveReceipt = {
  savedAt: '2026-03-04T05:06:07Z',
  bytes: 0,
  previousBakAt: null,
};

const BASE_RESTORE: RestoreReceipt = {
  restoredAt: '2026-03-04T05:06:07Z',
  corruptFile: null,
};

const FAILURE_KINDS: ReadonlySet<string> = new Set([
  'InvalidPath',
  'SchemaRejected',
  'IoFailure',
  'Transport',
]);

function isFailure(value: unknown): value is StorageFailure {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    typeof value.kind === 'string' &&
    FAILURE_KINDS.has(value.kind)
  );
}

function take<T>(queue: Scripted<T>[], what: string): T {
  const next = queue.shift();
  if (next === undefined) {
    throw new StorageError({
      kind: 'Transport',
      detail: `InMemoryStorageClient has no scripted ${what} result`,
    });
  }
  if (!next.ok) throw new StorageError(next.failure);
  return next.value;
}

export function createInMemoryStorageClient(): InMemoryStorageClient {
  const calls: SaveCall[] = [];
  const loadCalls: string[] = [];
  const restoreCalls: string[] = [];
  const assetCalls: AssetCall[] = [];
  const attachCalls: AttachCall[] = [];
  const failures: StorageFailure[] = [];
  const loadQueue: Scripted<LoadOutcome>[] = [];
  const restoreQueue: Scripted<RestoreReceipt>[] = [];
  const assetQueue: Scripted<AssetBytes>[] = [];
  const attachQueue: Scripted<AssetAttachReceipt>[] = [];
  const listedDirs: string[] = [];
  const homeQueue: Scripted<string>[] = [];
  const campaignDirQueue: Scripted<readonly CampaignDirEntry[]>[] = [];
  const rememberedDirs: string[] = [];
  const lastCampaignQueue: Scripted<string | null>[] = [];
  let storedCampaignDir: string | null = null;
  let gate: Promise<void> | null = null;

  return {
    calls,
    loadCalls,
    restoreCalls,
    assetCalls,
    attachCalls,
    listedDirs,
    rememberedDirs,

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

    queueLoad(outcome) {
      loadQueue.push(
        isFailure(outcome) ? { ok: false, failure: outcome } : { ok: true, value: outcome },
      );
    },

    queueRestore(receipt) {
      restoreQueue.push(
        isFailure(receipt) ? { ok: false, failure: receipt } : { ok: true, value: receipt },
      );
    },

    queueAsset(asset) {
      assetQueue.push(
        isFailure(asset) ? { ok: false, failure: asset } : { ok: true, value: asset },
      );
    },

    queueAttach(receipt) {
      attachQueue.push(
        isFailure(receipt) ? { ok: false, failure: receipt } : { ok: true, value: receipt },
      );
    },

    queueHomeDir(dir) {
      homeQueue.push(isFailure(dir) ? { ok: false, failure: dir } : { ok: true, value: dir });
    },

    queueCampaignDir(entries) {
      campaignDirQueue.push(
        isFailure(entries) ? { ok: false, failure: entries } : { ok: true, value: entries },
      );
    },

    queueLastCampaignDir(dir) {
      lastCampaignQueue.push(
        dir !== null && isFailure(dir)
          ? { ok: false, failure: dir }
          : { ok: true, value: dir },
      );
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

    load(dir) {
      loadCalls.push(dir);
      return Promise.resolve().then(() => take(loadQueue, 'load'));
    },

    restoreBackup(dir) {
      restoreCalls.push(dir);
      return Promise.resolve().then(() => ({ ...BASE_RESTORE, ...take(restoreQueue, 'restore') }));
    },

    readAsset(dir, path) {
      assetCalls.push({ dir, path });
      return Promise.resolve().then(() => take(assetQueue, 'readAsset'));
    },

    attachAsset(dir, fileName, dataBase64) {
      attachCalls.push({ dir, fileName, dataBase64 });
      return Promise.resolve().then(() => take(attachQueue, 'attachAsset'));
    },

    homeDir() {
      const next = homeQueue.shift();
      if (next === undefined) return Promise.resolve('/home/gm');
      return Promise.resolve().then(() => {
        if (!next.ok) throw new StorageError(next.failure);
        return next.value;
      });
    },

    listCampaignDir(dir) {
      listedDirs.push(dir);
      const next = campaignDirQueue.shift();
      if (next === undefined) return Promise.resolve([]);
      return Promise.resolve().then(() => {
        if (!next.ok) throw new StorageError(next.failure);
        return next.value;
      });
    },

    lastCampaignDir() {
      const next = lastCampaignQueue.shift();
      if (next === undefined) return Promise.resolve(storedCampaignDir);
      return Promise.resolve().then(() => {
        if (!next.ok) throw new StorageError(next.failure);
        return next.value;
      });
    },

    rememberCampaignDir(dir) {
      rememberedDirs.push(dir);
      storedCampaignDir = dir;
      return Promise.resolve();
    },
  };
}
