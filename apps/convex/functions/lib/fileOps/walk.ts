/**
 * Bounded walks over the keys under a path, and what a walk that stopped means.
 *
 * Split out of `lib/fileOps.ts`, which re-exports it; that file's header holds
 * the rules every operation keeps.
 */

import { type PrivacyRule, type Visibility, canSee, isPlumbing } from "../privacy";
import { type Clearance } from "../clearance";
import { LIST_PAGE_CAP, FOLDER_OPERATION_CAP, type FileStore } from "./store";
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
 * ready, never by listing the bucket. `keysUnder`, `isFolder`,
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
 * Every key under a folder *this caller can see*, capped. Move, copy and
 * delete all walk it.
 *
 * The filter is the whole point and it was missing. Without it a bulk
 * operation acts on keys its caller cannot see and then names them in its
 * result: an editor deleting a shared folder permanently destroyed the
 * owner's private note inside it, purged its `.history/` too, and was handed
 * the note's path in the return value.
 *
 * **Filtered rather than refused**, which is the part that is not obvious.
 * Refusing an operation because the tree holds something invisible reports
 * that the invisible thing is there — a caller could separate "folder I can
 * move" from "folder with a private note in it" from "folder that does not
 * exist" and localise every private note to its folder without reading one.
 * The gateway settled this for `move_folder` and wrote out the reasoning; this
 * is the same decision in the control plane, so the two halves of the product
 * answer alike. A folder holding nothing visible yields no keys, and every
 * caller here turns that into the same `notFound()` a missing folder gets.
 */
export async function keysUnder(
  store: FileStore,
  folder: string,
  clearance: Clearance,
  rules: readonly PrivacyRule[],
  overrides: ReadonlyMap<string, Visibility>,
): Promise<{ keys: string[]; withheld: string[] }> {
  const prefix = `${folder}/`;
  const keys: string[] = [];
  // What was held back, which two callers need for different reasons: the
  // manifest bookkeeping must know *whether* anything was, and the history
  // purge must know *which*, so it does not sweep a survivor's snapshots.
  // Returned rather than recorded anywhere outside this call: Workers and
  // Convex reuse isolates, so a module-level flag would be one request telling
  // the next one what it saw.
  const withheld: string[] = [];
  // Whether the walk reached the end of the folder. `listFolder` reports the
  // same thing as `truncated` and `resetPrivacyManifest` as `partial`; this one
  // used to just fall out of the loop, so a folder deeper than the page cap
  // returned a short list that read exactly like a complete one — and the
  // manifest bookkeeping below rewrites rules on the strength of it.
  let complete = false;
  let stop: WalkStop = "budget";
  let cursor: string | undefined;
  const seen = new Set<string>();
  const names = namesListing(store);
  for (let page = 0; page < LIST_PAGE_CAP; page += 1) {
    const listing = await names.list({ prefix, cursor, limit: 1000 });
    for (const object of listing.objects ?? []) {
      if (isPlumbing(object.key)) continue;
      if (!canSee(object.key, clearance.scope, rules, overrides, clearance.names)) {
        withheld.push(object.key);
        continue;
      }
      keys.push(object.key);
      if (keys.length > FOLDER_OPERATION_CAP) {
        throw new FileOpError(
          "FOLDER_TOO_LARGE",
          `That folder holds more than ${FOLDER_OPERATION_CAP} files. Move or delete it in smaller pieces.`,
        );
      }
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
    // A store that repeats a cursor will never finish, and the page budget
    // would spend itself before saying so. Comparing against the previous
    // cursor alone is defeated by a store alternating two of them, so this
    // keeps the set - which is what the gateway's `nextListCursor` does.
    if (seen.has(listing.cursor)) {
      stop = "store";
      break;
    }
    seen.add(listing.cursor);
    cursor = listing.cursor;
  }
  // Refused rather than truncated, which is what the gateway's own listing
  // helper does ("refusing to loop"). A partial walk cannot be operated on
  // safely: it moves some of a folder while the manifest is rewritten as
  // though all of it went, and nothing downstream can tell.
  if (!complete) {
    throw walkStopped(
      stop,
      "That folder holds too many files to move or delete in one go. Do it in smaller pieces.",
    );
  }
  return { keys, withheld };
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
  // The tree's names, as `keysUnder` reads them: which notes exist is never a bucket listing.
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
  // in the same change that stopped `keysUnder` inferring completeness — the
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
  // The same names `keysUnder` will walk, so "is it a folder" and "what is in it" agree.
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
