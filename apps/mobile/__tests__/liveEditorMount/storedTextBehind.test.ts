/**
 * @jest-environment jsdom
 */
import { expect, test } from "@jest/globals";
import { mount, viewIn } from "./fixtures";

test("the stored text comes back a letter behind the editor", () => {
  const typed = "# Trip\namber0 birch1 ";
  const front = "---\ncreated: 2026-12-25\n---\n";
  const m = mount({ value: typed, editable: true, notePath: "inbox/trip.md" });
  const v = viewIn(m.container);
  v.dispatch({ selection: { anchor: typed.length }, userEvent: "select.pointer" });
  v.dispatch({ changes: { from: typed.length, insert: "c" }, selection: { anchor: typed.length + 1 }, userEvent: "input.type" });
  m.update({ value: front + typed, notePath: "inbox/trip.md" });
  const at = v.state.selection.main.head;
  v.dispatch({ changes: { from: at, insert: "edar2" }, selection: { anchor: at + 5 }, userEvent: "input.type" });
  expect(v.state.doc.toString().slice(front.length)).toBe("# Trip\namber0 birch1 cedar2");
  m.unmount();
});
