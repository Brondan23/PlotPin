import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore, type CampaignDirEntry, type SessionStorage } from '../store/index.js';

const SAVE_BEFORE_SWITCH_FAILED =
  'PlotPin could not save your current Campaign before switching. Your edits are still open here — check the Campaign folder and try again.';

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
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
 * Starts at the user's home folder through the storage seam and keeps only the
 * latest browse request alive, so rapid clicks cannot show a stale listing.
 */
export function useCampaignChooser(
  storage: SessionStorage,
  onHydrated?: () => void,
): CampaignChooserController {
  const [currentDir, setCurrentDir] = useState<string | null>(null);
  const [entries, setEntries] = useState<readonly CampaignDirEntry[]>([]);
  const [browsing, setBrowsing] = useState(true);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [openingDir, setOpeningDir] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const latestRequestRef = useRef(0);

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
    void browse(null);
    return () => {
      latestRequestRef.current += 1;
    };
  }, [browse]);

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
