/**
 * What `useFileBrowser` says: the sentences its operations answer with, and the
 * small helpers that build them. Moved out of `useFileBrowser.ts` verbatim.
 */
import { baseName, displayName, displayPath } from "../paths";
import { namesIn } from "../tree";
import type { Listings } from "./types";

/** What an operation is, where the line about it names it. */
export type Doing = "archive" | "copy" | "delete" | "duplicate" | "move" | "paste" | "rename" | "restore" | "share";

const DOING: Record<Doing, { ing: string; noun: string }> = {
  archive: { ing: "Archiving", noun: "archive" },
  copy: { ing: "Copying", noun: "copy" },
  delete: { ing: "Deleting", noun: "delete" },
  duplicate: { ing: "Duplicating", noun: "copy" },
  move: { ing: "Moving", noun: "move" },
  paste: { ing: "Pasting", noun: "paste" },
  rename: { ing: "Renaming", noun: "rename" },
  restore: { ing: "Restoring", noun: "restore" },
  share: { ing: "Sharing", noun: "change" },
};

/**
 * What to say when we stopped waiting.
 *
 * It does not claim the operation failed, because we do not know: the request
 * may have landed and only the answer was lost. Saying "try again" here is how
 * somebody retries a rename that already succeeded and gets told the name is
 * taken, so the sentence points at the folder instead.
 */
export function timedOut(doing?: Doing): string {
  return `That ${doing === undefined ? "change" : DOING[doing].noun} may not have finished. Check ${doing === "share" ? "it" : "the folder"} first.`;
}

/**
 * An operation that cannot wait for a connection, asked for without one: a
 * duplicate, a paste, a visibility change. Said at once, because saying it
 * after the operation timeout would be "we do not know" about a request that
 * was never made.
 */
export function needsConnection(doing?: Doing): string {
  return `You're offline. ${doing === undefined ? "That" : DOING[doing].ing} needs a connection.`;
}

/** A name the offline queue is holding for something else. See `claimedPaths`. */
export function claimedMessage(name: string): string {
  return `${name} has a change waiting to sync. Choose another name.`;
}

/** A folder op the queue cannot take yet: it would nest with another folder's op still waiting, or land on a held name. */
export const FOLDER_WAITING =
  "Another folder change is still waiting to sync. Try again after it.";

/** A note whose version this device does not hold. */
export const NOT_ON_DEVICE =
  "You're offline, and this note isn't on this device.";

/**
 * A folder, as it should read in the middle of a sentence.
 *
 * The root is `""`, and "Moved to ." is not a sentence. Every other place that
 * has to name the root spells it out too — the move picker's `detail`, the new
 * note dialog's description — so this says the same thing they do about *that*.
 *
 * It says something different about the folders below it, and deliberately:
 * `displayPath` drops their sort numbers, because this is a sentence somebody
 * reads about a move that has already happened, and it should name the folder
 * the way the tree, the crumb and the folder's own heading just named it. The
 * picker keeps the real keys, which is the opposite decision for the opposite
 * reason — there the string is a destination being chosen, not a place being
 * reported.
 */
/*
  Its own function rather than `paths.ts`'s `folderLabel`, and the name is
  shared deliberately: that one labels a folder's *name*, this one names a
  *place* in a sentence and has the root's wording to give. Both are contained
  — this one through `displayPath` — so the three toasts below that used to
  trim a name by hand now go through a container either way.
*/
export function folderLabel(folder: string): string {
  return folder === "" ? "the root of your context" : displayPath(folder);
}

/** " as plan-2", or nothing when what landed kept the name it was asked for under. */
export function asAnotherName(asked: string, landed: string): string {
  return baseName(landed) === baseName(asked) ? "" : ` as ${displayName(baseName(landed))}`;
}

/** "1 item", "3 items". */
export function countOf(count: number): string {
  return count === 1 ? "1 item" : `${count} items`;
}

/** "an idea", "a roadmap". */
function articled(name: string): string {
  return `${/^[aeiou]/i.test(name) ? "an" : "a"} ${name}`;
}

/** "This folder already has a …" — checked here so it costs no round trip. */
export function collision(listings: Listings, folder: string, name: string): string | null {
  return namesIn(listings, folder).has(name)
    ? `This folder already has ${articled(displayName(name))}`
    : null;
}
