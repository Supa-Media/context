/**
 * WHAT A MOVE INTO ANOTHER CONTEXT TELLS THE PERSON WHO STARTED IT.
 *
 * The only file operation whose outcome arrives as a *sentence*. Everything
 * else in the console finishes inside the press and reports itself by the tree
 * changing; this one is still running after the toast is gone, and can finish
 * while nobody is looking at the screen at all.
 *
 * So the wording is load-bearing, and these are the readings that would send
 * somebody to the wrong place:
 *
 *  - **"Moved" over a move that left things behind.** They go to the other
 *    context, the encrypted notes are not there, and the only honest place to
 *    learn that was a line that did not mention it.
 *  - **A failure that reads as "nothing happened".** A move that stopped at
 *    batch forty really did carry thirty-nine batches, and somebody who
 *    concludes otherwise looks for their notes in the context they left.
 *  - **A running move that says anything.** It outlived the move it was about.
 *
 * And every line is short: it shares one row with its controls.
 */

import { describe, expect, test } from "@jest/globals";
import {
  contextMoveNotices,
  describeContextMove,
} from "../features/console/files/contextMoveNotice";
import type { ContextMoveProgress } from "../features/console/files/browser";

function move(over: Partial<ContextMoveProgress> = {}): ContextMoveProgress {
  return {
    id: "m1",
    from: "1-projects/acme",
    to: "work/acme",
    destination: "@work",
    status: "moving",
    objects: 0,
    skipped: [],
    ...over,
  };
}

describe("what is said at all", () => {
  /** Sayo, 2026-12-14: "Moving X to @v2l…" stayed above the note after the move had ended. The row leaving the tree says it. */
  test("a move under way says nothing, and neither does one that carried everything", () => {
    // SABOTAGE: letting `moving` through the filter draws a line for every move again.
    expect(contextMoveNotices([move(), move({ id: "m2", objects: 240 })], new Set())).toEqual([]);
    expect(contextMoveNotices([move({ status: "complete", objects: 3 })], new Set())).toEqual([]);
  });

  test("a move that stopped is", () => {
    expect(contextMoveNotices([move({ status: "failed" })], new Set())).toHaveLength(1);
  });
});

describe("when it finishes", () => {
  test("something left behind is not reported as a clean move", () => {
    const notice = describeContextMove(
      move({
        status: "complete",
        objects: 9,
        skipped: [
          { path: "1-projects/acme/secret.md", reason: "encrypted" },
          { path: "1-projects/acme/pay.md", reason: "encrypted" },
        ],
      }),
    );

    expect(notice.text).toContain("Moved acme to @work.");
    expect(notice.text).toContain("2 encrypted notes stayed here");
    expect(notice.text).toContain("secret, pay.");
    // The names the tree shows, never a path.
    expect(notice.text).not.toContain("1-projects");
  });

  test("a file too large to cross is named apart from the encrypted notes", () => {
    const notice = describeContextMove(
      move({
        status: "complete",
        objects: 4,
        skipped: [
          { path: "1-projects/acme/secret.md", reason: "encrypted" },
          { path: "1-projects/acme/talk.mp4", reason: "too_large" },
        ],
      }),
    );
    expect(notice.text).toContain("1 encrypted note stayed here: secret.");
    expect(notice.text).toContain("1 file too large to move stayed here; upload it there");
    expect(notice.text).toContain(": talk.mp4.");
    expect(notice.text).not.toMatch(/encrypted[^.]*talk\.mp4/);
  });

  test("one of them is named in the singular", () => {
    const notice = describeContextMove(
      move({
        status: "complete",
        objects: 1,
        skipped: [{ path: "a.md", reason: "encrypted" }],
      }),
    );
    expect(notice.text).toBe("Moved acme to @work. 1 encrypted note stayed here: a.");
  });

  test("a dismissed one stops being drawn", () => {
    const done = move({ id: "m2", status: "complete", objects: 3, skipped: [{ path: "a.md", reason: "encrypted" }] });
    expect(contextMoveNotices([done], new Set())).toHaveLength(1);
    expect(contextMoveNotices([done], new Set(["m2"]))).toHaveLength(0);
  });
});

describe("when it stops", () => {
  test("it leads with what did move, then the reason, and offers to try again", () => {
    const notice = describeContextMove(
      move({
        status: "failed",
        objects: 120,
        error: "A note changed while it was being moved, so the move stopped.",
      }),
    );

    expect(notice.text).toBe(
      "acme stopped partway: 120 notes are in @work. A note changed while it was being moved, so the move stopped.",
    );
    // Everything carried stays carried, so "Try again" picks up, not re-runs.
    expect(notice.resumable).toBe(true);
    // Half a folder is in each place: put aside for the session only.
    expect(notice.dismissLabel).toBe("Not now");
  });

  test("a failure that carried nothing says so in one sentence", () => {
    const notice = describeContextMove(move({ status: "failed", objects: 0 }));
    expect(notice.text).toBe("acme didn't move to @work.");
    expect(notice.resumable).toBe(true);
    // Nothing to reunite, so the server keeps the answer and the word is "Dismiss".
    expect(notice.dismissLabel).toBe("Dismiss");
  });

  test("one note carried is singular, and a reason gets its full stop", () => {
    const notice = describeContextMove(
      move({ status: "failed", objects: 1, error: "  Not available in a keyed workspace yet " }),
    );
    expect(notice.text).toBe(
      "acme stopped partway: 1 note is in @work. Not available in a keyed workspace yet.",
    );
  });
});
