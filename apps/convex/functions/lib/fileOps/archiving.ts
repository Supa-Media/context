/**
 * Archiving: the destructive-looking action people should reach for, which is
 * not destructive. The note or folder moves, intact, into the folder doing
 * the Archive's job, and moving it back restores it.
 *
 * Split out of `lib/fileOps/deleting.ts`; `lib/fileOps.ts` re-exports it, and
 * that file's header holds the rules every operation keeps.
 *
 * **Archive keeps the workspace's shape** (owner, 2026-10-18;
 * `archiveMirror.cjs`, `docs/decisions/app-and-console/folder-jobs.md`):
 * `Projects/launch` lands at `Archive/Projects/launch`, beside every other
 * project archived before it. It used to land under a folder named for the
 * millisecond (`Archive/2026-10-15T22-16-49-545Z/...`), so finding every
 * archived project meant opening each date. A name already in Archive is
 * merged into, and a note whose name is taken arrives numbered,
 * `notes (2).md`; nothing is overwritten (`mergeInto`).
 *
 * Same destination as the gateway's `archive_note`: one resolver for the
 * folder (the one doing the Archive's job, `treeJobs`, else the rules'
 * `archiveRoot`) and one for the path (`archiveDestination`), so Claude and the
 * console never file the same note in two places. A context with no archive
 * folder is told so rather than given one nobody chose.
 */

import { archiveDestination, isArchiveStamp, mergeInto, numberedName } from "@context/shared/src/archiveMirror.cjs";
import { type FolderJobs, jobPath } from "@context/shared/src/folderRoles.cjs";
import { canSee, foldPath, visibilityOf } from "../privacy";
import { archiveRoot, archiveRoots, insideArchive } from "../archiveRoots";
import { type Clearance, clearanceOf } from "../clearance";
import { type FileStore } from "./store";
import { assertNoNameTwin, assertNotProtectedFolder, type NameGuardCache } from "./nameTwins";
import { assertWritablePath } from "./writing";
import { fileInTree, treeJobs } from "./treeChecks";
import { FileOpError, notFound } from "./errors";
import { mayLandIn } from "./moveRules";
import { requirePath } from "./paths";
import { loadPrivacyState } from "./privacyState";
import { isFolder, namesListing } from "./walk";
import { type MoveResult, movePath } from "./moving";
import { ARCHIVE_REFUSALS, isMoveRefusal } from "./refusals";

/** Pages of a folder's direct children read for a merge: far past any real folder, a bound on a loop. */
const CHILD_PAGES = 50;

interface ChildEntry {
  name: string;
  kind: "file" | "folder";
}

/** The names directly in `folder`, as the tree lists them (`namesListing`). A listing cut off at its page cap refuses. */
async function childNames(store: FileStore, folder: string): Promise<string[]> {
  const entry = await childListing(store, folder);
  return [...entry.keys()].sort();
}

/**
 * The direct children in `folder`, with their kind, as the tree lists them (`namesListing`). A listing still cut
 * off after the page cap is refused, never returned as if it were the whole folder (`CHILD_PAGES`).
 */
async function childEntries(store: FileStore, folder: string): Promise<ChildEntry[]> {
  const found = await childListing(store, folder);
  return [...found.entries()]
    .map(([name, kind]) => ({ name, kind }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Every direct child of `folder`; refuses when the tree listing is still cut off after `CHILD_PAGES`. */
async function childListing(store: FileStore, folder: string): Promise<Map<string, ChildEntry["kind"]>> {
  const found = new Map<string, ChildEntry["kind"]>();
  const prefix = `${folder}/`;
  let cursor: string | undefined;
  for (let page = 0; page < CHILD_PAGES; page += 1) {
    const listing = await namesListing(store).list({ prefix, delimiter: "/", cursor, limit: 1_000 });
    for (const object of listing.objects ?? []) {
      const name = object.key.slice(prefix.length);
      if (name !== "" && !name.includes("/")) found.set(name, "file");
    }
    for (const raw of listing.delimitedPrefixes ?? []) {
      const name = raw.slice(prefix.length).replace(/\/$/, "");
      if (name !== "" && !name.includes("/")) found.set(name, "folder");
    }
    if (!listing.truncated) return found;
    // A truncated listing with no advancing cursor is a partial read, never a complete folder (F4).
    if (!listing.cursor || listing.cursor === cursor) {
      throw new FileOpError("CONFLICT", "That folder holds too many items to move in one step.");
    }
    cursor = listing.cursor;
  }
  throw new FileOpError("CONFLICT", "That folder holds too many items to move in one step.");
}

async function kindAt(store: FileStore, path: string): Promise<"file" | "folder" | null> {
  // The tree knows an empty folder too, which a listing under its prefix cannot show.
  const tree = (store as { treeListing?: { kindOf?: (path: string) => Promise<"file" | "folder" | null> } }).treeListing;
  if (typeof tree?.kindOf === "function") return await tree.kindOf(path);
  if (await isFolder(store, path)) return "folder";
  return (await fileInTree(store, path)) ? "file" : null;
}

type ArchiveMoveBatch = (
  moves: readonly { from: string; to: string; expectedEtag?: string; internal?: boolean }[],
  clearance: Clearance,
  now: number,
  options: { wholeFolder?: boolean },
) => Promise<MoveResult[]>;

/** The `n`th numbered name after `path` (`notes (2).md`), as `numberedName` spells it. */
function numberedPath(path: string, n: number): string {
  const slash = path.lastIndexOf("/");
  const folder = slash < 0 ? "" : path.slice(0, slash + 1);
  return `${folder}${numberedName(path.slice(slash + 1), n)}`;
}

/**
 * The whole merge planned before anything moves (`files.whole-folder-moves`), so one batch lands every move or none:
 * hidden items travel with their folder, and a hidden row already holding a name takes a number so a visible one lands
 * where it would with nothing there. Returns the moves in order, whether each source root is visible to the caller,
 * and whether the move shows the caller anything (its root, or a visible note or folder inside a hidden folder).
 */
interface PlannedArchiveMove {
  from: string;
  to: string;
  visible: boolean;
  shown: boolean;
  /** A hidden item or hidden aside whose planned destination a visible arrival must not case-fold onto. */
  hiddenPlan: boolean;
}

async function planWholeArchive(
  store: FileStore,
  options: { path: string; destination: string; clearance: Clearance; now: number; state: Awaited<ReturnType<typeof loadPrivacyState>> },
): Promise<PlannedArchiveMove[]> {
  const { path, destination, clearance, state } = options;
  const moves: PlannedArchiveMove[] = [];
  const reserved = new Set<string>();
  const visibleAt = (at: string) => canSee(at, clearance.scope, state.rules, state.overrides, clearance.names);
  const visibleInside = new Map<string, Promise<boolean>>();
  // A folder the caller sees as empty may still hold hidden rows; one holding a visible note anywhere beneath is not
  // empty to them, and its visible notes have to land where a visible folder's would.
  const hasVisibleInside = (folder: string): Promise<boolean> => {
    const held = visibleInside.get(folder);
    if (held !== undefined) return held;
    const pending = (async () => {
      for (const { name, kind } of await childEntries(store, folder)) {
        const child = `${folder}/${name}`;
        if (visibleAt(child)) return true;
        if (kind === "folder" && (await hasVisibleInside(child))) return true;
      }
      return false;
    })();
    visibleInside.set(folder, pending);
    return pending;
  };
  // Destination paths moved aside by a split hidden folder: hidden-only, while visible content beneath stays (or
  // returns) at its own path. Planning reads through this virtual view, so source visible content lands as it would
  // with the hidden rows absent. Each restored path remembers its own kind (a visible file is not a folder).
  const hiddenAway = new Set<string>();
  const restored = new Map<string, "file" | "folder">();
  const hiddenDisplaced = new Set<string>();
  const hiddenAwayAt = (at: string) => {
    for (const away of hiddenAway) if (at === away || at.startsWith(`${away}/`)) return true;
    return false;
  };
  const virtualEntry = (at: string): "file" | "folder" | null => {
    if (!hiddenAwayAt(at)) return null;
    const exact = restored.get(at);
    if (exact !== undefined) return exact;
    // A folder on the way to visible content restored at its original path is a fresh, visible folder.
    for (const kept of restored.keys()) if (kept.startsWith(`${at}/`)) return "folder";
    return null;
  };
  const virtualVisible = (at: string) => virtualEntry(at) !== null;
  const destKind = async (at: string): Promise<"file" | "folder" | null> => {
    if (hiddenDisplaced.has(at)) return null;
    if (!hiddenAwayAt(at)) return await kindAt(store, at);
    return virtualEntry(at);
  };
  const childCache = new Map<string, Promise<ChildEntry[]>>();
  const childrenOf = (folder: string): Promise<ChildEntry[]> => {
    let held = childCache.get(folder);
    if (held === undefined) {
      held = childEntries(store, folder);
      childCache.set(folder, held);
    }
    return held;
  };
  const caseTwinEntries = async (at: string): Promise<{ path: string; kind: "file" | "folder" }[]> => {
    const slash = at.lastIndexOf("/");
    const parent = slash < 0 ? "" : at.slice(0, slash);
    const name = slash < 0 ? at : at.slice(slash + 1);
    const folded = foldPath(name);
    const twins: { path: string; kind: "file" | "folder" }[] = [];
    for (const entry of await childrenOf(parent)) {
      if (entry.name === name || foldPath(entry.name) !== folded) continue;
      const path = parent === "" ? entry.name : `${parent}/${entry.name}`;
      // A hidden child moved with its split destination aside is no longer at the original path to relocate again.
      if (hiddenDisplaced.has(path) || hiddenAwayAt(path)) continue;
      twins.push({ path, kind: entry.kind });
    }
    return twins;
  };
  const twinVisible = async (twin: { path: string; kind: "file" | "folder" }) =>
    visibleAt(twin.path) || (twin.kind === "folder" && (await hasVisibleInside(twin.path)));
  // Paths a caller-visible arrival is to take (including restored visible content): no hidden row may be moved
  // aside or numbered onto one, exactly or by case fold, and a numbered visible arrival keeps the name a clean
  // folder would give it.
  const protectedFolds = new Set<string>();
  const reservedVisibleFolds = new Set<string>();
  // Source siblings the caller sees: a hidden sibling planned before them must not take a folded name they use.
  const futureVisibleFolds = new Set<string>();
  const protectVisiblePath = (path: string) => {
    const folded = foldPath(path);
    protectedFolds.add(folded);
    reservedVisibleFolds.add(folded);
  };
  /** A numbered name for a hidden row moved aside or numbered: clear of live rows, plans and visible folds. */
  const hiddenAsideName = async (at: string, excludeIndex?: number): Promise<string | null> => {
    for (let n = 2; n <= 100; n += 1) {
      const candidate = numberedPath(at, n);
      if (reserved.has(candidate)) continue;
      const folded = foldPath(candidate);
      if (protectedFolds.has(folded) || reservedVisibleFolds.has(folded) || futureVisibleFolds.has(folded)) continue;
      if (moves.some((move, index) => index !== excludeIndex && move.hiddenPlan && foldPath(move.to) === folded)) continue;
      if ((await destKind(candidate)) !== null) continue;
      if ((await caseTwinEntries(candidate)).length > 0) continue;
      return candidate;
    }
    return null;
  };
  const plannedHiddenAt = (at: string): number[] => {
    const folded = foldPath(at);
    const found: number[] = [];
    for (const [index, move] of moves.entries()) if (move.hiddenPlan && foldPath(move.to) === folded) found.push(index);
    return found;
  };
  /** Move a planned hidden destination that folds onto a visible arrival to a clear numbered aside. */
  const relocatePlannedHidden = async (index: number): Promise<void> => {
    const move = moves[index];
    if (move === undefined || !move.hiddenPlan) return;
    const old = move.to;
    const wasReserved = reserved.has(old);
    reserved.delete(old);
    const apart = await hiddenAsideName(old, index);
    if (apart === null) {
      if (wasReserved) reserved.add(old);
      throw new Error("no free name in the archive");
    }
    move.to = apart;
    reserved.add(apart);
  };
  /** The first numbered name a visible arrival takes against visible rows only, ignoring hidden occupancy. */
  const visibleNumberedTarget = async (at: string): Promise<string | null> => {
    for (let n = 2; n <= 100; n += 1) {
      const candidate = numberedPath(at, n);
      if (reservedVisibleFolds.has(foldPath(candidate))) continue;
      const exact = await destKind(candidate);
      if (exact !== null && (visibleAt(candidate) || (exact === "folder" && (await hasVisibleInside(candidate))))) continue;
      // A case-folded folder holding visible content occupies this name visibly: number past it instead of
      // refusing on a hidden folder's folded twin.
      let visibleTwin = false;
      for (const twin of await caseTwinEntries(candidate)) {
        if (await twinVisible(twin)) {
          visibleTwin = true;
          break;
        }
      }
      if (visibleTwin) continue;
      return candidate;
    }
    return null;
  };
  /** Move a hidden row standing exactly at `path`, and hidden case-folded twins of it, aside. */
  const displaceHiddenAt = async (path: string): Promise<void> => {
    if ((await destKind(path)) !== null && !(await (async () => {
      const kind = await destKind(path);
      return kind !== null && (visibleAt(path) || (kind === "folder" && (await hasVisibleInside(path))));
    })())) {
      const apart = await hiddenAsideName(path);
      if (apart === null) throw new Error("no free name in the archive");
      add(path, apart, false, false);
      hiddenDisplaced.add(path);
    }
    for (const twin of await caseTwinEntries(path)) {
      if (await twinVisible(twin)) continue;
      const apart = await hiddenAsideName(twin.path);
      if (apart === null) throw new Error("no free name in the archive");
      add(twin.path, apart, false, false);
      hiddenDisplaced.add(twin.path);
    }
  };
  const add = (from: string, to: string, visible: boolean, shown: boolean, hiddenPlan = !visible && !shown) => {
    moves.push({ from, to, visible, shown, hiddenPlan });
    reserved.add(to);
    if (visible || shown) protectVisiblePath(to);
  };
  const numberVisibleArrival = async (from: string, at: string, visible: boolean, shown: boolean): Promise<void> => {
    const free = await visibleNumberedTarget(at);
    if (free === null) throw new Error("no free name in the archive");
    protectVisiblePath(free);
    for (const index of plannedHiddenAt(free)) await relocatePlannedHidden(index);
    await displaceHiddenAt(free);
    add(from, free, visible, shown);
  };
  const placeChildren = async (from: string, to: string, depth: number): Promise<void> => {
    const entries = await childEntries(store, from);
    // Names the caller sees are reserved before any child is planned, so a hidden child or aside chosen while
    // planning one cannot take a name (or case fold) another visible child is about to land at.
    for (const entry of entries) {
      const childFrom = `${from}/${entry.name}`;
      if (visibleAt(childFrom) || (entry.kind === "folder" && (await hasVisibleInside(childFrom)))) {
        const childTo = `${to}/${entry.name}`;
        futureVisibleFolds.add(foldPath(childTo));
        protectVisiblePath(childTo);
      }
    }
    for (const entry of entries) await place(`${from}/${entry.name}`, `${to}/${entry.name}`, depth + 1, entry.kind);
  };
  /**
   * A hidden destination folder holding visible content (`to`, `there === "folder"`, not visible itself, with some
   * visible descendant) is not displaced whole: its hidden rows move aside to `aside`, while every visible child
   * (and every visible descendant of a hidden folder inside it) returns to its own path. No visible content moves
   * silently and Undo of the archive leaves it where it was.
   */
  const splitHiddenFolder = async (to: string, aside: string): Promise<void> => {
    add(to, aside, false, false);
    const restore = async (origFolder: string, asideFolder: string): Promise<void> => {
      for (const { name, kind } of await childEntries(store, origFolder)) {
        const orig = `${origFolder}/${name}`;
        const asidePath = `${asideFolder}/${name}`;
        if (visibleAt(orig)) {
          // A visible row, or a visible folder with its whole subtree, returns to its original path.
          protectVisiblePath(orig);
          add(asidePath, orig, false, false, false);
          restored.set(orig, kind);
        } else if (kind === "folder" && (await hasVisibleInside(orig))) {
          // A hidden folder holding visible notes: its hidden row stays aside; its visible contents return beneath a
          // fresh visible folder at the same path.
          hiddenAway.add(orig);
          await restore(orig, asidePath);
        } else {
          hiddenAway.add(orig);
        }
      }
    };
    await restore(to, aside);
  };
  const place = async (from: string, to: string, depth: number, hereKind?: ChildEntry["kind"]): Promise<void> => {
    if (depth > 64) throw new Error("archive merge is nested too deeply");
    const here = hereKind ?? (await kindAt(store, from));
    if (here === null) throw notFound();
    const srcVisible = visibleAt(from);
    const srcShown = here === "folder" ? srcVisible || (await hasVisibleInside(from)) : srcVisible;
    if (reserved.has(to)) {
      // A visible folder a split hidden destination restored at its own path is one the source merges into, as it
      // would with nothing hidden there; another planned move already aiming at `to` is not. Only a visible folder
      // with visible content merges (an empty one numbers, as it does against a visible folder there).
      if (
        restored.get(to) === "folder" &&
        here === "folder" &&
        srcShown &&
        (await kindAt(store, to)) === "folder" &&
        (await hasVisibleInside(from))
      ) {
        await placeChildren(from, to, depth);
        return;
      }
      if (srcShown) {
        await numberVisibleArrival(from, to, srcVisible, srcShown);
      } else {
        const free = await hiddenAsideName(to);
        if (free === null) throw new Error("no free name in the archive");
        add(from, free, srcVisible, srcShown);
      }
      return;
    }
    // Case-folded twins share one note override when rendered (`overrideFor`): a hidden item may never land beside a
    // visible twin, nor visible content beside a hidden one. A visible arrival (including a hidden folder carrying
    // visible content, `srcShown`) moves hidden twins aside and lands at its plain name; a hidden item numbers.
    const twins = await caseTwinEntries(to);
    if (srcShown) {
      protectVisiblePath(to);
      for (const twin of twins) {
        if (await twinVisible(twin)) continue;
        const apart = await hiddenAsideName(twin.path);
        if (apart === null) throw new Error("no free name in the archive");
        add(twin.path, apart, false, false);
        hiddenDisplaced.add(twin.path);
      }
      for (const index of plannedHiddenAt(to)) await relocatePlannedHidden(index);
    }
    const there = await destKind(to);
    if (there === null) {
      if (!srcShown) {
        if (
          twins.length > 0 ||
          plannedHiddenAt(to).length > 0 ||
          futureVisibleFolds.has(foldPath(to)) ||
          reservedVisibleFolds.has(foldPath(to))
        ) {
          const free = await hiddenAsideName(to);
          if (free === null) throw new Error("no free name in the archive");
          add(from, free, srcVisible, srcShown);
          return;
        }
      }
      add(from, to, srcVisible, srcShown);
      return;
    }
    const thereVisible = visibleAt(to) || virtualVisible(to);
    // A hidden destination folder holding visible content is split: hidden rows aside, visible content kept at its
    // path. It is then a visible folder for the source to merge into, as it would be with the hidden rows absent.
    if (srcShown && !thereVisible && there === "folder" && (await hasVisibleInside(to))) {
      const mergeSource = here === "folder" && (await hasVisibleInside(from));
      let visibleTarget: string | null = null;
      if (mergeSource) {
        protectVisiblePath(to);
      } else {
        visibleTarget = await visibleNumberedTarget(to);
        if (visibleTarget === null) throw new Error("no free name in the archive");
        protectVisiblePath(visibleTarget);
      }
      const aside = await hiddenAsideName(to);
      if (aside === null) throw new Error("no free name in the archive");
      await splitHiddenFolder(to, aside);
      if (mergeSource) {
        await placeChildren(from, to, depth);
        return;
      }
      for (const index of plannedHiddenAt(visibleTarget!)) await relocatePlannedHidden(index);
      await displaceHiddenAt(visibleTarget!);
      add(from, visibleTarget!, srcVisible, srcShown);
      return;
    }
    // A hidden row already at the name takes a number, so the visible one lands as it would with nothing there.
    if (srcShown && !thereVisible) {
      protectVisiblePath(to);
      for (const index of plannedHiddenAt(to)) await relocatePlannedHidden(index);
      const aside = await hiddenAsideName(to);
      if (aside === null) throw new Error("no free name in the archive");
      add(to, aside, false, false);
      add(from, to, srcVisible, srcShown);
      return;
    }
    if (here === "folder" && there === "folder" && srcShown && thereVisible) {
      // A folder with visible content merges into the one there; one the caller sees as empty (even one holding only
      // hidden rows) takes a numbered name, as it does in the workspace object, and never merges hidden rows into it.
      if (await hasVisibleInside(from)) {
        await placeChildren(from, to, depth);
        return;
      }
    }
    if (srcShown) {
      await numberVisibleArrival(from, to, srcVisible, srcShown);
    } else {
      const free = await hiddenAsideName(to);
      if (free === null) throw new Error("no free name in the archive");
      add(from, free, srcVisible, srcShown);
    }
  };
  await place(path, destination, 0);
  return moves;
}

export async function archivePath(
  store: FileStore,
  options: {
    path: string;
    clearance: Clearance;
    now: number;
    /** The version this archive was asked about. See `movePath`. */
    expectedEtag?: string;
    /** A folder archive carries hidden items too (`files.whole-folder-moves`). */
    wholeFolder?: boolean;
  },
): Promise<MoveResult> {
  const path = requirePath(options.path);
  await assertNotProtectedFolder(store, path, options.clearance, "remove");
  // Ahead of the destination rather than after it: which folder this context
  // archives into is a fact about its manifest, so the manifest is read first
  // and the same state answers the visibility check below.
  const state = await loadPrivacyState(store);
  // The folder doing the Archive's job wins, whatever it is called now (`folderJobs.ts`); the rules' archive
  // names are still the archives a note may already be in.
  const archiveJob = (await treeJobs(store))?.jobs.archive ?? null;
  const roots = [...new Set([...(archiveJob === null ? [] : [archiveJob]), ...archiveRoots(state.rules)])];
  const archive = archiveJob ?? archiveRoot(state.rules);
  // Every archive it has, not the one we would write to: a note already in
  // `5-archive/` must not be moved into `4-archive/` because the resolver
  // preferred the latter.
  if (insideArchive(path, roots)) {
    throw new FileOpError("PATH_INVALID", "That is already in the archive.");
  }
  if (archive === null) {
    throw new FileOpError(
      "ARCHIVE_UNAVAILABLE",
      "This context has no archive folder, and archiving will not create one — its layout is yours. Move this to wherever you keep inactive material, or add an archive folder to privacy.md.",
    );
  }
  const destination = archiveDestination(archive, path);

  // Archiving is a move, so it inherits the destination rule — and on the
  // scaffold's defaults the archive is private, which means a team caller
  // cannot archive. That is right: archiving a shared note into a private
  // archive takes it away from everybody else, irreversibly for the person who
  // did it. The gateway's `archive_note` has always refused it.
  //
  // What it must not do is inherit the *message*. "That file does not exist"
  // about a note the caller is looking at explains nothing and points at the
  // wrong thing. Naming the folder discloses nothing they do not already hold:
  // whether it is shared is visible in their own root listing.
  if (!mayLandIn(visibilityOf(destination, state.rules), options.clearance)) {
    // A hidden folder already at the exact archive destination that holds visible content is split by the
    // whole-folder merge (its visible content stays, hidden rows move aside), so it is not an unavailable archive.
    let splitDestination = false;
    if (options.wholeFolder === true && (await kindAt(store, destination)) === "folder") {
      const visibleAt = (at: string) => canSee(at, options.clearance.scope, state.rules, state.overrides, options.clearance.names);
      const holdsVisible = async (folder: string): Promise<boolean> => {
        for (const { name, kind } of await childEntries(store, folder)) {
          const child = `${folder}/${name}`;
          if (visibleAt(child)) return true;
          if (kind === "folder" && (await holdsVisible(child))) return true;
        }
        return false;
      };
      splitDestination = await holdsVisible(destination);
    }
    if (!splitDestination) {
      throw new FileOpError(
        "ARCHIVE_UNAVAILABLE",
        `Archiving needs access to ${archive}, which has not been shared with you. Ask the owner to share it, or move this somewhere you can both see.`,
      );
    }
  }

  const results: MoveResult[] = [];
  // With whole-folder moves, plan the whole archive (hidden items included, collisions numbered) and land every
  // move in one batch, all or nothing.
  const batch = (store as { queueMoveBatch?: ArchiveMoveBatch }).queueMoveBatch;
  if (options.wholeFolder === true && typeof batch === "function") {
    if (!canSee(path, options.clearance.scope, state.rules, state.overrides, options.clearance.names)) throw notFound();
    const planned = await planWholeArchive(store, { path, destination, clearance: options.clearance, now: options.now, state });
    if (planned.length === 0) return { from: path, to: destination, paths: [], rowed: true };
    const refusalOf = (error: unknown) => {
      if (error instanceof FileOpError && isMoveRefusal(error.code)) return new FileOpError(error.code, ARCHIVE_REFUSALS[error.code]);
      return error;
    };
    // Every move the whole-folder merge plans is judged as `movePath` judges one, before anything moves: a writable
    // path, not a protected folder, not into or over itself, and no case twin or role twin beside its destination.
    // A refusal is the same whether or not an item is hidden from the caller.
    // One shared read of the privacy state, jobs and listings for every planned path, not one per path.
    const guard: NameGuardCache = {};
    try {
      for (const { from, to, visible, shown } of planned) {
        const src = requirePath(from);
        const dst = requirePath(to);
        assertWritablePath(src);
        assertWritablePath(dst);
        // A hidden folder carrying visible descendants is judged as a visible arrival for these guards, as a visible
        // folder with the same content would be: a hidden setting may not change the answer.
        const judgedVisible = visible || shown;
        if (judgedVisible) await assertNotProtectedFolder(store, src, options.clearance, "move", guard);
        if (src === dst || dst.startsWith(`${src}/`) || src.startsWith(`${dst}/`)) {
          throw new FileOpError("PATH_INVALID", "A folder cannot be moved into, onto or over itself.");
        }
        // A hidden planned move that shows the caller nothing is never judged by visible siblings: a refusal must be
        // the same with or without hidden items, so a hidden item's name never changes the answer.
        if (judgedVisible) await assertNoNameTwin(store, dst, options.clearance, "folder", src, guard);
      }
    } catch (error) {
      throw refusalOf(error);
    }
    // Small moves land in one transaction under the batch cap, all or nothing; a merge over the cap refuses
    // `FOLDER_TOO_LARGE` before writing anything. A single move whose own subtree is over the cap goes through the
    // paged move (`startRowMove`) so it stays inside Convex's transaction limits; hidden rows do not change the
    // caller's limit decision.
    let made: MoveResult[];
    try {
      made = await batch(
        planned.map(({ from, to, shown }) => ({
          from,
          to,
          ...(from === path && options.expectedEtag !== undefined ? { expectedEtag: options.expectedEtag } : {}),
          ...(shown === false ? { internal: true } : {}),
        })),
        options.clearance,
        options.now,
        { wholeFolder: true },
      );
    } catch (error) {
      throw refusalOf(error);
    }
    // Only the moves that show the caller something reach the reply; hidden carries stay out of it.
    const visible = made.filter((_, index) => planned[index]?.shown !== false);
    if (visible.length === 1) return visible[0]!;
    return {
      from: path,
      to: destination,
      paths: visible.flatMap((result) => result.paths),
      ...(visible.some((result) => result.rowed) ? { rowed: true as const } : {}),
      ...(visible.some((result) => result.queued !== undefined)
        ? { queued: visible.reduce((sum, result) => sum + (result.queued ?? 0), 0) }
        : {}),
      moved: visible.flatMap((result) => result.moved ?? []),
    };
  }
  const moved = await mergeInto(path, destination, {
    kindAt: async (at) => await kindAt(store, at),
    children: async (folder) => await childNames(store, folder),
    move: async (from, to) => {
      results.push(
        await movePath(store, {
          from,
          to,
          clearance: options.clearance,
          now: options.now,
          // The version names the note asked about, which moves whole or not at all.
          ...(options.expectedEtag === undefined || from !== path ? {} : { expectedEtag: options.expectedEtag }),
        }).catch((error: unknown) => {
          throw error instanceof FileOpError && isMoveRefusal(error.code) ? new FileOpError(error.code, ARCHIVE_REFUSALS[error.code]) : error;
        }),
      );
    },
  });
  if (results.length === 1) return results[0]!;
  // A merge: several moves, answered as one archive of `path` into `destination`.
  return {
    from: path,
    to: moved.length === 1 ? moved[0]!.to : destination,
    paths: results.flatMap((result) => result.paths),
    ...(results.some((result) => result.rowed) ? { rowed: true as const } : {}),
    ...(results.some((result) => result.queued !== undefined)
      ? { queued: results.reduce((sum, result) => sum + (result.queued ?? 0), 0) }
      : {}),
    moved: results.flatMap((result) => result.moved ?? []),
  };
}

/** Moves one tidy pass makes before it stops, so a pass is bounded; the next pass carries on. */
export const TIDY_MOVES = 200;

export interface ArchiveTidy {
  /** The folder doing the Archive's job, or null when there is none to tidy. */
  archive: string | null;
  /** The moves made, each at its old and new path (a whole folder is one). */
  moved: { from: string; to: string }[];
  /** Whether date folders are still left, for another pass. */
  left: boolean;
}

/**
 * The one-time tidy (board 10, owner 2026-10-18): each date folder archiving
 * used to make (`<archive>/2026-10-15T22-16-49-545Z/...`) is emptied into the
 * matching place in Archive, as it would be archived now. A name a date
 * folder holds under a built-in folder's old name (`1-projects`) goes to that
 * folder's twin wherever the folder is now (`jobPath`). A name already there
 * is merged into, a taken note numbered (`mergeInto`); the emptied date
 * folders go as any emptied folder does. Made as the owner, as the
 * workspace's own housekeeping. The oldest date folder a pass, at most
 * `limit` moves; `left` says another pass is owed.
 */
export async function tidyArchive(
  store: FileStore,
  options: { clearance: Clearance; now: number; limit?: number },
): Promise<ArchiveTidy> {
  const limit = options.limit ?? TIDY_MOVES;
  const tree = await treeJobs(store);
  const archive = tree?.jobs.archive ?? null;
  if (tree === null || archive === null) return { archive: null, moved: [], left: false };
  const jobs = { jobs: tree.jobs, roots: tree.roots } as FolderJobs;
  const moved: { from: string; to: string }[] = [];
  const ops = {
    kindAt: async (at: string) => await kindAt(store, at),
    children: async (folder: string) => await childNames(store, folder),
    move: async (from: string, to: string) => {
      if (moved.length >= limit) throw new TidyPaused();
      await movePath(store, { from, to, clearance: options.clearance, now: options.now });
      moved.push({ from, to });
    },
  };
  // One date folder a pass: its names are distinct, so no two of its moves aim at one place, and the next
  // pass reads the tree after this one's moves have landed in it (a move made the old way is drawn when its
  // operation answers).
  const stamps = (await childNames(store, archive)).filter(isArchiveStamp);
  const stamp = stamps[0];
  if (stamp === undefined) return { archive, moved, left: false };
  try {
    for (const name of await childNames(store, `${archive}/${stamp}`)) {
      await mergeInto(`${archive}/${stamp}/${name}`, archiveDestination(archive, jobPath(jobs, name)), ops);
    }
  } catch (error) {
    if (!(error instanceof TidyPaused)) throw error;
    return { archive, moved, left: true };
  }
  return { archive, moved, left: stamps.length > 1 };
}

class TidyPaused extends Error {}
