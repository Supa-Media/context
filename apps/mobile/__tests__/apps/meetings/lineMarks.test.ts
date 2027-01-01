/**
 * A list in the meeting's notes looks like a list and is saved as Markdown
 * (`packages/meetings/screens/logic/lineMarks.ts`).
 *
 * SABOTAGE, each applied, run and reverted: `asMarkdown` returning its input
 * fails "saved as Markdown"; `drawnMark` returning null fails "a dash typed";
 * `continuedLine` returning null fails "Return".
 */

import { expect, test } from "@jest/globals";
import { asDrawn, asMarkdown, continuedLine, drawnMark, toggledLine } from "../../../../../packages/meetings/screens/logic/lineMarks";

const SAVED = "- Yard\n  - deeper\n- [ ] Ask Jonah\n- [x] Called\n3. third\na - b\n\n-not a list";

test("a list is drawn with a page's own marks and saved as Markdown", () => {
  const drawn = asDrawn(SAVED);
  expect(drawn).toBe("• Yard\n  • deeper\n☐ Ask Jonah\n☑ Called\n3. third\na - b\n\n-not a list");
  expect(asMarkdown(drawn)).toBe(SAVED);
});

test("a dash typed at the head of a line becomes a bullet, and nowhere else", () => {
  expect(drawnMark("one\n-", "one\n- ")).toEqual({ text: "one\n• ", caret: 6 });
  expect(drawnMark("• [ ]", "• [ ] ")).toEqual({ text: "☐ ", caret: 2 });
  expect(drawnMark("a -", "a - ")).toBeNull();
  // A paste is left exactly as it came.
  expect(drawnMark("", "- one\n- two")).toBeNull();
});

test("Return carries the list on, and ends it on an empty line", () => {
  expect(continuedLine("☑ Called", "☑ Called\n")).toEqual({ text: "☑ Called\n☐ ", caret: 11 });
  expect(continuedLine("• one\n• ", "• one\n• \n")).toEqual({ text: "• one\n", caret: 6 });
});

test("a key puts its mark on the line, and the same key takes it off", () => {
  const on = toggledLine("Ask Jonah", 3, "☐ ");
  expect(on).toEqual({ text: "☐ Ask Jonah", caret: 5 });
  expect(toggledLine(on.text, on.caret, "☐ ").text).toBe("Ask Jonah");
  expect(toggledLine(on.text, on.caret, "• ").text).toBe("• Ask Jonah");
});
