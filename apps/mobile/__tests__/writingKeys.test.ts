/**
 * @jest-environment jsdom
 */

/**
 * Writing a note by hand: Enter, Tab, Backspace, Delete and the arrows in
 * lists, headings, quotes and code blocks, pressed on a mounted editor.
 *
 * Every case is one somebody meets in the first minute of writing, and each
 * was wrong when typed through on 2026-12-30 (Dev2: "hand typing notes as a
 * human is actually not great"). `|` is the caret, before and after.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { Compartment, EditorSelection, EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { editorExtensions, runCommand } from "../features/console/files/editorSetup";
import { renumber, shiftItems } from "../features/console/files/writing/listLines";

const views: EditorView[] = [];
afterEach(() => {
  while (views.length > 0) views.pop()!.destroy();
});

/** An editor holding `text`, with `|` the caret, or two of them a selection. */
function mount(text: string, editable = true, showMarkdown = false): EditorView {
  const parts = text.split("|");
  const anchor = parts[0]!.length;
  const head = parts.length > 2 ? anchor + parts[1]!.length : anchor;
  const view = new EditorView({
    state: EditorState.create({
      doc: parts.join(""),
      selection: EditorSelection.range(anchor, head),
      extensions: editorExtensions({
        editable,
        showMarkdown,
        editableCompartment: new Compartment(),
        handlers: { current: { onChange: () => {}, onSave: () => {} } },
      }),
    }),
    parent: document.body.appendChild(document.createElement("div")),
  });
  views.push(view);
  return view;
}

const CODES: Record<string, number> = { Enter: 13, Backspace: 8, Tab: 9, Delete: 46, ArrowLeft: 37, b: 66, i: 73 };

function press(view: EditorView, chord: string): boolean {
  const names = chord.split("-");
  const key = names.pop()!;
  const event = new KeyboardEvent("keydown", { key, keyCode: CODES[key], shiftKey: names.includes("Shift"), ctrlKey: names.includes("Ctrl") } as KeyboardEventInit);
  return runScopeHandlers(view, event, "editor");
}

function type(view: EditorView, text: string): void {
  const { from, to } = view.state.selection.main;
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.type" });
}

function shown(view: EditorView): string {
  const { main } = view.state.selection;
  const text = view.state.doc.toString();
  return main.empty
    ? `${text.slice(0, main.head)}|${text.slice(main.head)}`
    : `${text.slice(0, main.from)}|${text.slice(main.from, main.to)}|${text.slice(main.to)}`;
}

/** `start`, then each step: a key's name in `<…>`, or words typed. */
function after(start: string, ...steps: string[]): string {
  const view = mount(start);
  for (const step of steps) {
    const key = /^<(.+)>$/.exec(step);
    if (key === null) type(view, step);
    else press(view, key[1]!);
  }
  return shown(view);
}

describe("Enter", () => {
  test("a second Enter leaves a list of one item, with no gap and no new bullet", () => {
    expect(after("- one|", "<Enter>", "<Enter>", "after")).toBe("- one\nafter|");
  });
  test("and what is typed next is drawn outside the list", () => {
    const view = mount("- one|");
    for (const step of ["<Enter>", "<Enter>"]) press(view, step.slice(1, -1));
    type(view, "after");
    const names: string[] = [];
    syntaxTree(view.state).iterate({ enter: (node) => void names.push(node.name) });
    expect(names.filter((name) => name === "BulletList" || name === "Paragraph")).toEqual(["BulletList", "Paragraph", "Paragraph"]);
    expect(syntaxTree(view.state).topNode.lastChild?.name).toBe("Paragraph");
    // Indented under the words, or in a callout, it still belongs.
    const kept = mount("- one\n  more\n\n> [!note] x\n> a\nlazy|");
    expect(syntaxTree(kept.state).topNode.firstChild?.to).toBe(12);
    expect(syntaxTree(kept.state).topNode.lastChild?.name).toBe("Blockquote");
  });
  test("and a list inside a list comes out one level at a time", () => {
    expect(after("- a\n  - b|", "<Enter>", "<Enter>")).toBe("- a\n  - b\n- |");
    expect(after("- a\n  - b|", "<Enter>", "<Enter>", "<Enter>", "x")).toBe("- a\n  - b\nx|");
  });
  test("before an item's words opens an item above, and the numbers move on", () => {
    expect(after("- one\n- |two", "<Enter>")).toBe("- one\n- \n- |two");
    expect(after("1. one\n2. |two\n3. three", "<Enter>")).toBe("1. one\n2. \n3. |two\n4. three");
    expect(after("- [x] |done", "<Enter>")).toBe("- [ ] \n- [x] |done");
  });
  test("before a heading's words moves the heading down whole", () => {
    expect(after("words\n## |Plan", "<Enter>")).toBe("words\n\n## |Plan");
  });
  test("an empty quoted line ends the quote", () => {
    expect(after("> said|", "<Enter>", "<Enter>", "after")).toBe("> said\n\nafter|");
    expect(after("> said|", "<Enter>", "more")).toBe("> said\n> more|");
    expect(after("> > in|", "<Enter>", "<Enter>", "x")).toBe("> > in\n>\n> x|");
  });
  test("a closing fence the code pushed in goes back to the margin", () => {
    expect(after("```\n    code\n    ```|", "<Enter>", "after")).toBe("```\n    code\n```\nafter|");
  });
  test("a fence inside the code that is not its closing one stays code", () => {
    expect(after("````\n  ```|\n````", "<Enter>")).toBe("````\n  ```\n  |\n````");
  });
  test("Shift-Enter goes on with the same item, and Enter then starts the next", () => {
    expect(after("- one|", "<Shift-Enter>", "more")).toBe("- one\n  more|");
    expect(after("- one|", "<Shift-Enter>", "more", "<Enter>", "two")).toBe("- one\n  more\n- two|");
    expect(after("1. one|\n2. two", "<Shift-Enter>", "more", "<Enter>", "new")).toBe("1. one\n   more\n2. new|\n3. two");
  });
});

describe("Tab in a list", () => {
  test("a numbered item goes under the words above it and starts at 1", () => {
    expect(after("1. one\n2. |", "<Tab>", "in", "<Enter>", "in too", "<Enter>", "<Shift-Tab>", "two")).toBe(
      "1. one\n   1. in\n   2. in too\n2. two|",
    );
  });
  test("the items after it close up, and open again when it comes back", () => {
    expect(after("1. a\n2. b|\n3. c", "<Tab>")).toBe("1. a\n   1. b|\n2. c");
    expect(after("1. a\n   1. b|\n2. c", "<Shift-Tab>")).toBe("1. a\n2. b|\n3. c");
  });
  test("its own children come along", () => {
    expect(after("- a\n- b|\n  - c", "<Tab>")).toBe("- a\n  - b|\n    - c");
    expect(after("- a\n  - b|\n    - c", "<Shift-Tab>")).toBe("- a\n- b|\n  - c");
  });
  test("several selected items move together", () => {
    expect(after("- a\n- |b\n- c|", "<Tab>")).toBe("- a\n  - |b\n  - c|");
  });
  test("an item goes one level under the one above and no further", () => {
    expect(after("- a\n- b|", "<Tab>", "<Tab>", "<Tab>")).toBe("- a\n  - b|");
    expect(after("- a|", "<Tab>", "<Tab>", "<Tab>")).toBe("  - a|");
  });
  test("a list indented with tabs keeps its tabs", () => {
    expect(after("- a\n\t- b\n- c|", "<Tab>")).toBe("- a\n\t- b\n\t- c|");
  });
  test("a list in a quote stays in the quote", () => {
    expect(after("> - a\n> - b|", "<Tab>")).toBe("> - a\n>   - b|");
  });
  test("does nothing to a note that cannot be edited", () => {
    const view = mount("- a\n- b|", false);
    press(view, "Tab");
    press(view, "Enter");
    press(view, "Backspace");
    expect(view.state.doc.toString()).toBe("- a\n- b");
  });
});

describe("Backspace and Delete", () => {
  test("one Backspace takes the bullet off, words or none", () => {
    expect(after("- one\n- |", "<Backspace>")).toBe("- one\n|");
    expect(after("- one\n- |two", "<Backspace>")).toBe("- one\n|two");
    expect(after("- [ ] |two", "<Backspace>")).toBe("|two");
  });
  test("a nested item comes out a level first", () => {
    expect(after("- one\n  - |two", "<Backspace>")).toBe("- one\n- |two");
  });
  test("in a quote it takes the line out of the quote", () => {
    expect(after("> one\n> |", "<Backspace>", "x")).toBe("> one\n\nx|");
    expect(after("> one\n> |two", "<Backspace>")).toBe("> one\n\n|two");
  });
  test("Delete at the end of a line brings up the words below, not the marker", () => {
    expect(after("- one|\n- two", "<Delete>")).toBe("- one|two");
    expect(after("words|\n## Plan", "<Delete>")).toBe("words|Plan");
    expect(after("- [ ] one|\n- [ ] two", "<Delete>")).toBe("- [ ] one|two");
  });
  test("and the arrows work in a note with a code block inside a quote", () => {
    // Two marks hidden at one place threw inside CodeMirror, and the key did nothing.
    expect(after("> ```\n\nwords|", "<Backspace>")).toBe("> ```\n\nword|");
    const view = mount("> ```\n\nwords|");
    expect(() => view.moveByChar(view.state.selection.main, false)).not.toThrow();
  });
  test("a numbered list closes up when an item is deleted", () => {
    const view = mount("1. a\n2. b\n3. c\n4. d");
    view.dispatch({ changes: { from: 5, to: 10 }, userEvent: "delete.line" });
    expect(view.state.doc.toString()).toBe("1. a\n2. c\n3. d");
    view.dispatch({ changes: { from: 0, to: 5 }, userEvent: "delete.line" });
    expect(view.state.doc.toString()).toBe("1. c\n2. d");
  });
  test("but not one that somebody numbered their own way", () => {
    const view = mount("1. a\n5. b\n9. c");
    view.dispatch({ changes: { from: 5, to: 10 }, userEvent: "delete.line" });
    expect(view.state.doc.toString()).toBe("1. a\n9. c");
  });
});

describe("the caret", () => {
  const select = (view: EditorView, anchor: number, head = anchor) =>
    view.dispatch({ selection: { anchor, head }, userEvent: "select.pointer" });

  test("never stands behind a bullet, a number or a checkbox", () => {
    for (const [text, words] of [["- one", 2], ["12. one", 4], ["- [ ] one", 6]] as const) {
      const view = mount(`${text}|`);
      select(view, 0);
      expect(view.state.selection.main.head).toBe(words);
    }
  });
  test("a selection back over the words leaves the bullet out; one from another line takes it", () => {
    const view = mount("- one\n- two|");
    select(view, 11, 6);
    expect(shown(view)).toBe("- one\n- |two|");
    select(view, 11, 0);
    expect(shown(view)).toBe("|- one\n- two|");
  });
  test("Left from the start of the words goes to the line above", () => {
    expect(after("- one\n- |two", "<ArrowLeft>")).toBe("- one|\n- two");
  });
  test("a dash in a code block or the front matter is not a bullet", () => {
    for (const text of ["```\n- one\n```", "---\n- one\n---\nx"]) {
      const view = mount(`${text}|`);
      select(view, 4);
      expect(view.state.selection.main.head).toBe(4);
    }
  });
});

describe("bold and italic together", () => {
  test("both chords, words, both chords again: the words keep both", () => {
    expect(after("a |", "<Ctrl-b>", "<Ctrl-i>", "x", "<Ctrl-i>", "<Ctrl-b>", " z")).toBe("a ***x*** z|");
    expect(after("a |", "<Ctrl-i>", "<Ctrl-b>", "x", "<Ctrl-b>", "<Ctrl-i>", " z")).toBe("a ***x*** z|");
  });
  test("one can end before the other", () => {
    expect(after("|", "<Ctrl-b>", "<Ctrl-i>", "x", "<Ctrl-i>", "y")).toBe("***x*y|**");
    expect(after("|", "<Ctrl-b>", "<Ctrl-i>", "x", "<Ctrl-b>", "y")).toBe("***x**y|*");
  });
});

describe("the writing bar and the menu's line keys", () => {
  const key = (start: string, ...prefixes: string[]): string => {
    const view = mount(start);
    for (const prefix of prefixes) runCommand(view, { name: "toggleLinePrefix", prefix });
    return shown(view);
  };
  const [BULLET, NUMBER, TASK] = ["- ", "1. ", "- [ ] "];

  test("on an empty line leaves the caret after the marker", () => {
    expect(key("|", BULLET)).toBe("- |");
    expect(key("|", TASK)).toBe("- [ ] |");
    expect(key("|", "> ")).toBe("> |");
  });
  test("one kind of item turns into another", () => {
    expect(key("- milk|", TASK)).toBe("- [ ] milk|");
    expect(key("- [x] milk|", BULLET)).toBe("- milk|");
    expect(key("- [ ] milk|", NUMBER)).toBe("1. milk|");
    expect(key("3. milk|", BULLET)).toBe("- milk|");
    expect(key("- a\n  - milk|", TASK)).toBe("- a\n  - [ ] milk|");
  });
  test("and pressed again is ordinary words", () => {
    for (const prefix of [BULLET, NUMBER, TASK, "> ", "## "]) expect(key("milk|", prefix, prefix)).toBe("milk|");
    expect(key("- a\n2. milk|", NUMBER)).toBe("- a\nmilk|");
  });
  test("a selection becomes a list line by line, blank lines left out", () => {
    expect(key("|milk\n\neggs|", BULLET)).toBe("- |milk\n\n- eggs|");
    expect(key("|milk\neggs\ntea|", NUMBER)).toBe("1. |milk\n2. eggs\n3. tea|");
    expect(key("- |milk\neggs|", BULLET)).toBe("- |milk\n- eggs|");
  });
  test("a number goes on from the one above, and children stay under their words", () => {
    expect(key("1. a\nb|", NUMBER)).toBe("1. a\n2. b|");
    expect(key("- a|\n  - b", NUMBER)).toBe("1. a|\n   - b");
  });
  test("a heading replaces the one there was, or the bullet", () => {
    expect(key("## Plan|", "### ")).toBe("### Plan|");
    expect(key("- Plan|", "## ")).toBe("## Plan|");
    expect(key("## Plan|", BULLET)).toBe("- Plan|");
  });
});

describe("the list as lines", () => {
  test("`9.` to `10.` takes what is under it along", () => {
    expect(renumber(["9. a", "9. b", "   - c"], new Set([1]))).toEqual(["9. a", "10. b", "    - c"]);
  });
  test("a list numbered 1. 1. 1. stays that way", () => {
    expect(renumber(["1. a", "1. b", "1. c"])).toEqual(["1. a", "1. b", "1. c"]);
  });
  test("an item nested between others leaves blank lines alone", () => {
    expect(shiftItems(["- a", "", "- b"], 2, 2, true)).toEqual(["- a", "", "  - b"]);
  });
});

describe("code, metadata and hand-written numbers are not a list's to change", () => {
  test("Enter in code under an item, or after the list, is a new line there", () => {
    expect(after("- a\n  ```|", "<Enter>")).toBe("- a\n  ```\n  |");
    expect(after("- a\n  ```\n  foo(|x)\n  ```", "<Enter>")).toBe("- a\n  ```\n  foo(\n  |x)\n  ```");
    expect(after("- a\n```\nif x:\n  foo(|x)\n```", "<Enter>")).toBe("- a\n```\nif x:\n  foo(\n  |x)\n```");
    expect(after("1. Run:\n   ```sh|\n   ls\n   ```\n2. Next", "<Enter>")).toBe("1. Run:\n   ```sh\n   |\n   ls\n   ```\n2. Next");
    expect(after("- a\nplain\n  indented |words", "<Enter>")).toBe("- a\nplain\n  indented \n  |words");
  });
  test("Tab in it moves the code, not the item", () => {
    expect(after("- a\n  ```\n  x|\n  ```", "<Tab>")).toBe("- a\n  ```\n    x|\n  ```");
  });
  test("a blank line of quoted code stays in the quote", () => {
    expect(after("> ```\n> a\n> |\n> b\n> ```", "<Enter>")).toBe("> ```\n> a\n> \n> |\n> b\n> ```");
    expect(after("> ```\n> a\n> |b\n> ```", "<Backspace>")).toContain("> a|b");
  });
  test("years and repeated numbers stay as written", () => {
    expect(after("2019. a\n2021. b\n2024. c\n- |d", "<Tab>")).toMatch(/^2019\. a\n2021\. b\n2024\. c\n +- \|d$/);
    expect(after("2019. a\n2021. |b\n2024. c", "<Enter>")).toBe("2019. a\n2021. \n2022. |b\n2024. c");
    expect(after("1. a\n1. |b\n1. c", "<Enter>")).toBe("1. a\n1. \n1. |b\n1. c");
    expect(after("1. a\n   more|\n1. b\n1. c", "<Enter>")).toBe("1. a\n   more\n1. |\n1. b\n1. c");
    const view = mount("2019. a\n2021. b\n2024. c\nd|");
    runCommand(view, { name: "toggleLinePrefix", prefix: "1. " });
    expect(view.state.doc.toString()).toBe("2019. a\n2021. b\n2024. c\n2025. d");
  });
  test("nor are numbers in code or front matter", () => {
    const cut = (text: string, line: string): string => {
      const view = mount(text);
      const from = text.indexOf(line);
      view.dispatch({ changes: { from, to: from + line.length }, userEvent: "delete.line" });
      return view.state.doc.toString();
    };
    expect(cut("```\n1. a\n2. b\n3. c\n```", "2. b\n")).toBe("```\n1. a\n3. c\n```");
    expect(cut("---\nsteps:\n  1. a\n  2. b\n  3. c\n---\n\nx", "  2. b\n")).toContain("1. a\n  3. c");
    expect(cut("1. a\n2. b\n3. c", "2. b\n")).toBe("1. a\n2. c");
    expect(after("1. a\n   ```\n   1. x\n   5. y\n   ```\n2. b\n3. |c", "<Tab>")).toBe("1. a\n   ```\n   1. x\n   5. y\n   ```\n2. b\n   1. |c");
    expect(after("1. a|\n2. b\n3. c", "<Delete>")).toBe("1. a|b\n2. c");
  });
});

describe("with Show Markdown on, the characters are there to be edited", () => {
  test("the caret goes where it is put, and Backspace takes one", () => {
    const view = mount("- [ ] one|", true, true);
    view.dispatch({ selection: { anchor: 3 }, userEvent: "select.pointer" });
    expect(view.state.selection.main.head).toBe(3);
    const number = mount("12|. one", true, true);
    expect(press(number, "Backspace") && number.state.doc.toString() === "one").toBe(false);
  });
});

test("Quote keeps the two spaces that break a line", () => {
  const view = mount("|one  \ntwo  \nthree|");
  runCommand(view, { name: "toggleLinePrefix", prefix: "> " });
  expect(view.state.doc.toString()).toBe("> one  \n> two  \n> three");
});

test("a list pasted into an empty item goes on from it, and one dropped elsewhere is whole", () => {
  const put = (userEvent: string, at: number): string => {
    const view = mount("- |\n\nend");
    view.dispatch({ changes: { from: at, insert: "- x\n- y" }, selection: { anchor: at + 7 }, userEvent });
    return shown(view);
  };
  expect(put("input.paste", 2)).toBe("- x\n- y|\n\nend");
  expect(put("input.drop", 4)).toBe("- \n\n- x\n- y|end");
});

test("Tab in a note that is only being read is not taken, so it moves on", () => {
  expect(press(mount("- a\n- b|", false), "Tab")).toBe(false);
});

test("Heading keeps the quote it is in, and Body takes only the heading off", () => {
  const view = mount("> a|");
  runCommand(view, { name: "lineStyle", prefix: "# " });
  expect(shown(view)).toBe("> # a|");
  runCommand(view, { name: "lineStyle", prefix: "" });
  expect(shown(view)).toBe("> a|");
});
