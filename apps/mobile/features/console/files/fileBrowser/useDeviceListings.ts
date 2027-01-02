import { useCallback, useEffect, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { MirroredTree } from "../../../offline/mirror";
import { onMirrorListed, onMirrorNotesChanged } from "../../../offline/mirrorEvents";
import type { OfflineNotes } from "../../../offline/useOfflineNotes";
import { beforeFolderMoves } from "../../../offline/outboxPaths";
import { NO_NAMES, withoutNames, type DeviceNames } from "../../../offline/deviceNames";
import { during } from "../../../observability/timing/stalls";
import { adoptMirroredTree, stampLiveFolders } from "./liveListing";
import type { Listings } from "./types";

/** How often the names of every note are read again while a sync runs. Links and addresses read them; no list does. */
export const DEVICE_NAMES_REST_MS = 3_000;

/**
 * The listings this device holds, laid under what the server says.
 *
 * Where the copy can answer by folder (the phone's database) only the folders
 * on screen are read, when they come on screen and again when a sync changes
 * the copy. Where it cannot, the whole tree is laid at once, as it always was.
 */
export function useDeviceListings({
  workspaceId, tier, bucketListings, listedAtRef, offlineRef, isCurrent, setListings, setDeviceNames,
}: {
  workspaceId: string | null;
  /** What this person may read here: another is another copy, and the names of the last go at once. */
  tier: string | undefined;
  /** By the names the server and this device's copy have them under, without the changes waiting to be sent. */
  bucketListings: Listings;
  listedAtRef: MutableRefObject<Map<string, number>>;
  offlineRef: MutableRefObject<OfflineNotes>;
  isCurrent: () => boolean;
  setListings: Dispatch<SetStateAction<Listings>>;
  setDeviceNames: Dispatch<SetStateAction<DeviceNames>>;
}) {
  const drawn = useRef(bucketListings);
  drawn.current = bucketListings;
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
    async (shown: string) => {
      const folder = beforeFolderMoves(offlineRef.current.outbox, shown);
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

  /** Read the names again, now or when the last reading has rested. */
  const readNames = useRef(() => {});
  /** The folders the server would not list, and when it said so. */
  const withheld = useRef(new Map<string, number>());
  /* Every note and folder by name, for what needs more than the folders on screen (`deviceNames.ts`). */
  useEffect(() => {
    setDeviceNames(NO_NAMES);
    withheld.current.clear();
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
      }, DEVICE_NAMES_REST_MS);
      const names = await offlineRef.current.cachedNames(workspaceId).catch(() => undefined);
      if (stopped || names === undefined || !isCurrent() || refusedRoot.current) return;
      // A folder the server would not list stays unnamed until it does, or a walk begun since says what is there.
      let held: DeviceNames = names;
      for (const [folder, at] of withheld.current) {
        if (names.listedAt > at) withheld.current.delete(folder);
        else held = withoutNames(held, folder);
      }
      setDeviceNames((current) => (sameNames(current.paths, held.paths) && sameNames(current.folders, held.folders) ? current : { paths: held.paths, folders: held.folders }));
    };
    readNames.current = () => void read();
    void read();
    const mine = (changed: string) => {
      if (changed === workspaceId) void read();
    };
    const stopListed = onMirrorListed(mine);
    // A note can enter this copy with no walk: made here and sent, or opened before a walk named it.
    const stopNotes = onMirrorNotesChanged(mine);
    return () => {
      stopped = true;
      readNames.current = () => {};
      clearTimeout(resting);
      stopListed();
      stopNotes();
    };
  }, [isCurrent, offlineRef, setDeviceNames, tier, workspaceId]);

  /**
   * The server answered for `folder`. What it refuses, or no
   * longer has, this device does not name either; the top refused, nothing held here is drawn until it answers again.
   */
  const answered = useCallback((folder: string, refused: boolean, gone = refused) => {
    if (folder !== "") {
      if (gone) {
        withheld.current.set(folder, Date.now());
        setDeviceNames((current) => withoutNames(current, folder));
      } else if (withheld.current.delete(folder)) readNames.current();
      return;
    }
    const before = refusedRoot.current;
    refusedRoot.current = refused;
    if (refused) setDeviceNames(NO_NAMES);
    else if (before) readNames.current();
  }, [setDeviceNames]);

  return useMemo(() => ({ drawFromDevice, drawOpening, answered }), [drawFromDevice, drawOpening, answered]);
}

const sameNames = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((name, at) => name === b[at]);
