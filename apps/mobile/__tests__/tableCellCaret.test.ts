/**
 * @jest-environment jsdom
 *
 * TYPING IN A TABLE CELL WITH THE NOTE'S CARET LEFT AT THE TABLE'S END.
 *
 * Escape, and having just typed the table, leave it there. A caret there
 * once made the first letter in a cell turn the grid back into its source,
 * which threw the cell away with the focus and the rest of the word.
 */

import { expect, test } from "@jest/globals";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { editorExtensions } from "../features/console/files/editorSetup";

const TABLE = "| a | b |\n| --- | --- |\n| 1 | 2 |";

test("the grid stays drawn and the cell keeps focus and its words", () => {
  const parent = document.createElement("div");
  document.body.append(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: `# Title\n\n${TABLE}\n\nafter\n`,
      selection: { anchor: 9 + TABLE.length },
      extensions: editorExtensions({ editable: true, editableCompartment: new Compartment(), handlers: { current: { onChange: () => {}, onSave: () => {} } } }),
    }),
  });
  const header = () => view.dom.querySelector<HTMLElement>('[data-lp-row="-1"][data-lp-column="0"]');
  const cell = header()!;
  cell.focus();
  cell.textContent = "ab";
  cell.dispatchEvent(new window.Event("input", { bubbles: true }));
  expect(header()).toBe(cell);
  expect(document.activeElement).toBe(cell);
  expect(view.state.doc.toString()).toContain("| ab | b |");
  view.destroy();
});
