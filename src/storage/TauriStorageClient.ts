/**
 * IPC adapter over the Rust persistence core (Architecture Doc §5.3).
 *
 * Responsibilities, in order: call `save_campaign`, reject anything that is not
 * a well-formed receipt, and convert every failure into a `StorageError`. The
 * `invoke` function is injected so unit tests need no Tauri runtime and the
 * process-level tests can drive the real core binary.
 *
 * Nothing here touches the document: the JSON text travels untouched.
 */
import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import type { SaveReceipt, StorageClient } from './StorageClient.js';
import { StorageError, type StorageFailure } from './errors.js';

/** The subset of Tauri's `invoke` this adapter needs. */
export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

const SAVE_COMMAND = 'save_campaign';

export interface TauriStorageClientOptions {
  /** Defaults to Tauri's `invoke`; tests inject a double. */
  readonly invoke?: Invoke;
}

export function createTauriStorageClient(options: TauriStorageClientOptions = {}): StorageClient {
  const invoke: Invoke = options.invoke ?? tauriInvoke;

  return {
    async save(dir, json) {
      let response: unknown;
      try {
        response = await invoke(SAVE_COMMAND, { dir, json });
      } catch (error) {
        // A rejection may carry a typed core failure or a transport fault; the
        // recogniser keeps the distinction instead of flattening both.
        throw toStorageError(error);
      }
      return toReceipt(response);
    },
  };
}

function toReceipt(response: unknown): SaveReceipt {
  if (typeof response !== 'object' || response === null || Array.isArray(response)) {
    throw new StorageError({
      kind: 'Transport',
      detail: `save_campaign returned ${describeValue(response)}, expected a receipt object`,
    });
  }

  const candidate = response as Record<string, unknown>;
  const { savedAt, bytes, previousBakAt } = candidate;

  if (typeof savedAt !== 'string' || savedAt.length === 0) {
    throw new StorageError({
      kind: 'Transport',
      detail: `save_campaign receipt has no usable savedAt: ${JSON.stringify(savedAt)}`,
    });
  }
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) {
    throw new StorageError({
      kind: 'Transport',
      detail: `save_campaign receipt has no usable bytes: ${JSON.stringify(bytes)}`,
    });
  }
  if (previousBakAt !== null && typeof previousBakAt !== 'string') {
    throw new StorageError({
      kind: 'Transport',
      detail: `save_campaign receipt has an unusable previousBakAt: ${JSON.stringify(previousBakAt)}`,
    });
  }

  // Unknown extra fields are ignored on purpose: the receipt may grow (S1).
  return { savedAt, bytes, previousBakAt };
}

function describeValue(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  return typeof value;
}

/**
 * Recognise a rejection value produced by the core.
 *
 * The Tauri command resolves to `CoreError` for domain failures; anything else
 * means the bridge itself is broken, so it is reported as `Transport`.
 */
export function toStorageError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;

  // Tauri rejects with plain strings for transport-level faults (unknown command,
  // serialization failure); keep the text instead of quoting it.
  if (typeof error === 'string') {
    return new StorageError({ kind: 'Transport', detail: error });
  }

  const failure = asFailure(error);
  if (failure !== null) return new StorageError(failure);

  return new StorageError({
    kind: 'Transport',
    detail: error instanceof Error ? error.message : JSON.stringify(error ?? null),
  });
}

function asFailure(value: unknown): StorageFailure | null {
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as Record<string, unknown>;

  switch (candidate['kind']) {
    case 'InvalidPath':
    case 'SchemaRejected': {
      const detail = candidate['detail'];
      return typeof detail === 'string'
        ? { kind: candidate['kind'], detail }
        : null;
    }
    case 'IoFailure': {
      const op = candidate['op'];
      const errno = candidate['errno'];
      return typeof op === 'string' && typeof errno === 'string' ? { kind: 'IoFailure', op, errno } : null;
    }
    case 'Transport': {
      const detail = candidate['detail'];
      return typeof detail === 'string' ? { kind: 'Transport', detail } : null;
    }
    default:
      return null;
  }
}
