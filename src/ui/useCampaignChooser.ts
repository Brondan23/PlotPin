import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore, type CampaignDirEntry, type SessionStorage } from '../store/index.js';

const SAVE_BEFORE_SWITCH_FAILED =
  'PlotPin could not save your current Campaign before switching. Your edits are still open here — check the Campaign folder and try again.';

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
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

  useEffect(() => {
    onHydratedRef.current = onHydrated;
  }, [onHydrated]);

  const browse = useCallback(
    async (dir: string | null): Promise<void> => {
      const request = latestRequestRef.current + 1;
      latestRequestRef.current = request;
      const isCurrent = (): boolean => latestRequestRef.current === request;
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
    [storage],
  );

  useEffect(() => {
    if (!resumeRemembered) {
      void browse(null);
      return () => {
        latestRequestRef.current += 1;
      };
    }

    const request = latestRequestRef.current + 1;
    latestRequestRef.current = request;
    const isCurrent = (): boolean => latestRequestRef.current === request;

    void (async () => {
      let remembered: string | null = null;
      try {
        remembered = await storage.lastCampaignDir();
      } catch {
        remembered = null;
      }
      if (!isCurrent()) return;
      if (remembered === null) {
        await browse(null);
        return;
      }

      setBrowsing(false);
      setOpeningDir(remembered);
      setOpenError(null);
      try {
        const kind = await useAppStore.getState().openCampaign(remembered, storage);
        if (!isCurrent()) return;
        if (kind === 'hydrated') {
          onHydratedRef.current?.();
          return;
        }
        if (kind !== 'failed') return;
        useAppStore.getState().dismissFailedLoad();
      } catch {
        if (isCurrent()) useAppStore.getState().dismissFailedLoad();
      } finally {
        if (isCurrent()) setOpeningDir(null);
      }
      if (isCurrent()) await browse(null);
    })();

    return () => {
      latestRequestRef.current += 1;
    };
  }, [browse, resumeRemembered, storage]);

  const openCampaign = useCallback(
    async (dir: string): Promise<void> => {
      if (openingDir !== null) return;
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
            return;
          }
        }
        const kind = await useAppStore.getState().openCampaign(dir, storage);
        if (kind === 'hydrated') {
          onHydrated?.();
        } else {
          setOpenError(
            `The Campaign could not be opened (${kind}). Details are on the recovery surface.`,
          );
        }
      } catch (cause: unknown) {
        setOpenError(errorMessage(cause));
      } finally {
        setOpeningDir(null);
      }
    },
    [onHydrated, openingDir, storage],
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
