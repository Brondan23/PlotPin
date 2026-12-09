/**
 * Storage seam failure model (Tech Spec v1.1 §5.3, Architecture Doc §5.3).
 *
 * The core reports three failure kinds. The seam adds a fourth: a fault in the
 * IPC transport itself (invoke threw, or the payload did not match the contract).
 * Keeping it separate means a broken bridge is never mistaken for a disk problem
 * while the save still surfaces as a typed failure instead of an unhandled throw.
 *
 * This module imports nothing: it is the bottom of the storage seam.
 */

/** Failures reported by the Rust persistence core. */
export type CoreError =
  | { readonly kind: 'InvalidPath'; readonly detail: string }
  | { readonly kind: 'SchemaRejected'; readonly detail: string }
  | { readonly kind: 'IoFailure'; readonly op: string; readonly errno: string }
  | { readonly kind: 'LockHeld'; readonly host: string; readonly pid: number; readonly startedAt: string; readonly token: string };

/** Everything the saver must be able to report. */
export type StorageFailure = CoreError | { readonly kind: 'Transport'; readonly detail: string };

/** Thrown or rejected by `StorageClient.save`; never represents a successful save. */
export class StorageError extends Error {
  readonly failure: StorageFailure;

  constructor(failure: StorageFailure) {
    super(describe(failure));
    this.name = 'StorageError';
    this.failure = failure;
  }
}

function describe(failure: StorageFailure): string {
  switch (failure.kind) {
    case 'InvalidPath':
      return `invalid path: ${failure.detail}`;
    case 'SchemaRejected':
      return `schema rejected: ${failure.detail}`;
    case 'IoFailure':
      return `io failure during ${failure.op}: ${failure.errno}`;
    case 'Transport':
      return `storage transport failure: ${failure.detail}`;
    default:
      return `unknown error kind: ${failure.kind}`;
  }
}

/** Coerce an unexpected throw into the seam's typed failure. */
export function asStorageError(error: unknown): StorageError {
  return error instanceof StorageError
    ? error
    : new StorageError({
        kind: 'Transport',
        detail: error instanceof Error ? error.message : String(error),
      });
}
