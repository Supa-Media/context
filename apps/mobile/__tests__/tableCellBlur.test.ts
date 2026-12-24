/**
 * @jest-environment jsdom
 *
 * The `blur` command from inside a table cell. A cell is an editable element of
 * its own, so blurring `contentDOM` leaves the caret (and a phone's keyboard)
 * in it. `tableEditing.test.ts` covers the rest of the grid.
 */

import { expect, test } from "@jest/globals";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { editorExtensions, runCommand } from "../features/console/files/editorSetup";

test("the blur command releases a cell, not only the document", () => {
  // What refuses a swipe's caret, and what the phone's Done key sends.
  const parent = document.createElement("div");
  document.body.append(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: "# Title\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nafter\n",
      extensions: editorExtensions({
        editable: true,
        editableCompartment: new Compartment(),
        handlers: { current: { onChange: () => {}, onSave: () => {} } },
      }),
    }),
  });
  const cell = view.dom.querySelector<HTMLElement>('[data-lp-row="0"][data-lp-column="0"]')!;
  cell.focus();
  expect(document.activeElement).toBe(cell);
  runCommand(view, { name: "blur" });
  expect(document.activeElement).not.toBe(cell);
  view.destroy();
  parent.remove();
});
