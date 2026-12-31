/**
 * Bounded walks over the keys under a path, and what a walk that stopped means.
 *
 * Split out of `lib/fileOps.ts`, which re-exports it; that file's header holds
 * the rules every operation keeps.
 */

import { isPlumbing } from "../privacy";
import { LIST_PAGE_CAP, type FileStore } from "./store";
import { FileOpError } from "./errors";

/**
 * Why a bounded walk stopped short — which is not one question but two, and
 * they need different answers.
 *
 * "Too many files" is about the customer's folder, and splitting it is a real
 * remedy. A store that says `IsTruncated: true` and then offers no continuation
 * token, or replays one it already gave, is about their storage endpoint: the
 * folder may hold three files, and splitting it will never produce the token,
 * so `FOLDER_TOO_LARGE` sends them round a remedy that cannot terminate. One
 * code told them the wrong thing in the second case, which is a smaller version
 * of the same habit as reporting a floor as a total — the message has to admit
 * what actually happened.
 */
export type WalkStop = "budget" | "store";

export function walkStopped(stop: WalkStop, tooLarge: string): FileOpError {
  return stop === "budget"
    ? new FileOpError("FOLDER_TOO_LARGE", tooLarge)
    : new FileOpError(
        "LISTING_INCOMPLETE",
        "Your storage provider did not return the whole folder listing, so nothing was changed. That is the bucket's endpoint rather than the folder — retrying may help; splitting the folder will not.",
      );
}

/**
 * The listing a walk of the tree's names reads: the Convex tree's rows, which
 * the credential barrier attaches to every operation's store
 * (`lib/nodes/treeNames.ts`), and which answer `NOT_SERVED` until the tree is
 * ready, never by listing the bucket. The folder walk, `isFolder`,
 * `namesExtending`, the link rewrite's note inventory and the name checks
 * (`treeChecks.ts`) ask it; every read and write still goes to the store
 * itself. A store with nothing attached is the unit tests' in-memory one,
 * which is its own tree.
 */
export function namesListing(store: FileStore): Pick<FileStore, "list"> {
  return attachedTree<Pick<FileStore, "list">>(store);
}

/**
 * The Convex tree the barrier attached to `store` (`treeNames.ts`). No fallback:
 * a store without one is a wiring bug, and answering from its own listing would
 * hide it. Unit tests attach a served tree (`copyTree`, `seedTreeRows`).
 */
export function attachedTree<T extends object>(store: FileStore): T {
  const tree = (store as { treeListing?: T }).treeListing;
  if (tree === undefined) throw new Error("no Convex tree is attached to this store (lib/nodes/treeNames.ts)");
  return tree;
}

/**
 * `store` with its listings answered by the tree (`namesListing`), for a
 * reader that takes a whole store (`listFolder`); every other read is the
 * store's own.
 */
export function treeView(store: FileStore): FileStore {
  const names = namesListing(store);
  if (names === store) return store;
  const view = Object.create(store) as FileStore;
  view.list = (options) => names.list(options);
  return view;
}

/**
 * Live notes whose key extends this one's, which a file delete must not sweep.
 *
 * `a.md.notes.md` is an ordinary note and its snapshots begin with
 * `.history/a.md.`, so deleting `a.md` reached them. These are survivors in
 * exactly the sense the folder walk means, so they travel the same way.
 */
export async function namesExtending(store: FileStore, path: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  let complete = false;
  let stop: WalkStop = "budget";
  const seen = new Set<string>();
  // The tree's names, as the folder walk reads them: which notes exist is never a bucket listing.
  const names = namesListing(store);
  for (let page = 0; page < LIST_PAGE_CAP; page += 1) {
    const listing = await names.list({ prefix: `${path}.`, cursor, limit: 1000 });
    for (const object of listing.objects ?? []) {
      if (object.key === path || isPlumbing(object.key)) continue;
      keys.push(object.key);
    }
    // Truncated-with-no-cursor is not finished, it is unable to continue — see
    // `listFolder`. Folding the two into one `||` set `complete` on a short
    // walk, which is the row-83 defect reachable a second way.
    if (!listing.truncated) {
      complete = true;
      break;
    }
    if (!listing.cursor) {
      stop = "store";
      break;
    }
    if (seen.has(listing.cursor)) {
      stop = "store";
      break;
    }
    seen.add(listing.cursor);
    cursor = listing.cursor;
  }
  // One `list` with a limit and no cursor was the first version of this, added
  // in the same change that stopped the folder walk inferring completeness — the
  // same mistake, three functions apart. A short answer here silently drops a
  // survivor, and a dropped survivor has its history swept.
  if (!complete) {
    throw walkStopped(
      stop,
      "Too many files share that name for it to be deleted safely. Rename or remove some of them first.",
    );
  }
  return keys;
}

/** Does this path name a folder (something has keys under it)? */
export async function isFolder(store: FileStore, path: string): Promise<boolean> {
  let cursor: string | undefined;
  // The same names the folder walk will walk, so "is it a folder" and "what is in it" agree.
  const names = namesListing(store);
  for (let pageNumber = 0; pageNumber < LIST_PAGE_CAP; pageNumber += 1) {
    const listing = await names.list({ prefix: `${path}/`, cursor, limit: 1_000 });
    if ((listing.objects ?? []).length > 0 || (listing.delimitedPrefixes ?? []).length > 0) {
      return true;
    }
    if (!listing.truncated) return false;
    if (!listing.cursor || listing.cursor === cursor) {
      throw new FileOpError(
        "LISTING_INCOMPLETE",
        "Context could not determine whether this path is a folder.",
      );
    }
    cursor = listing.cursor;
  }
  throw new FileOpError(
    "FOLDER_TOO_LARGE",
    "This folder is too large to inspect safely in this flow.",
  );
}
