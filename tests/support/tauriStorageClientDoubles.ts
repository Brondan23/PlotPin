/**
 * Shared doubles for the TauriStorageClient adapter tests.
 *
 * The adapter tests inject `invoke`, so they need no Tauri runtime; every file
 * captures the call and maps rejections into the typed StorageError failure.
 */
import { vi } from 'vitest';
import { createTauriStorageClient } from '../../src/storage/TauriStorageClient.js';
import { StorageError } from '../../src/storage/errors.js';

export function clientReturning(value: unknown) {
  const invoke = vi.fn().mockResolvedValue(value);
  return { invoke, client: createTauriStorageClient({ invoke }) };
}

export function clientRejecting(error: unknown) {
  const invoke = vi.fn().mockRejectedValue(error);
  return { invoke, client: createTauriStorageClient({ invoke }) };
}

export async function failureOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof StorageError) return error.failure;
    throw error;
  }
  throw new Error('expected the call to fail');
}
