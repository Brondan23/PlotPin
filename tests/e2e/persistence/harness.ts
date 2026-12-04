/**
 * Process-level E2E harness (issue pp-00012).
 *
 * The TypeScript storage seam is exercised against the *real* persistence core:
 * `TauriStorageClient` runs unmodified, with only `invoke` replaced by a call into
 * the `probe` binary. That leaves exactly one thing untested — the Tauri IPC
 * transport itself — which no test in this issue can reach (see
 * docs/design/persistence-testing.md).
 *
 * The probe is built by `npm run build:probe` (the `pretest:persistence` step).
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTauriStorageClient, type Invoke } from '../../../src/storage/TauriStorageClient.js';
import type { StorageClient } from '../../../src/storage/StorageClient.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../../..');

/** Absolute path to the probe binary built from `src-tauri/core`. */
export const PROBE_PATH =
  process.env['PLOTPIN_PROBE'] ??
  resolve(REPO_ROOT, 'src-tauri/target/debug/examples/probe');

/** A throwaway campaign folder, cleaned up by the OS temp dir policy. */
export function makeCampaignDir(): string {
  return mkdtempSync(join(tmpdir(), 'plotpin-e2e-'));
}

export function readCampaignFile(dir: string, name = 'campaign.json'): string | null {
  try {
    return readFileSync(join(dir, name), 'utf8');
  } catch {
    return null;
  }
}

export function campaignFileExists(dir: string, name: string): boolean {
  return readCampaignFile(dir, name) !== null;
}

/** Write a file into the campaign folder (fixtures, stale tmp, blockers). */
export function seedFile(dir: string, name: string, content: string): void {
  writeFileSync(join(dir, name), content);
}

/** Create a directory inside the campaign folder (occupies a pipeline path). */
export function seedDir(dir: string, name: string): void {
  mkdirSync(join(dir, name), { recursive: true });
}

/**
 * `invoke` implementation backed by one probe process per request.
 *
 * One-shot processes keep the tests stateless and make a hung probe impossible to
 * mistake for a slow save. The envelope matches Tauri's: resolve with `data`, throw
 * with `error`.
 */
export const invokeViaProbe: Invoke = async (command, args) => {
  const request = `${JSON.stringify({ cmd: command, args: args ?? {} })}\n`;
  const response = await runProbe(['serve'], request);
  const line = response.stdout.split('\n').find((candidate) => candidate.trim().length > 0);
  if (line === undefined) {
    throw new Error(`probe produced no response (stderr: ${response.stderr})`);
  }

  const parsed = JSON.parse(line) as { ok?: unknown; data?: unknown; error?: unknown };
  if (parsed.ok === true) return parsed.data;
  // Tauri rejects with the serialized `CoreError` payload, not an Error instance,
  // so the double does the same and the adapter's recogniser stays under test.
  // eslint-disable-next-line @typescript-eslint/only-throw-error
  throw parsed.error ?? { kind: 'Transport', detail: 'probe response had no error payload' };
};

/** The production adapter wired to the real core binary. */
export function createProbeStorageClient(): StorageClient {
  return createTauriStorageClient({ invoke: invokeViaProbe });
}

interface ProbeRun {
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run the probe to completion, feeding `stdin` when provided. */
export function runProbe(args: readonly string[], stdin?: string): Promise<ProbeRun> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(PROBE_PATH, [...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    child.on('error', rejectRun);
    child.on('close', (status, signal) => {
      resolveRun({ status, signal, stdout, stderr });
    });

    if (stdin !== undefined) child.stdin.end(stdin);
    else child.stdin.end();
  });
}

/** One pipeline boundary in the crash matrix, as reported by the binary. */
export interface Boundary {
  /** CLI name passed to `probe crash --crash-at`. */
  readonly name: string;
  /** True when the step only executes if a previous live file exists. */
  readonly needsLive: boolean;
}

/** The pipeline boundaries the crash matrix covers, straight from the binary. */
export function probeBoundaries(): readonly Boundary[] {
  const stdout = execFileSync(PROBE_PATH, ['boundaries'], { encoding: 'utf8' });
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const parsed = JSON.parse(line) as { name?: unknown; needsLive?: unknown };
      if (typeof parsed.name !== 'string' || typeof parsed.needsLive !== 'boolean') {
        throw new Error(`unexpected boundary payload from the probe: ${line}`);
      }
      return { name: parsed.name, needsLive: parsed.needsLive };
    });
}

export interface CrashRun extends ProbeRun {
  readonly crashed: boolean;
}

/**
 * Run a save that aborts the process at `boundary`.
 *
 * The probe exits non-zero when a boundary is never reached, so a passing matrix
 * cannot silently degrade into "nothing was killed".
 */
export async function crashSave(dir: string, json: string, boundary: string): Promise<CrashRun> {
  const payloadDir = mkdtempSync(join(tmpdir(), 'plotpin-crash-'));
  const jsonFile = join(payloadDir, 'payload.json');
  writeFileSync(jsonFile, json);
  const run = await runProbe(['crash', '--dir', dir, '--json-file', jsonFile, '--crash-at', boundary]);
  // A real `abort()` raises SIGABRT. Any other non-zero exit means the probe never
  // reached the boundary, which must fail the case rather than pass as a crash.
  return { ...run, crashed: run.signal === 'SIGABRT' };
}
