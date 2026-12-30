/**
 * WHAT A MOVE INTO ANOTHER WORKSPACE SAYS, AND WHEN IT SAYS NOTHING.
 *
 * It goes on after the press, and can end while nobody is looking, so these are the readings that would send somebody to
 * the wrong place: a move that left notes behind and reads as clean, a move that stopped halfway and reads as "nothing
 * happened", and a move under way that says anything at all.
 */

import { describe, expect, test } from "@jest/globals";
import { contextMoveLine } from "../features/console/files/contextMoveNotice";
import { unfinishedLine } from "../features/console/files/quietLines";
import type { ContextMoveProgress } from "../features/console/files/browser";

function move(over: Partial<ContextMoveProgress> = {}): ContextMoveProgress {
  return { id: "m1", from: "1-projects/acme", to: "work/acme", destination: "@work", status: "moving", objects: 0, skipped: [], ...over };
}
const left = (...skipped: [path: string, reason: "encrypted" | "too_large"][]) =>
  contextMoveLine(move({ status: "complete", objects: 9, skipped: skipped.map(([path, reason]) => ({ path, reason })) }))?.message;

/** Sayo, 2026-12-14: "Moving X to @v2l…" stayed above the note after the move had ended. The row leaving the tree says it. */
test("a move under way says nothing, and neither does one that carried everything", () => {
  expect(contextMoveLine(move())).toBeNull();
  expect(contextMoveLine(move({ objects: 240 }))).toBeNull();
  expect(contextMoveLine(move({ status: "complete", objects: 3 }))).toBeNull();
});

test("one that carried nothing says so", () => {
  expect(contextMoveLine(move({ status: "failed" }))).toEqual({ icon: "bang", message: "Couldn't move acme to @work" });
});

describe("one that stopped partway", () => {
  test("is the app's to finish, and never reads as nothing moved", () => {
    expect(contextMoveLine(move({ status: "failed", objects: 120 }))).toBeNull();
  });

  test("asks for the person when it can't, in a line that stays", () => {
    let pressed = 0;
    const line = unfinishedLine(move({ status: "failed", objects: 120 }), () => { pressed += 1; });
    expect(line).toMatchObject({ icon: "bang", message: "Couldn't finish moving acme to @work", action: "Try again", stays: true });
    line.undo!();
    expect(pressed).toBe(1);
  });
});

test("what was left behind is named as the tree names it, never by its path", () => {
  expect(left(["1-projects/acme/secret.md", "encrypted"])).toBe("secret is encrypted, so it stayed here");
  expect(left(["1-projects/acme/talk.mp4", "too_large"])).toBe("talk.mp4 is too large to move, so it stayed here");
  expect(left(["a.md", "encrypted"], ["b.md", "encrypted"])).toBe("2 encrypted notes stayed in acme");
  expect(left(["a.mp4", "too_large"], ["b.mp4", "too_large"])).toBe("2 files too large to move stayed in acme");
  expect(left(["a.md", "encrypted"], ["b.mp4", "too_large"])).toBe("2 encrypted or large files stayed in acme");
});
