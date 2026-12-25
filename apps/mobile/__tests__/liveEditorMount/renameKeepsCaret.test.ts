/**
 * @jest-environment jsdom
 */
/** A note named while somebody types keeps the caret, though the app's copy of the text is a letter behind the editor. */
import { expect, test } from "@jest/globals";
import { editorEngaged } from "../../features/console/files/livePreview/engagement";
import { mount, viewIn } from "./fixtures";

const TEXT = "# Title\nw000 w001 w002";

test("the caret stays at the end of the sentence when the name changes a letter later", () => {
  const m = mount({ value: TEXT, editable: true, notePath: "inbox/untitled.md" });
  const view = viewIn(m.container);
  view.dispatch({ selection: { anchor: TEXT.length }, userEvent: "select.pointer" });
  // One letter the app has not drawn back yet, then the new name with the older text, then the letter.
  view.dispatch({ changes: { from: TEXT.length, insert: "x" }, selection: { anchor: TEXT.length + 1 }, userEvent: "input.type" });
  m.update({ value: TEXT, notePath: "inbox/Title.md" });
  m.update({ value: `${TEXT}x`, notePath: "inbox/Title.md" });
  expect(view.state.doc.toString()).toBe(`${TEXT}x`);
  expect(view.state.selection.main.head).toBe(TEXT.length + 1);
  m.unmount();
});

test("another note still opens at its own beginning", () => {
  const m = mount({ value: TEXT, editable: true, notePath: "a.md" });
  const view = viewIn(m.container);
  view.dispatch({ selection: { anchor: TEXT.length }, userEvent: "select.pointer" });
  m.update({ value: "# Other\nwords of its own", notePath: "b.md" });
  expect(view.state.selection.main.head).toBe(0);
  expect(view.state.field(editorEngaged)).toBe(false);
  m.unmount();
});
