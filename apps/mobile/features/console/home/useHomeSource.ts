import { useEffect, useMemo, useState } from "react";
import { currentEpoch } from "../../offline/epoch";
import { readIndex, treeOf } from "../../offline/mirror";
import { onMirrorListed, onMirrorNotesChanged } from "../../offline/mirrorEvents";
import { mirroredListNotes } from "../../offline/mirrorLists";
import { openSavedCopies } from "../../offline/savedCopies";
import { allTagsOf } from "../files/folderPage/taskProps";
import { isMarkdown } from "../files/paths";
import { sortOfListing, useWorkspaceSort } from "../files/listingOrder";
import type { FolderListing } from "../files/types";
import { visibilityTierForRole } from "../visibility";
import { noteTitle, type FolderFacts, type HomeNote } from "./homeModel";

export interface HomeSource {
  notes: HomeNote[];
  folders: string[];
  shared: ReadonlySet<string>;
  /** Each listed folder's job and saved order, for the order Home draws them in. */
  folderFacts?: ReadonlyMap<string, FolderFacts>;
  /**
   * The top-level folders the root's listing names, when it is whole: the
   * rows the sidebar draws. Home draws no other folder at the top.
   */
  topFolders?: ReadonlySet<string>;
  /** Its notes carry no time of their own, as on a Mac: they are listed by name instead of by day. */
  undated?: boolean;
  /** Set when the Mac that holds the notes did not say what they are: asks it again. */
  retry?: () => void;
  /** Asked again, and not answered yet. */
  asking?: boolean;
  /** The top level's Sort setting (`listingOrder.ts`). */
  sort?: import("@context/shared/src/listingSort.cjs").ListingSort | null;
}

const EMPTY: HomeSource = { notes: [], folders: [], shared: new Set() };

/**
 * What the phone's Home is built from: every note and folder in this
 * workspace, from this device's copy of it.
 *
 * The mirror is read at exactly the clearance the role gives — the rule every
 * mirror reader keeps (`mirrorLists.ts`), so a `team` reader never counts a
 * note filed at `private`. Titles, first lines and tags come from the notes'
 * own frontmatter through `mirroredListNotes`, which keeps them keyed by etag,
 * so a redraw after one note changes re-reads that note and nothing else. An
 * encrypted note still counts; its title is its file name, because its
 * frontmatter is inside the envelope.
 *
 * Where there is no copy on the device yet (a first launch, a visitor on the
 * homepage), the folders the console has already listed stand in: counts are
 * then what has been listed, which is what the tree itself would say. With
 * `null` for a workspace nobody is asking, and it is empty. `undefined` is a
 * workspace asked for that this device keeps no cloud copy of, as one hosted
 * on a Mac: the listings answer for it.
 */
export function useHomeSource(
  workspaceId: string | null | undefined,
  role: string | undefined,
  listings: Readonly<Record<string, FolderListing | undefined>>,
  /** Every note's path, where the workspace keeps no copy on this device to read them from (one on a Mac). */
  everyPath?: readonly string[],
): HomeSource {
  const tier = visibilityTierForRole(role);
  const [mirrored, setMirrored] = useState<HomeSource | null>(null);

  useEffect(() => {
    setMirrored(null);
    if (workspaceId == null || tier === "unknown") return;
    let cancelled = false;
    let running = false;
    let again = false;
    const epoch = currentEpoch();
    const load = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const store = await openSavedCopies();
        if (store === null || cancelled) return;
        const index = await readIndex(store, tier, workspaceId);
        if (index === null || cancelled) return;
        const listed = await mirroredListNotes(store, tier, workspaceId, "", true);
        // A sign-out while this was reading: the names belong to a session that is over.
        if (cancelled || epoch !== currentEpoch()) return;
        const read = new Map((listed?.notes ?? []).map((note) => [note.path, note]));
        const notes: HomeNote[] = [];
        for (const entry of index.entries.values()) {
          if (!isMarkdown(entry.path)) continue;
          const note = read.get(entry.path);
          notes.push({
            path: entry.path,
            ...(entry.updatedAt === undefined ? {} : { updatedAt: entry.updatedAt }),
            title: noteTitle(entry.path, note?.properties.title, note?.heading),
            noteType: note?.properties.type,
            lede: note?.lede ?? null,
            tags: note === undefined ? [] : allTagsOf(note),
          });
        }
        const tree = treeOf(index);
        const shared = new Set<string>();
        for (const [folder, listing] of tree) if (listing.folderDefault === "team") shared.add(folder);
        setMirrored({ notes, folders: [...tree.keys()], shared });
      } catch {
        // No copy on the device is the listings' answer below, not an error on Home.
      } finally {
        running = false;
        if (again && !cancelled) {
          again = false;
          void load();
        }
      }
    };
    void load();
    const mine = (changed: string) => {
      if (changed === workspaceId) void load();
    };
    const stopListed = onMirrorListed(mine);
    const stopNotes = onMirrorNotesChanged(mine);
    return () => {
      cancelled = true;
      stopListed();
      stopNotes();
    };
  }, [workspaceId, tier]);

  // `null` is nobody asking, on every screen but a phone's: a row for each note would be made and never drawn.
  const asked = workspaceId !== null;
  const listed = useMemo<HomeSource>(() => {
    if (!asked) return EMPTY;
    const notes: HomeNote[] = [];
    const folders = new Set<string>();
    const shared = new Set<string>();
    for (const listing of Object.values(listings)) {
      if (listing === undefined) continue;
      if (listing.path !== "") folders.add(listing.path);
      if (listing.path !== "" && listing.folderDefault === "team") shared.add(listing.path);
      for (const entry of listing.entries) {
        if (entry.kind === "folder") {
          folders.add(entry.path);
          if (entry.visibility === "team") shared.add(entry.path);
        } else if (isMarkdown(entry.name)) {
          notes.push({
            path: entry.path,
            ...(entry.updatedAt === undefined ? {} : { updatedAt: entry.updatedAt }),
            title: noteTitle(entry.path, undefined, undefined),
            lede: null,
            tags: [],
          });
        }
      }
    }
    if (everyPath !== undefined) {
      const held = new Set(notes.map((note) => note.path));
      for (const path of everyPath) {
        if (!held.has(path) && isMarkdown(path)) notes.push({ path, title: noteTitle(path, undefined, undefined), lede: null, tags: [] });
      }
    }
    if (notes.length === 0 && folders.size === 0 && everyPath === undefined) return EMPTY;
    return { notes, folders: [...folders], shared, ...(everyPath === undefined ? {} : { undated: true }) };
  }, [asked, listings, everyPath]);

  /*
    The device's copy has no jobs or order on its folders, so they always come
    from the listings the console holds (the root's is the one Home draws).
  */
  const folderFacts = useMemo(() => {
    const facts = new Map<string, FolderFacts>();
    if (!asked) return facts;
    for (const listing of Object.values(listings)) {
      for (const entry of listing?.entries ?? []) {
        if (entry.kind !== "folder") continue;
        facts.set(entry.path, {
          ...(entry.role === undefined ? {} : { role: entry.role }),
          ...(entry.order === undefined ? {} : { order: entry.order }),
          ...(entry.updatedAt === undefined ? {} : { updatedAt: entry.updatedAt }),
          ...(entry.createdAt === undefined ? {} : { createdAt: entry.createdAt }),
        });
      }
    }
    return facts;
  }, [asked, listings]);

  /*
    Which folders are at the top is the tree's answer, as for the sidebar
    ("when connected to the internet we should always be using server",
    owner 2026-10-08). The device's copy only fills in what the root's
    listing cannot say: a copy that still holds a folder since moved (a
    Website nested under Areas, Dev2 2026-10-30) drew it at the top of Home
    though the sidebar had none.
  */
  const root = listings[""];
  const topFolders = useMemo(
    () =>
      root === undefined || root.truncated
        ? undefined
        : new Set(root.entries.filter((entry) => entry.kind === "folder").map((entry) => entry.path)),
    [root],
  );

  const workspaceSort = useWorkspaceSort();
  const sort = sortOfListing(root ?? { path: "" }, workspaceSort);
  const source = mirrored ?? listed;
  return useMemo(
    () => ({ ...source, folderFacts, sort, ...(topFolders === undefined ? {} : { topFolders }) }),
    [source, folderFacts, sort, topFolders],
  );
}
