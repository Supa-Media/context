import { useMemo } from "react";
import { cloudIdOf } from "../cloudId";
import { useDeviceSearch, useMirrorPaths } from "../../offline/useDeviceSearch";
import { recentPaths, type HistoryState } from "../files/history";
import { itemsFromListings, itemsFromPaths, recentItems, type ListingRows, type NoteNaming } from "../files/palette";
import { useContextSearch } from "../files/useContextSearch";
import type { ConsoleContext, ConsoleData } from "../types";
import { scopePrefix } from "./SearchScope";
import { useHomeAsk } from "../home/useHomeAsk";
import { useHomeSource } from "../home/useHomeSource";
import { useAccountRecents } from "../home/useHomePlaces";
import { guessOrder } from "../search/guesses";

/**
 * What the ⌘K palette searches and lists: the whole context through the
 * bucket or the device's mirror, and the loaded names. Lifted out of the
 * console layout whole, in the order its hooks always ran.
 */
export function usePaletteSearch({
  data,
  insideContext,
  current,
  paletteOpen,
  history,
  scope = null,
  phone = false,
}: {
  data: ConsoleData;
  insideContext: boolean;
  current: ConsoleContext | null;
  paletteOpen: boolean;
  /** Where this context has been, for what an untyped search lists. */
  history?: HistoryState;
  /**
   * The folder a phone's "Search in <folder>" narrowed this to, or `null` for
   * the whole workspace. Everything below is narrowed the same way: the
   * bucket's search by its own prefix, the device's copy and the loaded names
   * by the same path test.
   */
  scope?: string | null;
  /** A phone, whose search also finds folders and tags (`SearchLookIn.tsx`). */
  phone?: boolean;
}) {
  /*
    Whole-context search, behind the same palette that filters what is loaded.
    `null` while no context is selected — an all-contexts route has no single
    bucket to ask, so the palette falls back to filtering listings, which is
    what it did everywhere before this.
  */
  /*
    …and the same search over the copy of this context on the device, which
    answers when the device is offline or the bucket does not — see
    `useContextSearch` for when, and `mirrorSearch.ts` for what it reads.
  */
  const wholeDeviceSearch = useDeviceSearch(insideContext ? cloudIdOf(current) : null, current?.role);
  const deviceSearch = useMemo(
    () =>
      wholeDeviceSearch === null || scope === null
        ? wholeDeviceSearch
        : async (query: string, stale?: () => boolean) => {
            const answer = await wholeDeviceSearch(query, stale);
            return answer === null
              ? null
              : { ...answer, hits: answer.hits.filter((hit) => hit.path.startsWith(scopePrefix(scope))) };
          },
    [wholeDeviceSearch, scope],
  );
  const reachability = data.files.sync?.reachability ?? "unknown";
  const mirrorStatus = data.files.sync?.mirror;
  const device = useMemo(
    () =>
      deviceSearch === null
        ? null
        : { reachability, status: mirrorStatus, search: deviceSearch },
    [deviceSearch, reachability, mirrorStatus],
  );
  const wholeSearch = data.files.search;
  const scopedSearch = useMemo(
    () =>
      wholeSearch === undefined || scope === null
        ? wholeSearch
        : (query: string) => wholeSearch(query, scopePrefix(scope)),
    [wholeSearch, scope],
  );
  const searched = useContextSearch(insideContext ? (scopedSearch ?? null) : null, device);
  /*
    Rows named the way the note is: its title from the bodies the browser
    holds, and the workspace's own name for the top of it ("@context" on the
    homepage) rather than a lone `/`.
  */
  const heldNotes = data.files.heldNotes;
  const root = current?.displayName;
  const naming = useMemo<NoteNaming>(
    () => ({ texts: heldNotes, ...(root === undefined ? {} : { root }) }),
    [heldNotes, root],
  );
  const search = useMemo(
    () =>
      root === undefined
        ? searched
        : {
            ...searched,
            items: searched.items.map((item) =>
              item.kind === "note" && item.detail === undefined ? { ...item, detail: root } : item,
            ),
          },
    [searched, root],
  );
  /*
    Quick open by name, offline, over every note the mirror holds rather than
    only the folders that had been expanded before the signal went.
  */
  const mirrorPaths = useMirrorPaths(
    insideContext ? cloudIdOf(current) : null,
    current?.role,
    paletteOpen && reachability === "offline",
  );
  const listings = data.files.listings;
  const names = data.files.deviceNames;
  /*
    Each folder's rows, kept while search is open: bots write to a busy
    workspace all day, and one folder changing must not remake every row of it
    under somebody typing. A new `naming` is new rows, and closing drops them.
  */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `naming` and `paletteOpen` are when to start again.
  const rows = useMemo<ListingRows>(() => new WeakMap(), [naming, paletteOpen]);
  const paletteItems = useMemo(() => {
    if (!paletteOpen) return [];
    const all = itemsFromPaths(names === undefined || names.paths.length === 0 ? mirrorPaths : names.paths, itemsFromListings(listings, naming, rows), naming, names?.folders);
    return scope === null
      ? all
      : all.filter((item) => item.kind === "command" || item.id.startsWith(scopePrefix(scope)));
  }, [paletteOpen, mirrorPaths, names, listings, naming, rows, scope]);
  /*
    An untyped search lists the notes somebody was just in: for a signed-in
    person their own Recent, the list phone Home draws, so every tab and
    device agrees and an agent clicking around a tab adds nothing to it
    (owner, 2026-10-17). A visitor, or a Recent not answered yet, gets where
    this tab has been.
  */
  const signedIn = data.visitor === undefined && current?.role !== undefined;
  const accountRecents = useAccountRecents(cloudIdOf(current), insideContext && signedIn);
  const openPath = data.files.selectedPath ?? null;
  const recent = useMemo(() => {
    if (!paletteOpen || !insideContext) return [];
    if (accountRecents !== null) {
      /*
        Guesses, best first: how often and how lately they opened each note,
        what they wrote in, and the notes the one on screen links to
        (`search/guesses.ts`). Read from what is stored; nothing is recorded.
      */
      const now = Date.now();
      const openText = openPath === null ? undefined : heldNotes?.[openPath];
      const order = guessOrder({
        rows: accountRecents,
        now,
        openPath,
        ...(openText === undefined ? {} : { openText }),
        paths: paletteItems.flatMap((item) => (item.kind === "note" ? [item.id] : [])),
      });
      // No "You opened 7:35" under each row: the list says nothing about itself (owner, 2026-11-04).
      return recentItems(order, paletteItems, naming);
    }
    return history === undefined ? [] : recentItems(recentPaths(history), paletteItems, naming);
  }, [paletteOpen, history, insideContext, paletteItems, naming, accountRecents, openPath, heldNotes]);
  /*
    Every folder and tag in this workspace, for a phone's search: this
    device's copy, read only while search is open on a phone.
  */
  const places = useHomeSource(
    phone && paletteOpen && insideContext ? cloudIdOf(current) ?? undefined : null,
    current?.role,
    listings,
    undefined,
    useHomeAsk({ names, tagged: true }),
  );
  return { search, paletteItems, recent, places };
}

export type PaletteSearch = ReturnType<typeof usePaletteSearch>;
