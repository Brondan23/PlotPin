import { useCallback, useEffect, useRef, useState } from 'react';
import {
  useAppStore,
  type CampaignDirEntry,
  type CampaignLoadKind,
  type SessionStorage,
} from '../store/index.js';

const SAVE_BEFORE_SWITCH_FAILED =
  'PlotPin could not save your current Campaign before switching. Your edits are still open here — check the Campaign folder and try again.';

/** `null` means the open was not attempted (already opening or an unsaved switch was blocked). */
type CampaignOpenOutcome = CampaignLoadKind | null;

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

async function readRememberedCampaign(storage: SessionStorage): Promise<string | null> {
  try {
    return await storage.lastCampaignDir();
  } catch {
    // Preference storage is advisory; an unreadable preference falls back to the chooser.
    return null;
  }
}

interface ResumeContext {
  readonly storage: SessionStorage;
  readonly isCurrent: () => boolean;
  readonly openCampaign: (dir: string) => Promise<CampaignOpenOutcome>;
  readonly browse: (dir: string | null) => Promise<void>;
  readonly showOpeningStatus: () => void;
}

/**
 * Open the remembered Campaign when startup has one; otherwise (or when that
 * Campaign cannot be loaded) browse home. Recovery outcomes stay on their
 * recovery surface instead of falling back to a folder list.
 */
async function resumeRememberedCampaign({
  storage,
  isCurrent,
  openCampaign,
  browse,
  showOpeningStatus,
}: ResumeContext): Promise<void> {
  const remembered = await readRememberedCampaign(storage);
  if (!isCurrent()) return;
  if (remembered === null) {
    await browse(null);
    return;
  }
  showOpeningStatus();
  const outcome = await openCampaign(remembered);
  if (!isCurrent()) return;
  if (outcome !== 'failed') return;
  useAppStore.getState().dismissFailedLoad();
  await browse(null);
}

export interface CampaignChooserOptions {
  readonly onHydrated?: (() => void) | undefined;
  /**
   * Startup welcome mode: open the remembered Campaign directly when one is
   * stored, and only fall back to browsing home when none is available.
   */
  readonly resumeRemembered?: boolean;
}

export interface CampaignChooserController {
  readonly currentDir: string | null;
  readonly entries: readonly CampaignDirEntry[];
  readonly browsing: boolean;
  readonly browseError: string | null;
  readonly openingDir: string | null;
  readonly openError: string | null;
  /** List `dir`, or resolve the home folder first when `dir` is `null`. */
  browse(dir: string | null): Promise<void>;
  /** Flush pending edits, then open the Campaign in `dir` through the store. */
  openCampaign(dir: string): Promise<void>;
}

/**
 * Campaign Chooser state and orchestration.
 *
 * Starts at the user's home folder through the storage seam (or resumes the last
 * opened Campaign on startup) and keeps only the latest browse request alive, so
 * rapid clicks cannot show a stale listing.
 */
export function useCampaignChooser(
  storage: SessionStorage,
  options: CampaignChooserOptions = {},
): CampaignChooserController {
  const { onHydrated, resumeRemembered = false } = options;
  const [currentDir, setCurrentDir] = useState<string | null>(null);
  const [entries, setEntries] = useState<readonly CampaignDirEntry[]>([]);
  const [browsing, setBrowsing] = useState(true);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [openingDir, setOpeningDir] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const latestRequestRef = useRef(0);
  const onHydratedRef = useRef(onHydrated);
  const openingDirRef = useRef<string | null>(null);

  useEffect(() => {
    onHydratedRef.current = onHydrated;
  }, [onHydrated]);

  const beginRequest = useCallback((): (() => boolean) => {
    const request = latestRequestRef.current + 1;
    latestRequestRef.current = request;
    return () => latestRequestRef.current === request;
  }, []);

  const browse = useCallback(
    async (dir: string | null): Promise<void> => {
      const isCurrent = beginRequest();
      setBrowsing(true);
      setBrowseError(null);
      setOpenError(null);
      try {
        const target = dir ?? (await storage.homeDir());
        if (!isCurrent()) return;
        setCurrentDir(target);
        const listed = await storage.listCampaignDir(target);
        if (!isCurrent()) return;
        setEntries(listed);
      } catch (cause: unknown) {
        if (!isCurrent()) return;
        setEntries([]);
        setBrowseError(errorMessage(cause));
      } finally {
        if (isCurrent()) setBrowsing(false);
      }
    },
    [beginRequest, storage],
  );

  const runOpenCampaign = useCallback(
    async (dir: string): Promise<CampaignOpenOutcome> => {
      if (openingDirRef.current !== null) return null;
      openingDirRef.current = dir;
      setOpeningDir(dir);
      setOpenError(null);
      try {
        const store = useAppStore.getState();
        // Switching Campaigns replaces the hydrated document, so pending edits
        // must reach disk first. A failed flush keeps the current Campaign open.
        if (store.campaign !== null && store.status.recovery.kind === 'none' && store.status.dirty) {
          const saved = await store.flushAutosave();
          if (!saved) {
            setOpenError(SAVE_BEFORE_SWITCH_FAILED);
            return null;
          }
        }
        const kind = await useAppStore.getState().openCampaign(dir, storage);
        if (kind === 'hydrated') {
          onHydratedRef.current?.();
        } else {
          setOpenError(
            `The Campaign could not be opened (${kind}). Details are on the recovery surface.`,
          );
        }
        return kind;
      } catch (cause: unknown) {
        setOpenError(errorMessage(cause));
        return 'failed';
      } finally {
        openingDirRef.current = null;
        setOpeningDir(null);
      }
    },
    [storage],
  );

  useEffect(() => {
    const isCurrent = beginRequest();
    const start = resumeRemembered
      ? resumeRememberedCampaign({
          storage,
          isCurrent,
          openCampaign: runOpenCampaign,
          browse,
          showOpeningStatus: () => {
            setBrowsing(false);
          },
        })
      : browse(null);
    void start;
    return () => {
      latestRequestRef.current += 1;
    };
  }, [beginRequest, browse, resumeRemembered, runOpenCampaign, storage]);

  const openCampaign = useCallback(
    async (dir: string): Promise<void> => {
      await runOpenCampaign(dir);
    },
    [runOpenCampaign],
  );

  return {
    currentDir,
    entries,
    browsing,
    browseError,
    openingDir,
    openError,
    browse,
    openCampaign,
  };
}
