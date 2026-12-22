/**
 * What a move into another workspace says, which is only what the person has to act on.
 *
 * A pure module, so its sentences are checked without a renderer. The row
 * leaves the tree on the press (`useContextMoves`), so a move under way and a
 * move that finished say nothing (Sayo, 2026-12-14: the "Moving…" line stayed
 * above the note after the move had ended). Two are left to say:
 *
 *  - **finished with something left behind.** "Moved" over a folder that still
 *    has three encrypted notes in it sends somebody to the other workspace
 *    looking for notes that are not there, so the count, the reason and the
 *    names are given.
 *  - **failed**, the only one that offers to try again. Everything already
 *    carried stays carried, so the count leads: that is what stops somebody
 *    thinking a move that stopped partway did nothing.
 *
 * Every line is short and names the item, never its path.
 */

import type { ContextMoveProgress } from "./browser";

export interface ContextMoveNotice {
  id: string;
  text: string;
  /** Whether to offer picking it back up. Only ever on a failure. */
  resumable: boolean;
  /**
   * What the dismiss control says. "Dismiss" where the server keeps the answer
   * (a finished move, or a failure that carried nothing); "Not now" on a
   * failure partway, which comes back until it is finished.
   */
  dismissLabel: "Dismiss" | "Not now";
}

/** `312 notes` / `1 note`, because "1 notes" is the tell that nobody read it. */
function countOf(objects: number): string {
  return objects === 1 ? "1 note" : `${objects} notes`;
}

/**
 * The moved item by its own name, not its path.
 *
 * The full `from → @dest/to` pair read as a log line, and the person already
 * knows where they pressed: what they need is which thing, and where it went.
 */
function nameOf(path: string): string {
  const segments = path.split("/").filter((segment) => segment.length > 0);
  // A note without `.md`, the way the tree names it.
  return (segments[segments.length - 1] ?? path).replace(/\.md$/i, "");
}

/** The server's reason as a second sentence, or nothing — never a stand-in. */
function reasonOf(error: string | undefined): string {
  const reason = (error ?? "").trim();
  if (reason.length === 0) return "";
  return ` ${/[.!?]$/.test(reason) ? reason : `${reason}.`}`;
}

export function describeContextMove(move: ContextMoveProgress): ContextMoveNotice {
  const name = nameOf(move.from);
  if (move.status === "failed") {
    return {
      id: move.id,
      // A count when there is one, because a move that stopped at batch forty
      // really did carry the first thirty-nine, and "didn't move" over that
      // sends somebody looking in the wrong context.
      text:
        (move.objects === 0
          ? `${name} didn't move to ${move.destination}.`
          : `${name} stopped partway: ${countOf(move.objects)} ${move.objects === 1 ? "is" : "are"} in ${move.destination}.`) +
        reasonOf(move.error),
      resumable: true,
      dismissLabel: move.objects === 0 ? "Dismiss" : "Not now",
    };
  }
  const lines = [`Moved ${name} to ${move.destination}.`];
  const encrypted = move.skipped.filter((entry) => entry.reason === "encrypted");
  const large = move.skipped.filter((entry) => entry.reason === "too_large");
  if (encrypted.length > 0) {
    lines.push(
      `${encrypted.length === 1 ? "1 encrypted note" : `${encrypted.length} encrypted notes`} stayed here: ` +
        `${encrypted.map((entry) => nameOf(entry.path)).join(", ")}.`,
    );
  }
  if (large.length > 0) {
    lines.push(
      `${large.length === 1 ? "1 file" : `${large.length} files`} too large to move stayed here; ` +
        `upload ${large.length === 1 ? "it" : "them"} there: ${large.map((entry) => nameOf(entry.path)).join(", ")}.`,
    );
  }
  return {
    id: move.id,
    text: lines.join(" "),
    resumable: false,
    dismissLabel: "Dismiss",
  };
}

/**
 * The lines worth drawing, newest first, minus anything already dismissed:
 * a move that stopped, and one that left notes behind.
 */
export function contextMoveNotices(
  moves: readonly ContextMoveProgress[],
  dismissed: ReadonlySet<string>,
): ContextMoveNotice[] {
  return moves
    .filter((move) => move.status === "failed" || (move.status === "complete" && move.skipped.length > 0))
    .filter((move) => !dismissed.has(move.id))
    .map(describeContextMove);
}
