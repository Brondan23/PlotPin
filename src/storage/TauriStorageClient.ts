/**
 * IPC adapter over the Rust persistence core (Architecture Doc §5.3).
 *
 * Responsibilities, in order: call the typed command, reject anything that is not a
 * well-formed payload, and convert every failure into a `StorageError`. The `invoke`
 * function is injected so unit tests need no Tauri runtime and the process-level
 * tests can drive the real core binary.
 *
 * Nothing here touches the document: JSON text travels untouched.
 */
import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import type {
  AssetAttachReceipt,
  AssetBytes,
  AssetMediaType,
  CampaignDirEntry,
  LoadOutcome,
  LockStatus,
  RestoreReceipt,
  SaveReceipt,
  StorageClient,
} from './StorageClient.js';
import { StorageError, type StorageFailure } from './errors.js';

/** The subset of Tauri's `invoke` this adapter needs. */
export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

const SAVE_COMMAND = 'save_campaign';
const LOAD_COMMAND = 'load_campaign';
const RESTORE_COMMAND = 'restore_campaign_backup';
const READ_ASSET_COMMAND = 'read_asset';
const ATTACH_ASSET_COMMAND = 'attach_asset';
const HOME_DIR_COMMAND = 'home_dir';
const LIST_CAMPAIGN_DIR_COMMAND = 'list_campaign_dir';
const LAST_CAMPAIGN_DIR_COMMAND = 'last_campaign_dir';
const REMEMBER_CAMPAIGN_DIR_COMMAND = 'remember_campaign_dir';

const RENDERABLE_MEDIA_TYPES: ReadonlySet<string> = new Set<AssetMediaType>([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export interface TauriStorageClientOptions {
  /** Defaults to Tauri's `invoke`; tests inject a double. */
  readonly invoke?: Invoke;
}

export function createTauriStorageClient(options: TauriStorageClientOptions = {}): StorageClient {
  const invoke: Invoke = options.invoke ?? tauriInvoke;

  return {
    async save(dir, json) {
      const response = await call(invoke, SAVE_COMMAND, { dir, json });
      return toReceipt(response);
    },
    async load(dir) {
      const response = await call(invoke, LOAD_COMMAND, { dir });
      return toLoadOutcome(response);
    },
    async restoreBackup(dir) {
      const response = await call(invoke, RESTORE_COMMAND, { dir });
      return toRestoreReceipt(response);
    },
    async readAsset(dir, path) {
      const response = await call(invoke, READ_ASSET_COMMAND, { dir, path });
      return toAssetBytes(response);
    },
    async attachAsset(dir, fileName, dataBase64) {
      const response = await call(invoke, ATTACH_ASSET_COMMAND, { dir, fileName, dataBase64 });
      return toAttachReceipt(response);
    },
    async homeDir() {
      const response = await call(invoke, HOME_DIR_COMMAND);
      if (typeof response !== 'string' || response.length === 0) {
        throw transport(
          `${HOME_DIR_COMMAND} payload has no usable home path: ${JSON.stringify(response)}`,
        );
      }
      return response;
    },
    async listCampaignDir(dir) {
      const response = await call(invoke, LIST_CAMPAIGN_DIR_COMMAND, { dir });
      return toCampaignDirEntries(response);
    },
    async lastCampaignDir() {
      const response = await call(invoke, LAST_CAMPAIGN_DIR_COMMAND);
      if (response === null) return null;
      if (typeof response === 'string' && response.trim().length > 0) return response;
      throw transport(
        `${LAST_CAMPAIGN_DIR_COMMAND} payload is not a usable folder path: ${JSON.stringify(response)}`,
      );
    },
    async rememberCampaignDir(dir) {
      await call(invoke, REMEMBER_CAMPAIGN_DIR_COMMAND, { dir });
    },
  };
}

async function call(
  invoke: Invoke,
  command: string,
  args?: Record<string, unknown>,
): Promise<unknown> {
  try {
    return args === undefined ? await invoke(command) : await invoke(command, args);
  } catch (error) {
    // A rejection may carry a typed core failure or a transport fault; the
    // recogniser keeps the distinction instead of flattening both.
    throw toStorageError(error);
  }
}

function toReceipt(response: unknown): SaveReceipt {
  const candidate = asObject(response, SAVE_COMMAND);
  const savedAt = readString(candidate, 'savedAt', SAVE_COMMAND);
  const bytes = readNumber(candidate, 'bytes', SAVE_COMMAND);
  const previousBakAt =
    candidate['previousBakAt'] === null
      ? null
      : readString(candidate, 'previousBakAt', SAVE_COMMAND);

  // Unknown extra fields are ignored on purpose: the receipt may grow (S1).
  return { savedAt, bytes, previousBakAt };
}

function toLoadOutcome(response: unknown): LoadOutcome {
  const candidate = asObject(response, LOAD_COMMAND);

  switch (candidate['kind']) {
    case 'loaded':
      return {
        kind: 'loaded',
        json: readString(candidate, 'json', LOAD_COMMAND),
        warnings: readStringArray(candidate, 'warnings', LOAD_COMMAND),
        lock: readLock(candidate['lock']),
      };
    case 'recoverable':
      return {
        kind: 'recoverable',
        liveError: readString(candidate, 'liveError', LOAD_COMMAND),
        bakJson: readString(candidate, 'bakJson', LOAD_COMMAND),
        bakRotatedAt:
          candidate['bakRotatedAt'] === null
            ? null
            : readString(candidate, 'bakRotatedAt', LOAD_COMMAND),
        warnings: readStringArray(candidate, 'warnings', LOAD_COMMAND),
        lock: readLock(candidate['lock']),
      };
    case 'safeMode':
      return {
        kind: 'safeMode',
        liveError: readString(candidate, 'liveError', LOAD_COMMAND),
        bakError:
          candidate['bakError'] === null
            ? null
            : readString(candidate, 'bakError', LOAD_COMMAND),
        rawLive:
          candidate['rawLive'] === null
            ? null
            : readString(candidate, 'rawLive', LOAD_COMMAND),
        lock: readLock(candidate['lock']),
      };
    default:
      throw transport(
        `${LOAD_COMMAND} returned an unknown outcome kind: ${JSON.stringify(candidate['kind'])}`,
      );
  }
}

function toRestoreReceipt(response: unknown): RestoreReceipt {
  const candidate = asObject(response, RESTORE_COMMAND);
  return {
    restoredAt: readString(candidate, 'restoredAt', RESTORE_COMMAND),
    corruptFile:
      candidate['corruptFile'] === null
        ? null
        : readString(candidate, 'corruptFile', RESTORE_COMMAND),
  };
}

function toAssetBytes(response: unknown): AssetBytes {
  const candidate = asObject(response, READ_ASSET_COMMAND);
  const mediaType = candidate['mediaType'];
  if (!isAssetMediaType(mediaType)) {
    throw transport(
      `${READ_ASSET_COMMAND} returned an unsupported media type: ${JSON.stringify(mediaType)}`,
    );
  }

  const encoded = candidate['dataBase64'];
  if (typeof encoded !== 'string' || encoded.length === 0) {
    throw transport(
      `${READ_ASSET_COMMAND} payload has no usable dataBase64: ${JSON.stringify(encoded)}`,
    );
  }

  return { mediaType, bytes: decodeBase64(encoded) };
}

function toCampaignDirEntries(response: unknown): readonly CampaignDirEntry[] {
  if (!Array.isArray(response)) {
    throw transport(
      `${LIST_CAMPAIGN_DIR_COMMAND} returned ${describeValue(response)}, expected an array`,
    );
  }
  return response.map((item: unknown) => {
    const candidate = asObject(item, LIST_CAMPAIGN_DIR_COMMAND);
    const name = readString(candidate, 'name', LIST_CAMPAIGN_DIR_COMMAND);
    const isCampaign = candidate['isCampaign'];
    if (typeof isCampaign !== 'boolean') {
      throw transport(
        `${LIST_CAMPAIGN_DIR_COMMAND} payload has no usable isCampaign: ${JSON.stringify(isCampaign)}`,
      );
    }
    const rawCampaignName = candidate['campaignName'];
    if (rawCampaignName !== null && typeof rawCampaignName !== 'string') {
      throw transport(
        `${LIST_CAMPAIGN_DIR_COMMAND} payload has an unusable campaignName: ${JSON.stringify(rawCampaignName)}`,
      );
    }
    return { name, isCampaign, campaignName: rawCampaignName };
  });
}

function isAssetMediaType(value: unknown): value is AssetMediaType {
  return typeof value === 'string' && RENDERABLE_MEDIA_TYPES.has(value);
}

/** Accept only a relative path under `assets/`; the core already proved containment. */
function toAttachReceipt(response: unknown): AssetAttachReceipt {
  const candidate = asObject(response, ATTACH_ASSET_COMMAND);
  const path = candidate['path'];
  if (typeof path !== 'string' || !isRelativeAssetPath(path)) {
    throw transport(
      `${ATTACH_ASSET_COMMAND} returned an unusable asset path: ${JSON.stringify(path)}`,
    );
  }
  return { path };
}

function isRelativeAssetPath(path: string): boolean {
  if (!path.startsWith('assets/') || path.length <= 'assets/'.length) return false;
  if (path.includes('\\') || path.includes('//')) return false;
  return path.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

/** Decode the core's base64 envelope; a malformed string is a transport fault. */
function decodeBase64(encoded: string): Uint8Array<ArrayBuffer> {
  let binary: string;
  try {
    binary = atob(encoded);
  } catch {
    throw transport(`${READ_ASSET_COMMAND} payload is not valid base64`);
  }

  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function readLock(value: unknown): LockStatus {
  const candidate = asObject(value, LOAD_COMMAND);
  switch (candidate['state']) {
    case 'none':
      return { state: 'none' };
    case 'live':
    case 'stale':
      return {
        state: candidate['state'],
        host: readString(candidate, 'host', LOAD_COMMAND),
        pid: readNumber(candidate, 'pid', LOAD_COMMAND),
        startedAt: readString(candidate, 'startedAt', LOAD_COMMAND),
        lastHeartbeat: readString(candidate, 'lastHeartbeat', LOAD_COMMAND),
        token: readString(candidate, 'token', LOAD_COMMAND),
      };
    case 'unreadable':
      return { state: 'unreadable', detail: readString(candidate, 'detail', LOAD_COMMAND) };
    default:
      throw transport(
        `${LOAD_COMMAND} returned an unknown lock state: ${JSON.stringify(candidate['state'])}`,
      );
  }
}

function asObject(value: unknown, command: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw transport(
      `${command} returned ${describeValue(value)}, expected an object`,
    );
  }
  return value as Record<string, unknown>;
}

function readString(source: Record<string, unknown>, key: string, command: string): string {
  const value = source[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw transport(`${command} payload has no usable ${key}: ${JSON.stringify(value)}`);
  }
  return value;
}

function readNumber(source: Record<string, unknown>, key: string, command: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw transport(`${command} payload has no usable ${key}: ${JSON.stringify(value)}`);
  }
  return value;
}

function readStringArray(
  source: Record<string, unknown>,
  key: string,
  command: string,
): readonly string[] {
  const value = source[key];
  if (
    !Array.isArray(value) ||
    !value.every((item): item is string => typeof item === 'string')
  ) {
    throw transport(`${command} payload has an unusable ${key}: ${JSON.stringify(value)}`);
  }
  return value;
}

function transport(detail: string): StorageError {
  return new StorageError({ kind: 'Transport', detail });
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
function toStorageError(error: unknown): StorageError {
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
    detail: describeUnexpected(error),
  });
}

/**
 * Translate an unexpected throw into a detail string. Tauri runtime
 * unavailability (window.__TAURI_INTERNALS__ missing) produces a cryptic
 * "Cannot read properties of undefined (reading 'invoke')" TypeError;
 * surface a clear message instead.
 */
function describeUnexpected(error: unknown): string {
  if (
    error instanceof TypeError &&
    error.message.includes("Cannot read properties of undefined (reading 'invoke')")
  ) {
    return 'The Tauri desktop runtime is not available; opening a Campaign from the filesystem requires the PlotPin desktop app.';
  }
  return error instanceof Error ? error.message : JSON.stringify(error ?? null);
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
