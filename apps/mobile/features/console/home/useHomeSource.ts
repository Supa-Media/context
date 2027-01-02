import { useEffect, useMemo, useRef, useState } from "react";
import { currentEpoch } from "../../offline/epoch";
import { readIndex, treeOf } from "../../offline/mirror";
import type { MirrorEntry } from "../../offline/mirrorIndex";
import { onMirrorListed, onMirrorNotesChanged } from "../../offline/mirrorEvents";
import { mirroredListNotes } from "../../offline/mirrorLists";
import { openSavedCopies } from "../../offline/savedCopies";
import type { ListNote } from "../files/listBlock/model";
import { allTagsOf } from "../files/folderPage/taskProps";
import { isMarkdown } from "../files/paths";
import { sortOfListing, useWorkspaceSort } from "../files/listingOrder";
import type { FileEntry, FolderListing } from "../files/types";
import { during } from "../../observability/timing/stalls";
import { visibilityTierForRole } from "../visibility";
import type { DeviceHome, Drawn } from "./deviceHome";
import type { HomeQuestion } from "./useHomeAsk";
import { noteTitle, type FolderFacts, type HomeNote } from "./homeModel";

export interface HomeSource {
  /** Every note, or on a phone that can be asked for some, the ones its pages draw (`deviceHome.ts`). */
  notes: HomeNote[];
  /** Every note's path, where `notes` is some of them. */
  paths?: readonly string[];
  /** How many notes are meetings, where `notes` is some of them. */
  meetings?: () => number;
  folders: readonly string[];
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
  /**
   * Whether these are the notes of this workspace that the question on screen named. `false` while they are still those
   * of the last question, or a stand-in: Home's page waits for the answer (`homeNeeds.ts`).
   */
  settled?: boolean;
  /** The top level's Sort setting (`listingOrder.ts`). */
  sort?: import("@context/shared/src/listingSort.cjs").ListingSort | null;
}

// A browser keeps no copy, so its build leaves out the part that reads one.
const reader = process.env.EXPO_OS === "web" ? undefined : (require("./deviceHome") as typeof import("./deviceHome")); // eslint-disable-line @typescript-eslint/no-require-imports

const EMPTY: HomeSource = { notes: [], folders: [], shared: new Set() };

/** The least between two reads of the whole list, so a phone that is syncing still answers taps. */
export const HOME_REST_MS = 1_500;

/** What a row was made from, and the row: the same one is handed out until one of those is different. */
const made = new WeakMap<MirrorEntry, { properties?: ListNote["properties"]; heading?: string | null; row: HomeNote }>();

function homeNoteOf(entry: MirrorEntry, note: ListNote | undefined): HomeNote {
  const known = made.get(entry);
  // Read again, a note's properties are a new object, whatever it was that changed in it.
  if (known !== undefined && known.properties === note?.properties && known.heading === note?.heading) return known.row;
  const row: HomeNote = {
    path: entry.path,
    ...(entry.updatedAt === undefined ? {} : { updatedAt: entry.updatedAt }),
    title: noteTitle(entry.path, note?.properties.title, note?.heading),
    noteType: note?.properties.type,
    lede: note?.lede ?? null,
    tags: note === undefined ? [] : allTagsOf(note),
    ...(note === undefined ? { unread: true as const } : {}),
  };
  made.set(entry, { properties: note?.properties, heading: note?.heading, row });
  return row;
}

function sameSource(a: HomeSource, b: HomeSource): boolean {
  return (
    a.notes.length === b.notes.length &&
    a.folders.length === b.folders.length &&
    a.shared.size === b.shared.size &&
    a.notes.every((note, at) => note === b.notes[at]) &&
    a.folders.every((folder, at) => folder === b.folders[at]) &&
    [...a.shared].every((folder) => b.shared.has(folder))
  );
}

type FolderRow = FileEntry;

const factsOf = (row: FolderRow): FolderFacts => ({
  ...(row.role === undefined ? {} : { role: row.role }),
  ...(row.order === undefined ? {} : { order: row.order }),
  ...(row.updatedAt === undefined ? {} : { updatedAt: row.updatedAt }),
  ...(row.createdAt === undefined ? {} : { createdAt: row.createdAt }),
});

const sameFolder = (a: FolderRow, b: FolderRow): boolean =>
  a === b || (a.path === b.path && a.role === b.role && a.order === b.order && a.updatedAt === b.updatedAt && a.createdAt === b.createdAt);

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
  /** What is on the phone's pages: its copy is asked for that, and not read whole. */
  question?: HomeQuestion,
): HomeSource {
  const tier = visibilityTierForRole(role);
  const [mirrored, setMirrored] = useState<HomeSource | null>(null);
  const [device, setDevice] = useState<DeviceHome | null>(null);
  /** The last question this device answered: notes read for another may not have the ones this one names. */
  const [read, setRead] = useState<{ key: string | undefined } | null>(null);
  // Another workspace, or another clearance: none of the last one's rows are drawn, not even once.
  const of = `${workspaceId ?? ""} ${tier}`;
  const [readOf, setReadOf] = useState(of);
  if (readOf !== of) {
    setReadOf(of);
    setMirrored(null);
    setDevice(null);
    setRead(null);
  }
  /** The names were here for the notes this device read: none after that is that they went, and no wait. */
  const named = useRef<string | null>(null);
  const asking = useRef(question);
  asking.current = question;
  const askAgain = useRef(() => {});

  useEffect(() => {
    if (workspaceId == null || tier === "unknown") return;
    let cancelled = false;
    let running = false;
    let again = false;
    /** Another question was asked while the last was being answered. */
    let urgent = false;
    let reading = false;
    let drawn: ReadonlyMap<string, Drawn> = new Map();
    let resting: ReturnType<typeof setTimeout> | undefined;
    const epoch = currentEpoch();
    const load = async () => {
      if (running || resting !== undefined) {
        again = true;
        return;
      }
      running = true;
      urgent = false;
      const ask = asking.current;
      try {
        const store = await openSavedCopies();
        if (store === null || cancelled) return;
        const some = ask === undefined ? undefined : await reader?.readDeviceHome(store, tier, workspaceId, ask, drawn);
        if (cancelled || epoch !== currentEpoch()) return;
        if (reader !== undefined && some !== undefined) {
          const before = drawn;
          drawn = some.drawn;
          const same = before.size === drawn.size && some.notes.every((note) => before.get(note.path)?.row === note);
          setDevice((was) => (was !== null && same && was.meetings.join("\n") === some.meetings.join("\n") ? was : { notes: some.notes, meetings: some.meetings, count: some.count }));
          if (!reading) {
            reading = true;
            void reader.readUnread(store, tier, workspaceId, () => cancelled || epoch !== currentEpoch()).catch(() => false).then((any) => {
              reading = false;
              if (any && !cancelled) void load();
            });
          }
          return;
        }
        const index = await readIndex(store, tier, workspaceId);
        if (index === null || cancelled) return;
        const listed = await mirroredListNotes(store, tier, workspaceId, "", true);
        // A sign-out while this was reading: the names belong to a session that is over.
        if (cancelled || epoch !== currentEpoch()) return;
        const tree = treeOf(index);
        const next = during("home", () => {
          const read = new Map((listed?.notes ?? []).map((note) => [note.path, note]));
          const notes: HomeNote[] = [];
          for (const entry of index.entries.values()) if (isMarkdown(entry.path)) notes.push(homeNoteOf(entry, read.get(entry.path)));
          const shared = new Set<string>();
          for (const [folder, listing] of tree) if (listing.folderDefault === "team") shared.add(folder);
          return { notes, folders: [...tree.keys()], shared };
        });
        // What is drawn from it is worked out again only when something in it is different.
        setMirrored((was) => (was !== null && sameSource(was, next) ? was : next));
      } catch {
        // No copy on the device is the listings' answer below, not an error on Home.
      } finally {
        running = false;
        if (!cancelled) setRead((was) => (was !== null && was.key === ask?.key ? was : { key: ask?.key }));
        // A sync says so once for every batch it saves, and each answer reads the whole list: with a rest between.
        if (!cancelled && urgent) void load();
        else if (!cancelled) {
          resting = setTimeout(() => {
            resting = undefined;
            if (!again) return;
            again = false;
            void load();
          }, HOME_REST_MS);
        }
      }
    };
    // The rest is for a sync, which says so over and over. Somebody waiting for a page is not made to.
    askAgain.current = () => {
      clearTimeout(resting);
      resting = undefined;
      again = false;
      urgent = running;
      void load();
    };
    void load();
    const mine = (changed: string) => {
      if (changed === workspaceId) void load();
    };
    const stopListed = onMirrorListed(mine);
    const stopNotes = onMirrorNotesChanged(mine);
    return () => {
      cancelled = true;
      askAgain.current = () => {};
      clearTimeout(resting);
      stopListed();
      stopNotes();
    };
  }, [workspaceId, tier]);

  const key = question?.key;
  const askedFirst = useRef(key);
  useEffect(() => {
    if (askedFirst.current !== key) askAgain.current();
    askedFirst.current = key;
  }, [key]);

  // `null` is nobody asking, on every screen but a phone's: a row for each note would be made and never drawn.
  const asked = workspaceId !== null;
  // The device's copy answers once it is read, and then these are never drawn.
  // Without the names its counts would all say nothing: the listings stand in until both are here.
  const names = question?.names;
  const answered = device !== null && names !== undefined && (names.paths.length > 0 || device.notes.length === 0);
  if (answered && device.notes.length > 0) named.current = of;
  const ready = question?.settled !== false && read !== null && read.key === question?.key && (device === null || answered || named.current === of);
  const settled = workspaceId == null || ready;
  const standIn = mirrored === null && !answered;
  const listed = useMemo<HomeSource>(() => {
    if (!asked || !standIn) return EMPTY;
    const notes: HomeNote[] = [];
    // Where a copy is coming, its tags are. Where none is kept, these rows are all there will be.
    const unread = workspaceId != null && reader !== undefined ? { unread: true as const } : {};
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
            ...unread,
          });
        }
      }
    }
    if (everyPath !== undefined) {
      const held = new Set(notes.map((note) => note.path));
      for (const path of everyPath) {
        if (!held.has(path) && isMarkdown(path)) notes.push({ path, title: noteTitle(path, undefined, undefined), lede: null, tags: [], ...unread });
      }
    }
    if (notes.length === 0 && folders.size === 0 && everyPath === undefined) return EMPTY;
    return { notes, folders: [...folders], shared, ...(everyPath === undefined ? {} : { undated: true }) };
  }, [asked, workspaceId, standIn, listings, everyPath]);

  /*
    The device's copy has no jobs or order on its folders, so they always come
    from the listings the console holds (the root's is the one Home draws).
  */
  const lastFacts = useRef<{ rows: FolderRow[]; facts: ReadonlyMap<string, FolderFacts> }>({ rows: [], facts: new Map() });
  const folderFacts = useMemo(() => {
    const rows: FolderRow[] = [];
    if (asked) for (const listing of Object.values(listings)) for (const entry of listing?.entries ?? []) if (entry.kind === "folder") rows.push(entry);
    const last = lastFacts.current;
    // A note changed and no folder did: the same facts, so nothing drawn from them is drawn again.
    if (rows.length === last.rows.length && rows.every((row, at) => sameFolder(row, last.rows[at]!))) return last.facts;
    const facts = new Map(rows.map((row) => [row.path, factsOf(row)]));
    lastFacts.current = { rows, facts };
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
  const some = useMemo<HomeSource | null>(() => {
    if (device === null || names === undefined || !answered) return null;
    const paths = names.paths.filter(isMarkdown);
    let held: number | undefined;
    return { notes: device.notes, paths, meetings: () => (held ??= device.count(paths)), folders: names.folders, shared: new Set() };
  }, [device, names, answered]);
  const source = some ?? mirrored ?? listed;
  return useMemo(
    () => ({ ...source, folderFacts, sort, settled, ...(topFolders === undefined ? {} : { topFolders }) }),
    [source, folderFacts, sort, settled, topFolders],
  );
}
