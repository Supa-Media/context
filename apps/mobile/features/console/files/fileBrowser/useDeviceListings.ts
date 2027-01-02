import { useCallback, useEffect, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { MirroredTree } from "../../../offline/mirror";
import { onMirrorListed } from "../../../offline/mirrorEvents";
import type { OfflineNotes } from "../../../offline/useOfflineNotes";
import { during } from "../../../observability/timing/stalls";
import { adoptMirroredTree, stampLiveFolders } from "./liveListing";
import type { Listings } from "./types";

/** How often the names of every note are read again while a sync runs. Links and addresses read them; no list does. */
export const DEVICE_PATHS_REST_MS = 30_000;

/**
 * The listings this device holds, laid under what the server says.
 *
 * Where the copy can answer by folder (the phone's database) only the folders
 * on screen are read, when they come on screen and again when a sync changes
 * the copy. Where it cannot, the whole tree is laid at once, as it always was.
 */
export function useDeviceListings({
  workspaceId, tier, listings, listedAtRef, offlineRef, isCurrent, setListings, setDevicePaths,
}: {
  workspaceId: string | null;
  /** What this person may read here: another is another copy, and the names of the last go at once. */
  tier: string | undefined;
  listings: Listings;
  listedAtRef: MutableRefObject<Map<string, number>>;
  offlineRef: MutableRefObject<OfflineNotes>;
  isCurrent: () => boolean;
  setListings: Dispatch<SetStateAction<Listings>>;
  setDevicePaths: Dispatch<SetStateAction<readonly string[]>>;
}) {
  const drawn = useRef(listings);
  drawn.current = listings;
  /** The server would not show this workspace: nothing the device holds of it is drawn either. */
  const refusedRoot = useRef(false);

  /**
   * `fromDevice` is a copy read because nothing was on screen: it fills only
   * folders nothing has listed yet, because anything already here came from the
   * server this session. Otherwise it is a walk the mirror just committed; see
   * `adoptMirroredTree` for what a complete walk and a partial one may replace.
   */
  const adopt = useCallback(
    (tree: MirroredTree, fromDevice: boolean, asked?: ReadonlySet<string>) => {
      const listedAt = listedAtRef.current;
      setListings((current) => {
        if (!isCurrent() || refusedRoot.current) return current;
        const next = during("adopt", () => adoptMirroredTree(current, tree, listedAt, fromDevice, asked));
        stampLiveFolders(next, tree, listedAt);
        return next;
      });
    },
    [isCurrent, listedAtRef, setListings],
  );

  /** Draw a folder nothing is on screen for yet. Nothing where the whole tree is laid instead. */
  const drawFromDevice = useCallback(
    async (folder: string) => {
      if (workspaceId === null || drawn.current[folder] !== undefined) return;
      const tree = await offlineRef.current.cachedFolders(workspaceId, [folder]).catch(() => undefined);
      if (tree !== undefined && isCurrent()) adopt(tree, true, new Set([folder]));
    },
    [adopt, isCurrent, offlineRef, workspaceId],
  );

  /** What the device holds for a workspace just opened. `false` when that is nothing. */
  const drawOpening = useCallback(
    async (): Promise<boolean> => {
      if (workspaceId === null) return false;
      const top = await offlineRef.current.cachedFolders(workspaceId, [""]).catch(() => undefined);
      const tree = top ?? (await offlineRef.current.cachedTree(workspaceId).catch(() => null));
      if (!isCurrent() || tree === null || refusedRoot.current) return false;
      adopt(tree, true, top === undefined ? undefined : new Set([""]));
      return true;
    },
    [adopt, isCurrent, offlineRef, workspaceId],
  );

  /*
    Redraw from the device whenever the mirror commits a new listing of this
    context: its own five-minute pass, or the refresh the opening asked for.
    That is how a folder another person or an agent created appears without
    anybody reloading.
  */
  useEffect(() => {
    if (workspaceId === null) return;
    let latest = 0;
    return onMirrorListed((listed) => {
      if (listed !== workspaceId) return;
      const ticket = (latest += 1);
      void (async () => {
        const asked = new Set(["", ...Object.keys(drawn.current)]);
        const some = await offlineRef.current.cachedFolders(workspaceId, [...asked]).catch(() => undefined);
        const tree = some ?? (await offlineRef.current.cachedTree(workspaceId));
        if (isCurrent() && tree !== null && ticket === latest) adopt(tree, false, some === undefined ? undefined : asked);
      })().catch(() => {});
    });
  }, [adopt, isCurrent, offlineRef, workspaceId]);

  /* Every note's name, for links and addresses, now that the listings hold only what is on screen. */
  useEffect(() => {
    setDevicePaths(NONE);
    if (workspaceId === null) return;
    let stopped = false;
    let resting: ReturnType<typeof setTimeout> | undefined;
    let again = false;
    const read = async () => {
      if (resting !== undefined) {
        again = true;
        return;
      }
      resting = setTimeout(() => {
        resting = undefined;
        if (!again) return;
        again = false;
        void read();
      }, DEVICE_PATHS_REST_MS);
      const paths = await offlineRef.current.cachedPaths(workspaceId).catch(() => undefined);
      if (stopped || paths === undefined || !isCurrent() || refusedRoot.current) return;
      setDevicePaths((current) => (current.length === paths.length && paths.every((path, at) => path === current[at]) ? current : paths));
    };
    void read();
    const stop = onMirrorListed((listed) => {
      if (listed === workspaceId) void read();
    });
    return () => {
      stopped = true;
      clearTimeout(resting);
      stop();
    };
  }, [isCurrent, offlineRef, setDevicePaths, tier, workspaceId]);

  /** The server answered for the top: refused, and nothing the device holds of it is drawn until it answers again. */
  const rootAnswered = useCallback((refused: boolean) => {
    refusedRoot.current = refused;
    if (refused) setDevicePaths(NONE);
  }, [setDevicePaths]);

  return useMemo(() => ({ drawFromDevice, drawOpening, rootAnswered }), [drawFromDevice, drawOpening, rootAnswered]);
}

const NONE: readonly string[] = [];
