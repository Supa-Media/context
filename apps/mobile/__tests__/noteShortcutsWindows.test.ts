/**
 * @jest-environment jsdom
 */

/**
 * The heading keys on Windows (SUPA-344), which reports AltGr as Ctrl+Alt: a
 * character somebody types with it is typed, and never makes a heading. In a
 * file of its own because CodeMirror asks which platform it is on once, as it
 * loads.
 */

import { expect, test } from "@jest/globals";

test("AltGr+2 on a German keyboard types ², and Ctrl+Alt+2 on a US one is Heading 2", () => {
  Object.defineProperty(navigator, "platform", { configurable: true, value: "Win32" });
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { EditorView } = require("@codemirror/view") as typeof import("@codemirror/view");
  const { Compartment } = require("@codemirror/state") as typeof import("@codemirror/state");
  const { editorExtensions } = require("../features/console/files/editorSetup") as typeof import("../features/console/files/editorSetup");
  const { noteShortcuts } = require("../features/console/files/noteShortcuts") as typeof import("../features/console/files/noteShortcuts");
  const { setNoteShortcuts } = require("../features/console/files/noteShortcutsFlag") as typeof import("../features/console/files/noteShortcutsFlag");
  /* eslint-enable @typescript-eslint/no-require-imports */
  setNoteShortcuts(true);
  let view = new EditorView({ doc: "word", extensions: [noteShortcuts(() => undefined)], parent: document.body });
  const press = (key: string, target?: HTMLElement) => {
    const event = new KeyboardEvent("keydown", { key, keyCode: 50, ctrlKey: true, altKey: true, bubbles: true, cancelable: true });
    (target ?? view.contentDOM).dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(press("²")).toBe(false);
  expect(view.state.doc.toString()).toBe("word");
  expect(press("2")).toBe(true);
  expect(view.state.doc.toString()).toBe("## word");
  view.destroy();

  // In a table's cell too: the character is typed, and the heading key does nothing at all.
  const table = "| a | b |\n| - | - |\n| c | d |\n\nend";
  view = new EditorView({
    doc: table,
    extensions: [
      ...editorExtensions({ editable: true, editableCompartment: new Compartment(), handlers: { current: { onChange: () => {}, onSave: () => {} } } }),
      noteShortcuts(() => undefined),
    ],
    parent: document.body,
  });
  view.dispatch({ selection: { anchor: table.length } });
  const cell = view.contentDOM.querySelector<HTMLElement>("td[contenteditable], td [contenteditable]")!;
  cell.focus();
  expect(document.activeElement).toBe(cell);
  expect(press("²", cell)).toBe(false);
  expect(press("2", cell)).toBe(true);
  expect(view.state.doc.toString()).toBe(table);
  view.destroy();
});
