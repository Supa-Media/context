/**
 * @jest-environment jsdom
 */

/**
 * Headings, checkboxes and links from the keyboard (SUPA-344,
 * `noteShortcuts.ts`), and none of it while `notes.format-shortcuts` is off.
 *
 * SABOTAGE: `return false` for `return true` in `key` fails the read-only
 * cases; dropping `Prec.high` fails the link (the line is deleted); dropping
 * the flag check fails "off"; dropping `inWidget` fails the table's cell;
 * dropping `cellKeys` fails the heading keys in a cell; dropping `onTitle` fails the title, `inProperties` the properties, and
 * `HEADING_MARK` the headings.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { FLAGS } from "@context/shared/src/flags.cjs";
import { describeBinding, type Command } from "../features/design/keymap";
import { LiveEditor } from "../features/console/files/LiveEditor.web";
import { editorExtensions } from "../features/console/files/editorSetup";
import { editorMenuItems } from "../features/console/files/editorMenu";
import { applyLink, cancelLink } from "../features/console/files/linkSelection";
import { runEditorMenuAction } from "../features/console/files/liveEditorWeb/contextMenu";
import { linkWords, noteShortcuts, toggleCheckbox, toggleHeading } from "../features/console/files/noteShortcuts";
import { NOTE_SHORTCUTS_FLAG, setNoteShortcuts } from "../features/console/files/noteShortcutsFlag";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom lays nothing out, and deleting a line measures it.
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  setNoteShortcuts(false);
  document.body.replaceChildren();
});

function mount(doc: string, from = 0, to = from, { editable = true, sheet = true } = {}) {
  const asked: string[] = [];
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: { anchor: from, head: to },
      extensions: [
        ...editorExtensions({
          editable,
          editableCompartment: new Compartment(),
          handlers: { current: { onChange: () => {}, onSave: () => {} } },
        }),
        // Last, as `mount.ts` has it: the keys must win from there.
        noteShortcuts(() => (sheet ? (words) => asked.push(words) : undefined)),
      ],
    }),
    parent: document.body,
  });
  cleanups.push(() => view.destroy());
  return { view, asked, doc: () => view.state.doc.toString() };
}

const MAC = /Mac|iP(hone|[oa]d)/.test((navigator as { platform?: string }).platform ?? "");
type Chord = { key: string; keyCode: number; shift?: boolean; alt?: boolean };
/** What a US keyboard sends, a Mac's ⌥ composing its character. */
const HEADING: Record<1 | 2 | 3, Chord> = {
  1: { key: MAC ? "¡" : "1", keyCode: 49, alt: true },
  2: { key: MAC ? "™" : "2", keyCode: 50, alt: true },
  3: { key: MAC ? "£" : "3", keyCode: 51, alt: true },
};
const CHECKBOX: Chord = { key: "(", keyCode: 57, shift: true };
const LINK: Chord = { key: "K", keyCode: 75, shift: true };

/** Press it; whether the editor took it from the browser. */
function press(target: HTMLElement, chord: Chord): boolean {
  const event = new KeyboardEvent("keydown", {
    key: chord.key,
    keyCode: chord.keyCode,
    shiftKey: chord.shift === true,
    altKey: chord.alt === true,
    metaKey: MAC,
    ctrlKey: !MAC,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("a heading key", () => {
  test.each<[1 | 2 | 3, string]>([[1, "# "], [2, "## "], [3, "### "]])("%i makes the line that heading, and body text again", (level, mark) => {
    setNoteShortcuts(true);
    const { view, doc } = mount("one\nsome words\nthree", 8);
    expect(press(view.contentDOM, HEADING[level])).toBe(true);
    expect(doc()).toBe(`one\n${mark}some words\nthree`);
    press(view.contentDOM, HEADING[level]);
    expect(doc()).toBe("one\nsome words\nthree");
  });

  test("replaces the heading the line was, and never stacks on it", () => {
    const { view, doc } = mount("# Plans", 4);
    toggleHeading(view, "## ");
    expect(doc()).toBe("## Plans");
  });
});

describe("the checkbox key", () => {
  test.each([
    ["words", "- [ ] words", "words"],
    ["- item", "- [ ] item", "item"],
    ["  * item", "  * [ ] item", "  item"],
    ["2. item", "2. [ ] item", "2. item"],
    ["", "- [ ] ", ""],
    ["## Plans", "- [ ] Plans", "Plans"],
    ["  ###### Plans", "  - [ ] Plans", "  Plans"],
    ["## ", "- [ ] ", ""],
    ["[x] done", "- [x] done", "done"],
    ["[ ] to do", "- [ ] to do", "to do"],
    ["#plans", "- [ ] #plans", "#plans"],
  ])("%j becomes %j, then %j", (start, once, twice) => {
    setNoteShortcuts(true);
    const { view, doc } = mount(start, start.length);
    expect(press(view.contentDOM, CHECKBOX)).toBe(true);
    expect(doc()).toBe(once);
    expect(view.state.selection.main.head).toBe(once.length);
    press(view.contentDOM, CHECKBOX);
    expect(doc()).toBe(twice);
  });

  test.each([
    ["the first line", "# Trip\n\n# Plans", 3],
    ["the line under properties", "---\nstatus: open\n---\n\n# Trip\n\n# Plans", 28],
  ])("leaves the note's title alone when it is %s, and takes the key", (_where, start, at) => {
    setNoteShortcuts(true);
    const { view, doc } = mount(start, at);
    expect(view.state.doc.lineAt(at).text).toBe("# Trip");
    // Twice: the second press used to add another box instead of undoing the first.
    for (const _press of [1, 2]) expect(press(view.contentDOM, CHECKBOX)).toBe(true);
    expect(doc()).toBe(start);
    // A later heading of the same size is an ordinary one.
    view.dispatch({ selection: { anchor: start.length } });
    press(view.contentDOM, CHECKBOX);
    expect(doc()).toBe(start.replace("# Plans", "- [ ] Plans"));
  });

  test("takes a ticked box off too, rather than putting a second in front", () => {
    const { view, doc } = mount("- [x] done", 8);
    toggleCheckbox(view);
    expect(doc()).toBe("done");
  });
});

describe("the link key", () => {
  test("asks for a link over the selected words, and keeps them", () => {
    setNoteShortcuts(true);
    const { view, asked, doc } = mount("see the plan today", 4, 12);
    expect(press(view.contentDOM, LINK)).toBe(true);
    expect(asked).toEqual(["the plan"]);
    expect(doc()).toBe("see the plan today");
    applyLink(view, { kind: "url", url: "https://example.com" });
    expect(doc()).toBe("see [the plan](https://example.com) today");
  });

  test("a link not chosen leaves the words selected", () => {
    const { view, doc } = mount("see the plan today", 4, 12);
    linkWords(view, () => {});
    cancelLink(view);
    expect(doc()).toBe("see the plan today");
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("the plan");
  });

  test("where there is no sheet, the words stay and the pair goes after them", () => {
    setNoteShortcuts(true);
    const { view, doc } = mount("see the plan today", 4, 12, { sheet: false });
    press(view.contentDOM, LINK);
    expect(doc()).toBe("see the plan[[]] today");
  });

  test("with nothing selected it opens a link at the caret", () => {
    setNoteShortcuts(true);
    const { view, asked, doc } = mount("see ", 4);
    press(view.contentDOM, LINK);
    expect(asked).toEqual([]);
    expect(doc()).toBe("see [[]]");
    expect(view.state.selection.main.head).toBe(6);
  });
});

describe("where the keys do nothing new", () => {
  test("off, the heading and checkbox keys are the browser's and ⌘⇧K still deletes the line", () => {
    const { view, asked, doc } = mount("one\ntwo", 1, 3);
    for (const chord of [HEADING[1], HEADING[2], HEADING[3], CHECKBOX]) expect(press(view.contentDOM, chord)).toBe(false);
    expect(doc()).toBe("one\ntwo");
    press(view.contentDOM, LINK);
    expect(asked).toEqual([]);
    expect(doc()).toBe("two");
  });

  test("a read-only note is left alone, and so is the page", () => {
    setNoteShortcuts(true);
    const { view, asked, doc } = mount("see the plan", 4, 12, { editable: false });
    for (const chord of [HEADING[1], CHECKBOX, LINK]) expect(press(view.contentDOM, chord)).toBe(true);
    expect(doc()).toBe("see the plan");
    expect(asked).toEqual([]);
  });

  test("the note's properties keep every line", () => {
    setNoteShortcuts(true);
    const start = "---\nstatus: open\n---\n\n# Trip\n\nwords";
    for (const at of [0, 8, 18]) {
      const { view, doc } = mount(start, at);
      for (const chord of [HEADING[1], HEADING[2], CHECKBOX]) expect(press(view.contentDOM, chord)).toBe(true);
      expect(doc()).toBe(start);
    }
  });

  test("a table's cell keeps its source", () => {
    setNoteShortcuts(true);
    const table = "| a | b |\n| - | - |\n| c | d |";
    const { view, asked, doc } = mount(`${table}\n\nend`, table.length + 3);
    const cell = view.contentDOM.querySelector<HTMLElement>("td[contenteditable], td [contenteditable]")!;
    expect(cell).not.toBeNull();
    cell.focus();
    expect(document.activeElement).toBe(cell);
    // On the cell, and on the editor round it, where one that reached the keymap would land.
    for (const chord of [HEADING[1], CHECKBOX, LINK]) press(cell, chord);
    for (const chord of [HEADING[1], CHECKBOX]) press(view.contentDOM, chord);
    expect(doc()).toBe(`${table}\n\nend`);
    expect(asked).toEqual([]);
  });
});

describe("the heading and link keys with the caret in a table's cell", () => {
  function inCell(editable = true) {
    const table = "| a | b |\n| - | - |\n| c | d |";
    const { view, doc } = mount(`${table}\n\nend`, table.length + 3, undefined, { editable });
    const cell = view.contentDOM.querySelector<HTMLElement>("td[contenteditable], td [contenteditable]")!;
    cell.focus();
    expect(document.activeElement).toBe(cell);
    return { cell, doc, start: doc(), words: cell.textContent };
  }

  // Safari opens a bookmark on ⌘⌥1 to 3, and the note is gone.
  test.each([1, 2, 3] as const)("%i is kept from the browser, and writes nothing", (level) => {
    setNoteShortcuts(true);
    const { cell, doc, start, words } = inCell();
    for (const _press of [1, 2]) expect(press(cell, HEADING[level])).toBe(true);
    expect(doc()).toBe(start);
    expect(cell.textContent).toBe(words);
    expect(document.activeElement).toBe(cell);
  });

  // Firefox opens its console on Ctrl+Shift+K, and the caret goes there.
  test("the link key is kept from the browser too", () => {
    setNoteShortcuts(true);
    const { cell, doc, start } = inCell();
    expect(press(cell, LINK)).toBe(true);
    expect(doc()).toBe(start);
  });

  test("are the browser's while the flag is off", () => {
    const { cell, doc, start } = inCell();
    for (const chord of [HEADING[1], HEADING[2], HEADING[3], LINK]) expect(press(cell, chord)).toBe(false);
    expect(doc()).toBe(start);
  });

  test("leave typing alone: a plain digit is still the cell's", () => {
    setNoteShortcuts(true);
    const { cell } = inCell();
    const digit = new KeyboardEvent("keydown", { key: "1", keyCode: 49, bubbles: true, cancelable: true });
    cell.dispatchEvent(digit);
    expect(digit.defaultPrevented).toBe(false);
  });
});

describe("the right-click menu", () => {
  const ROWS: [string, Command, string, string][] = [
    ["heading1", "heading1", "⌘⌥1", "Ctrl+Alt+1"],
    ["heading2", "heading2", "⌘⌥2", "Ctrl+Alt+2"],
    ["heading3", "heading3", "⌘⌥3", "Ctrl+Alt+3"],
    ["task", "task", "⌘⇧9", "Ctrl+Shift+9"],
    ["link", "link", "⌘⇧K", "Ctrl+Shift+K"],
  ];
  const printed = (id: string, shortcuts: boolean, apple: boolean) =>
    editorMenuItems({ canEdit: true, hasSelection: true, apple, shortcuts })
      .flatMap((item) => [item, ...(item.items ?? [])])
      .find((item) => item.id === id)?.shortcut;

  test.each(ROWS)("%s prints its key, only while the keys are on", (id, command, mac, other) => {
    expect(describeBinding(command, true)).toBe(mac);
    expect(printed(id, true, true)).toBe(mac);
    expect(printed(id, true, false)).toBe(other);
    expect(printed(id, false, true)).toBeUndefined();
  });
});

describe("the menu's checkbox row", () => {
  const choose = (view: EditorView) =>
    runEditorMenuAction("task", {
      view: { current: view },
      menuAt: null,
      setTableAt: () => {},
      handlers: {
        current: {
          onChange: () => {},
          onSave: () => {},
          controls: undefined,
          onFocus: undefined,
          onBlur: undefined,
          onTitleCaret: undefined,
          onDictate: undefined,
        },
      },
    });

  test.each([
    ["# Trip\n\n## Plans", "# Trip\n\n- [ ] Plans"],
    ["# Trip", "# Trip"],
    ["[x] done", "- [x] done"],
  ])("does what the key does while the keys are on: %j", (start, after) => {
    setNoteShortcuts(true);
    const { view, doc } = mount(start, start.length);
    choose(view);
    expect(doc()).toBe(after);
  });

  test("is as it was while they are off", () => {
    const { view, doc } = mount("## Plans", 4);
    choose(view);
    expect(doc()).toBe("- [ ] ## Plans");
  });

  test("leaves the title alone while they are off too, however often it is chosen", () => {
    const { view, doc } = mount("# Trip\n\nwords", 3);
    // After each one: here, without the title's own lock, a second would take the first off again.
    for (const _choice of [1, 2]) {
      choose(view);
      expect(doc()).toBe("# Trip\n\nwords");
    }
  });
});

describe("a link in the note's properties", () => {
  const start = "---\nstatus: open\n---\n\n# Trip\n\nwords";

  // A pick wrote `[[Plan|status: open]]` over the line, and the property was gone.
  test.each([["the words selected", 4, 16], ["nothing selected", 16, 16]])("is not made by the key or the menu's row, with %s", (_what, from, to) => {
    setNoteShortcuts(true);
    const { view, asked, doc } = mount(start, from, to);
    expect(press(view.contentDOM, LINK)).toBe(true);
    runEditorMenuAction("link", {
      view: { current: view },
      menuAt: null,
      setTableAt: () => {},
      handlers: {
        current: {
          onChange: () => {},
          onSave: () => {},
          controls: undefined,
          onFocus: undefined,
          onBlur: undefined,
          onTitleCaret: undefined,
          onDictate: undefined,
          onAskLink: (words) => asked.push(words),
        },
      },
    });
    expect(asked).toEqual([]);
    expect(doc()).toBe(start);
  });

  test("nor from a selection that starts in them and ends in the note", () => {
    setNoteShortcuts(true);
    const { view, asked, doc } = mount(start, 4, start.length);
    press(view.contentDOM, LINK);
    expect(asked).toEqual([]);
    expect(doc()).toBe(start);
  });
});

describe("the web editor", () => {
  function open(shortcuts: boolean) {
    setNoteShortcuts(shortcuts);
    const asked: string[] = [];
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    cleanups.push(() => act(() => root.unmount()));
    act(() =>
      root.render(
        createElement(LiveEditor, {
          value: "see the plan today",
          editable: true,
          onChange: () => {},
          onSave: () => {},
          accessibilityLabel: "Today, note",
          onAskLink: (words: string) => asked.push(words),
        }),
      ),
    );
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    act(() => view.dispatch({ selection: { anchor: 4, head: 12 } }));
    return { view, asked };
  }

  test("has the keys, and its link key asks its host", () => {
    const { view, asked } = open(true);
    act(() => void press(view.contentDOM, LINK));
    expect(asked).toEqual(["the plan"]);
    expect(view.state.doc.toString()).toBe("see the plan today");
  });

  test("has none of them while the flag is off", () => {
    const { view, asked } = open(false);
    act(() => void press(view.contentDOM, HEADING[1]));
    expect(view.state.doc.toString()).toBe("see the plan today");
    expect(asked).toEqual([]);
  });
});

test("the flag is a real one, on for staff and not yet for everyone", () => {
  const flag = (FLAGS as Record<string, { defaultOn?: boolean; staff?: boolean }>)[NOTE_SHORTCUTS_FLAG];
  expect(flag).toBeDefined();
  expect(flag.defaultOn).not.toBe(true);
  expect(flag.staff).toBe(true);
});
