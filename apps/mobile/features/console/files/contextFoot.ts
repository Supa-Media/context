/**
 * The three facts about a context, in one line.
 *
 * `R2 · notes-bucket · 100% indexed · 12 notes, 8 folders` — the bucket it is bound
 * to, how much of it is in the hosted index, and how much of its tree has
 * actually been read.
 *
 * ## Why this is a module and not two `join`s at two call sites
 *
 * It was two: `app/(app)/(workspace)/_layout.tsx` built `binding · index` for the
 * phone and `Explorer` appended the counts. That split was invisible while
 * both halves were drawn by one component, and it stopped being invisible the
 * moment the phone lost its file tree — the composition had to move and half
 * of it was somewhere else. The words themselves already come from single
 * owners (`storagePillLabel`, `describeIndexProgress`, and now `loadedCounts`);
 * what lives here is the one place that decides they are three parts of one
 * line and what separates them.
 *
 * ## What an absence means, at each of the three
 *
 * Each part is omitted rather than filled in, and each omission means
 * something different:
 *
 *  - **the binding** is `undefined` while the subscription has not answered
 *    (`ConsoleData.storage` is three-valued for exactly this) and `null` for a
 *    context with no bucket. The second is a claim worth making — "no bucket
 *    connected" — and the first is not, so only the second is drawn.
 *  - **the index figure** is `null` for a member, for a context with fast
 *    search off, and before the status has answered. `describeIndexProgress`
 *    is the one place that decides which, and it is a **security control**:
 *    the index counts private notes a member cannot read, so a total — or any
 *    percentage of it — is the size of what they are not being shown. Nothing
 *    here may substitute a dash, a `0%` or a skeleton for it.
 *  - **the counts** are always drawn, because "Nothing read yet" is a true
 *    statement about a tree nobody has expanded and an empty string is not.
 */

import { describeIndexProgress, indexProgress, type FastSearchStatus } from "../search/fastSearch";
import { footLabel } from "../activity/activity";
import { storagePillLabel } from "../storage/pill";
import { noteLimitLabel, type NoteLimit } from "../noteLimit";
import { isUnlistedFile } from "./paths";
import { aboutNoteOf } from "./tree";
import type { ConsoleStorage } from "../types";
import type { FolderListing } from "./types";

type Listings = Readonly<Record<string, FolderListing | undefined>>;

/**
 * What the tree has actually been read to say.
 *
 * Only what has been read. A tree that lazily loads one folder at a time
 * cannot honestly print a total for the bucket, and inventing one is the same
 * failure the console's stat tiles were removed for. It used to end with the
 * word "read" to say so out loud; that word is gone because the line carries
 * the binding in front of it and Obsidian's own is "4,707 files, 4,060
 * folders". The honesty is unchanged — the numbers are still only what has
 * been loaded, and "Nothing read yet" is still what an unread tree says.
 *
 * It lived inside `Explorer` and moved here rather than being copied, because
 * the phone reads it from a folder page now and the desktop still reads it
 * from the tree's foot. Two counters over one `listings` map is two answers to
 * "how much of this context have I got".
 */
export function loadedCounts(listings: Listings): string {
  let words = countsOfListings.get(listings);
  if (words === undefined) countsOfListings.set(listings, (words = countWords(listings)));
  return words;
}

/** The sidebar asks at every drawing. A changed listing is a new map. */
const countsOfListings = new WeakMap<Listings, string>();

function countWords(listings: Listings): string {
  let notes = 0;
  let folders = 0;
  for (const listing of Object.values(listings)) {
    const about = aboutNoteOf(listing?.entries ?? []);
    for (const entry of listing?.entries ?? []) {
      // A folder's placeholder, its about note (drawn atop its page) or `privacy.md` is not a row, and this line is read against the
      // rows on screen: the tree and the folder page both drop it
      // (`listedEntries`), so counting it here would print one more note than
      // anybody can find.
      if (entry.kind === "file" && (isUnlistedFile(entry.path) || entry.path === about)) continue;
      if (entry.kind === "folder") folders += 1;
      else notes += 1;
    }
  }
  if (notes === 0 && folders === 0) return "Nothing read yet";
  return `${notes} note${notes === 1 ? "" : "s"}, ${folders} folder${folders === 1 ? "" : "s"}`;
}

/**
 * The whole line, or as much of it as is true.
 *
 * Never `null`: `loadedCounts` always has something honest to say, so a foot
 * that draws this is never an empty band. What varies is how many of the three
 * parts are in it.
 */
export function contextFootLine({
  storage,
  fastSearch,
  listings,
  activity,
  noteLimit,
  now = Date.now(),
}: {
  /** `undefined` is "the binding has not answered", `null` is "no bucket". */
  storage: ConsoleStorage | null | undefined;
  /** `null` is "not asked, or not answered yet" — never an `off`. */
  fastSearch: FastSearchStatus | null;
  listings: Listings;
  /**
   * What has changed since this person last looked, where anything has.
   *
   * **Leads the line rather than joining the end of it**, which is the one
   * decision here worth an argument. The other three parts are facts about
   * the *context* — which bucket, how much indexed, how much read — and are
   * true whether or not anybody is looking. This one is a fact about the
   * reader, it is the only part that is ever new, and it is the reason
   * somebody would read this line at all on a phone, where there is no file
   * tree to carry it. A fourth clause after the note count would be the part
   * nobody gets to.
   *
   * Absent on a console with no activity, and when there is nothing new — the
   * line is then exactly what it has always been.
   */
  activity?: { unseen: number; seenAt: number | null };
  /**
   * The free plan's count, from nine tenths of its cap — the phone's copy of
   * the top bar's chip, drawn after the binding. Absent or `null` otherwise.
   */
  noteLimit?: NoteLimit | null;
  /** Passed in so every relative time in one render agrees. */
  now?: number;
}): string {
  const binding =
    storage === undefined ? undefined : (storagePillLabel(storage) ?? "no bucket connected");
  const unseen =
    activity === undefined || activity.unseen <= 0
      ? undefined
      : footLabel({ unseen: activity.unseen, since: activity.seenAt, counts: "", now });
  const limit = noteLimit === undefined || noteLimit === null ? undefined : noteLimitLabel(noteLimit);
  return [unseen, binding, limit, describeIndexProgress(fastSearch)?.label, loadedCounts(listings)]
    .filter((part): part is string => part !== undefined && part !== "")
    .join(" · ");
}

/**
 * Whether the phone's Folders page should draw the line at all.
 *
 * Board 2 of `meeting-2026-10-17/phone-inbox/` has no foot (Dev2, "EXACTLY
 * like the mockups"), and a settled workspace has nothing in it worth a line:
 * Settings › Storage names the bucket. What it keeps is the reason the line
 * came to the phone — a backfill nobody could see moving — so it is drawn
 * while the index is filling, stuck or failed, while there is no bucket, and
 * while the free plan is near its cap.
 */
export function footNeedsSaying({
  storage,
  fastSearch,
  noteLimit,
}: {
  storage: ConsoleStorage | null | undefined;
  fastSearch: FastSearchStatus | null;
  noteLimit?: NoteLimit | null;
}): boolean {
  if (storage === null || (noteLimit !== undefined && noteLimit !== null)) return true;
  if (fastSearch?.state === "failed") return true;
  const progress = indexProgress(fastSearch);
  return progress !== null && (progress.kind === "none" || progress.kind === "counting" || progress.kind === "partial");
}
