/**
 * @jest-environment jsdom
 *
 * Writing links and formatting by hand, on a mounted editor: what is typed
 * beside a link, `[[` closing itself, `**` and `==` round any selection, and
 * the `/` menu. Dev2, 2026-12-30: "everything i type after it becomes a part
 * of the linked text", "i encapsulate a group of text with == or ** and it
 * just doesn't work", "it absolutely just does nothing". `|` is the caret.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { acceptCompletion, currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { undo } from "@codemirror/commands";
import { ChangeSet, Compartment, EditorSelection, EditorState, Text } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { editorExtensions } from "../features/console/files/editorSetup";
import { planToggle } from "../features/console/files/markerToggle";
import type { NoteLinkContext } from "../features/console/files/noteLinks";
import { openSlash, slashChoices } from "../features/console/files/writing/slashMenu";

// jsdom has no layout; the list of choices asks for some.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

const views: EditorView[] = [];
afterEach(() => {
  while (views.length > 0) views.pop()!.destroy();
});

const links = { current: { path: "a.md", paths: ["plans/Plan.md"], open: () => {} } as unknown as NoteLinkContext };

function mount(text: string, withLinks = false): EditorView {
  const parts = text.split("|");
  const anchor = parts[0]!.length;
  const view = new EditorView({
    state: EditorState.create({
      doc: parts.join(""),
      selection: EditorSelection.range(anchor, parts.length > 2 ? anchor + parts[1]!.length : anchor),
      extensions: editorExtensions({
        editable: true,
        editableCompartment: new Compartment(),
        handlers: { current: { onChange: () => {}, onSave: () => {} } },
        ...(withLinks ? { links } : {}),
      }),
    }),
    parent: document.body.appendChild(document.createElement("div")),
  });
  views.push(view);
  return view;
}

/** As the browser types: one letter at a time, through the input handlers. */
function type(view: EditorView, text: string): void {
  for (const char of text) {
    const { from, to } = view.state.selection.main;
    const insert = () => view.state.update({ changes: { from, to, insert: char }, selection: { anchor: from + 1 }, userEvent: "input.type" });
    if (!view.state.facet(EditorView.inputHandler).some((handler) => handler(view, from, to, char, insert))) view.dispatch(insert());
  }
}

const CODES: Record<string, number> = { Enter: 13, Backspace: 8, Tab: 9, Delete: 46, ArrowLeft: 37, ArrowRight: 39, End: 35, Home: 36 };
const press = (view: EditorView, key: string): boolean =>
  runScopeHandlers(view, new KeyboardEvent("keydown", { key, keyCode: CODES[key] } as KeyboardEventInit), "editor");

/** The list, once it is open and past the moment CodeMirror ignores an answer in. */
async function listOpen(view: EditorView): Promise<void> {
  startCompletion(view);
  for (let tries = 0; tries < 50 && currentCompletions(view.state).length === 0; tries += 1) await new Promise((done) => setTimeout(done, 50));
  await new Promise((done) => setTimeout(done, 100));
}

const select = (view: EditorView, anchor: number, head = anchor, by = "select"): void =>
  view.dispatch({ selection: { anchor, head }, userEvent: by });

function shown(view: EditorView): string {
  const { head } = view.state.selection.main;
  const text = view.state.doc.toString();
  return `${text.slice(0, head)}|${text.slice(head)}`;
}

function typed(start: string, text: string): string {
  const view = mount(start);
  type(view, text);
  return shown(view);
}

describe("typing beside a link", () => {
  test.each([
    ["see [[Plan]]", 10],
    ["see [[a/b/Plan.md]]", 14],
    ["see [[Plan|the plan]]", 19],
    ["see [the plan](https://a.b)", 13],
  ])("the end of %s is after it, however the caret gets there", (doc, inside) => {
    for (const by of ["select", "select.pointer"]) {
      const view = mount("");
      view.dispatch({ changes: { from: 0, insert: doc } });
      select(view, inside, inside, by);
      type(view, " more");
      expect(view.state.doc.toString()).toBe(`${doc} more`);
    }
  });
  test("and the start of one is before it", () => {
    const view = mount("[[Plan]] x|");
    select(view, 2);
    type(view, "a ");
    expect(view.state.doc.toString()).toBe("a [[Plan]] x");
  });
  test("an arrow never stops at a mark that is not on screen", () => {
    const view = mount("|a [[Plan]] **b** c");
    const stops = [0];
    // What CodeMirror's own arrow does: a letter, then past a hidden mark.
    for (let at = 0; at < 9; at += 1) {
      const next = view.moveByChar(view.state.selection.main, true);
      view.dispatch({ selection: next, userEvent: "select" });
      stops.push(view.state.selection.main.head);
    }
    // a, space (before the link), P, l, a, n (after it), space, b (still in the bold), space
    expect(stops).toEqual([0, 1, 2, 5, 6, 7, 10, 11, 14, 17]);
  });
  test("a bold word still goes on at its end", () => {
    const view = mount("|a **b**");
    select(view, 7);
    type(view, "c");
    expect(view.state.doc.toString()).toBe("a **bc**");
  });
});

describe("[[ by hand", () => {
  test("closes itself, and typing the closing pair goes over it", () => {
    expect(typed("see |", "[[")).toBe("see [[|]]");
    expect(typed("see |", "[[New idea]] ok")).toBe("see [[New idea]] ok|");
    expect(typed("a|word", "[[")).toBe("a[[|word");
    expect(typed("```\n|\n```", "[[")).toBe("```\n[[|\n```");
  });
  test("Enter goes past the end, and Backspace takes an empty pair", () => {
    const view = mount("|");
    type(view, "[[New idea");
    press(view, "Enter");
    type(view, " ok");
    expect(shown(view)).toBe("[[New idea]] ok|");
    const empty = mount("a |");
    type(empty, "[[");
    press(empty, "Backspace");
    expect(shown(empty)).toBe("a |");
  });
  test("picking a note leaves one link and the caret after it", async () => {
    const view = mount("# T\n\n|", true);
    type(view, "[[Pl");
    await listOpen(view);
    expect(currentCompletions(view.state).map((each) => each.label)).toEqual(["Plan"]);
    acceptCompletion(view);
    type(view, " more");
    expect(shown(view)).toBe("# T\n\n[[plans/Plan]] more|");
  });
});

describe("a mark typed over a selection", () => {
  test.each([
    ["each line of a block", "|- one\n- two\n\npara|", "==", "- ==one==\n- ==two==\n\n==para=="],
    ["the space a double-click takes", "a |word |here", "**", "a **word** here"],
    ["half of something bold", "**bo|ld** more|", "==", "**bo**==**ld** more=="],
    ["a link, whole", "a |[[Plan]] b|", "**", "a **[[Plan]] b**"],
    ["words round code", "|run `x` now|", "~~", "~~run `x` now~~"],
    ["a table, cell by cell", "|| a | b |\n| - | - |\n| c | d ||".replace("|| a", "¦| a").replace("d ||", "d |¦"), "**", "| **a** | **b** |\n| - | - |\n| **c** | **d** |"],
    ["three presses, both", "a |b| c", "***", "a ***b*** c"],
  ])("%s", (_name, start, marks, after) => {
    const view = mount(start.includes("¦") ? start.replace(/[|¦]/g, (mark) => (mark === "¦" ? "|" : "\u0001")) : start);
    if (start.includes("¦")) {
      const doc = start.replace(/¦/g, "");
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc }, selection: { anchor: 0, head: doc.length } });
    }
    type(view, marks);
    expect(view.state.doc.toString()).toBe(after);
  });
  test("code, metadata and rules inside the selection are left alone", () => {
    const doc = "---\na: b\n---\n\none\n\n```\nx\n```\n\n---\n\ntwo";
    const view = mount(doc);
    select(view, 0, doc.length);
    type(view, "**");
    expect(view.state.doc.toString()).toBe("---\na: b\n---\n\n**one**\n\n```\nx\n```\n\n---\n\n**two**");
  });
});

describe("closing a mark by hand", () => {
  test.each([
    ["|", "==some words ==", "==some words== |"],
    ["|", "a **b **", "a **b** |"],
    ["==one\n\n- two\n- three|", "==", "==one==\n\n- ==two==\n- ==three==|"],
    ["|", "==hi== and", "==hi== and|"],
    ["|", "2 ** 3 ** 4", "2 ** 3 ** 4|"],
    ["|", "if a == b == c", "if a == b == c|"],
    ["|", "`a ==b ==`", "`a ==b ==`|"],
  ])("%s then %s", (start, text, after) => {
    expect(typed(start, text)).toBe(after);
  });
  test("undo gives back what was typed", () => {
    const view = mount("|");
    type(view, "==a b ==");
    undo(view);
    expect(view.state.doc.toString()).toBe("==a b ==");
  });
});

describe("deleting and replacing across formatting", () => {
  test.each([
    ["a **bo|ld** and [[Pl|an]] b", "<Backspace>", "a **bo**[[Plan|an]] b"],
    ["one ~~n|o~~ ==hi== ***bo|th*** x", "<Backspace>", "one ~~n~~***th*** x"],
    ["**one t|wo**\n\nthree| x", "<Backspace>", "**one t** x"],
    ["a |**bold**| b", "<Backspace>", "a  b"],
    ["[the |plan](https://a.b) for| you", "x", "[the x](https://a.b) you"],
    ["**a *b* c|**", "<Backspace>", "**a *b*** "],
    ["`one|` `two`", "<Delete>", "`onetwo`"],
  ])("%s, %s", (start, step, after) => {
    const view = mount(start);
    if (step === "<Backspace>") press(view, "Backspace");
    else if (step === "<Delete>") press(view, "Delete");
    else type(view, step);
    expect(view.state.doc.toString()).toBe(after);
  });
  test("a word deleted from the end of a bold phrase is typed again in bold", () => {
    const view = mount("**one two|**");
    for (let index = 0; index < 3; index += 1) press(view, "Backspace");
    expect(shown(view)).toBe("**one** |");
    type(view, "three four");
    expect(shown(view)).toBe("**one three four|**");
  });
  test("a space after coming back to a bold word is not bold, and a letter is", () => {
    const view = mount("a **bold** b|");
    select(view, 8, 8, "select.pointer");
    type(view, "er");
    expect(view.state.doc.toString()).toBe("a **bolder** b");
    select(view, 10, 10, "select.pointer");
    type(view, ", so");
    expect(view.state.doc.toString()).toBe("a **bolder**, so b");
  });
  test("Enter inside bold words leaves both lines bold", () => {
    const view = mount("**one |two**");
    press(view, "Enter");
    expect(shown(view)).toBe("**one**\n|**two**");
    const end = mount("**one|**");
    press(end, "Enter");
    expect(shown(end)).toBe("**one**\n|");
  });
});

describe("where lines meet", () => {
  test("Delete after a bold word at the end of an item brings up the next one's words", () => {
    const view = mount("- **one|**\n- two");
    press(view, "Delete");
    expect(view.state.doc.toString()).toBe("- **one**two");
  });
  test("two italic words brought together are one", () => {
    const view = mount("1. *one|*\n2. *two*\n3. x");
    press(view, "Delete");
    expect(view.state.doc.toString()).toBe("1. *onetwo*\n2. x");
  });
  test.each([
    ["- [the |plan](https://a.b)", "- [the](https://a.b)\n- [plan](https://a.b)"],
    ["- **a *b|* c**", "- **a *b***\n- **c**"],
  ])("Enter in %s leaves both halves what they were", (start, after) => {
    const view = mount(start);
    press(view, "Enter");
    expect(view.state.doc.toString()).toBe(after);
  });
  test("Enter in a link to a note goes past it, in a list too", () => {
    const view = mount("- see [[Pl|an]]");
    press(view, "Enter");
    expect(shown(view)).toBe("- see [[Plan]]|");
  });
  test("deleting across two numbered items keeps their marks whole", () => {
    const view = mount("1. two th|ree\n2. x <u>un| der</u>\n3. one");
    press(view, "Backspace");
    expect(view.state.doc.toString()).toBe("1. two th<u> der</u>\n2. one");
  });
  test("Enter inside bold words is one step to undo", () => {
    const view = mount("- a **one |two**");
    press(view, "Enter");
    expect(view.state.doc.toString()).toBe("- a **one**\n- **two**");
    undo(view);
    expect(view.state.doc.toString()).toBe("- a **one two**");
  });
  test.each([
    // A triple click takes the line and its break.
    ["|- one\n|- two", "- X\n- two"],
    ["# T\n\n|## one\n|\ntwo", "# T\n\n## X\n\ntwo"],
    ["|one\n|two", "X\ntwo"],
    ["one|\n|- [ ] two", "oneXtwo"],
    ["```\n|one\n|two\n```", "```\nXtwo\n```"],
  ])("%j typed over", (start, after) => {
    const view = mount(start);
    type(view, "X");
    expect(view.state.doc.toString()).toBe(after);
  });
});

describe("a selection that crosses formatting, typed over", () => {
  test.each([
    ["a |b **c|d** e", "xyz", "a xyz|**d** e"],
    ["see |x [[Pl|an]] e", "xyz", "see xyz|[[Plan|an]] e"],
    ["|- one **a|b** c", "xyz", "- xyz|**b** c"],
    ["a **|bold| two** b", "new", "a **new| two** b"],
    ["a |**bold**| b", "new", "a **new|** b"],
  ])("%s, %s", (start, text, after) => {
    const view = mount(start);
    type(view, text);
    expect(shown(view)).toBe(after);
  });
  test.each([
    ["see |x **b|c** e", "new words", "see new words|**c** e"],
    ["**one |two|** x", "😀 ", "**one 😀** | x"],
  ])("%s, pasted", (start, text, after) => {
    const view = mount(start);
    view.dispatch(view.state.replaceSelection(text), { userEvent: "input.paste" });
    expect(shown(view)).toBe(after);
  });
  test.each([
    ["**one |two|** x", "**one** \n|x"],
    ["a |b **c|d** e", "a \n|**d** e"],
    ["- **one |two** [[Pl|an]] x", "- **one**\n- |[[Plan|an]] x"],
  ])("Enter over %s", (start, after) => {
    const view = mount(start);
    const was = view.state.doc.toString();
    press(view, "Enter");
    expect(shown(view)).toBe(after);
    undo(view);
    expect(view.state.doc.toString()).toBe(was);
  });
  test("the rest of the paragraph keeps the marks it was written with", () => {
    const view = mount("a __b__ and *c* x **one two|**");
    for (let index = 0; index < 3; index += 1) press(view, "Backspace");
    expect(shown(view)).toBe("a __b__ and *c* x **one** |");
  });
  test("bold over two lines of a quote stays inside its marker", () => {
    const view = mount("> **one\n> two x|**");
    press(view, "Backspace");
    expect(shown(view)).toBe("> **one**\n> **two** |");
  });
  test("Enter at the first letter of a line bold ran on to", () => {
    const view = mount("**one\n|two**");
    press(view, "Enter");
    expect(shown(view)).toBe("**one**\n\n|**two**");
  });
});

describe("code is typed as code", () => {
  test.each([
    ["```\nif [[ -f| x ]]; then\n```", "Enter", "```\nif [[ -f\n|x ]]; then\n```"],
    ["```\na[[|]]\n```", "Backspace", "```\na[|]]\n```"],
  ])("%j, %s", (start, key, after) => {
    const view = mount(start);
    if (!press(view, key)) throw new Error("not handled");
    expect(shown(view)).toBe(after);
  });
  test("] is only ] there", () => expect(typed("```\na[[1|]]\n```", "]")).toBe("```\na[[1]|]]\n```"));
});

test.each([
  ["**Note\n\nmiddle\n\n|", "**bold**", "**Note\n\nmiddle\n\n**bold**|"],
  ["==a\n\nplain\n\n- |", "==hi==", "==a\n\nplain\n\n- ==hi==|"],
  ["**Note\n\nmiddle\n\nsee |", "**bold**", "**Note\n\nmiddle\n\nsee **bold**|"],
])("a new pair under an old unfinished one is only new: %j", (start, text, after) => expect(typed(start, text)).toBe(after));

test("Bold over words with a rule right under them leaves the rule", () => {
  const doc = "one\n---\ntwo";
  const plan = planToggle(doc, EditorSelection.range(0, doc.length), "**", "**");
  expect(ChangeSet.of(plan.changes, doc.length).apply(Text.of(doc.split("\n"))).toString()).toBe("**one**\n---\n**two**");
});

describe("Tab takes the lit row of the open list", () => {
  test.each([
    ["see |", "[[Pl", "see [[plans/Plan]]|"],
    ["- |", "/num", "1. |"],
    ["|", "/h2", "## |"],
  ])("%j, %s", async (start, text, after) => {
    const view = mount(`# T\n\n${start}`, true);
    type(view, text);
    await listOpen(view);
    expect(press(view, "Tab")).toBe(true);
    expect(shown(view)).toBe(`# T\n\n${after}`);
  });
});

describe("the / menu", () => {
  test("opens at the start of a line's words only", () => {
    expect(openSlash("/")).toEqual({ from: 0, query: "", line: { typed: "", on: "" } });
    expect(openSlash("- /head")).toEqual({ from: 2, query: "head", line: { typed: "-", on: "item" } });
    for (const text of ["and/or", "a /", "//", "/usr/bin", "http:/"]) expect(openSlash(text)).toBeNull();
  });
  test("finds a choice by its name or another word for it", () => {
    const names = (query: string, before = "") => slashChoices(query, openSlash(`${before}/`)!.line, true).map((choice) => choice.label);
    expect(names("")).toHaveLength(11);
    expect(names("todo")).toEqual(["Checklist"]);
    expect(names("list")).toEqual(["Bulleted list", "Numbered list"]);
    // A name comes before another word for something else: "ta" is a table before it is a task.
    expect(names("ta")).toEqual(["Table", "Checklist"]);
    // What the line already is would only be taken off again.
    expect(names("", "- ")).toEqual(["Checklist", "Numbered list", "Link to a note"]);
    expect(names("", "2. ")).toEqual(["Checklist", "Bulleted list", "Link to a note"]);
    expect(names("", "> - [ ] ")).toEqual(["Bulleted list", "Numbered list", "Link to a note"]);
    expect(names("", "> ")).toEqual(["Checklist", "Bulleted list", "Numbered list", "Link to a note"]);
    expect(names("", "## ")).toEqual(["Heading 1", "Heading 3", "Checklist", "Bulleted list", "Numbered list", "Quote"]);
    expect(names("zzz")).toEqual([]);
  });
  test.each([
    ["/h2", "## |"],
    ["/todo", "- [ ] |"],
    ["/num", "1. |"],
    ["/quote", "> |"],
    ["/code", "```\n|\n```"],
    ["/div", "---\n|"],
    ["/link", "[[|]]"],
  ])("%s then Enter", async (text, after) => {
    const view = mount("# T\n\n|", true);
    type(view, text);
    await listOpen(view);
    expect(acceptCompletion(view)).toBe(true);
    expect(shown(view)).toBe(`# T\n\n${after}`);
  });
});

test("Bold is pressed twice over anything and the note is as it was", () => {
  const doc = "one **two *three*** ==four== [[Five]]";
  const plan = planToggle(doc, EditorSelection.range(4, doc.length), "~~", "~~");
  const once = ChangeSet.of(plan.changes, doc.length).apply(Text.of([doc]));
  expect(once.toString()).toBe("one ~~**two *three*** ==four== [[Five]]~~");
  const back = planToggle(once.toString(), plan.range, "~~", "~~");
  expect(ChangeSet.of(back.changes, once.length).apply(once).toString()).toBe(doc);
});

describe("escaped marks, pasted lines and selections into code", () => {
  const paste = (view: EditorView, text: string) => {
    const { from, to } = view.state.selection.main;
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.paste" });
  };
  const cut = (view: EditorView) => {
    const { from, to } = view.state.selection.main;
    view.dispatch({ changes: { from, to }, userEvent: "delete.cut" });
  };

  test("an escaped star goes with its backslash", () => {
    let view = mount("**a |b\\*| c**");
    cut(view);
    expect(view.state.doc.toString()).toBe("**a  c**");
    view = mount("**a |\\*b| c**");
    type(view, "x");
    expect(shown(view)).toBe("**a x| c**");
    view = mount("**a |\\*b| c**");
    press(view, "Enter");
    expect(shown(view)).toBe("**a**\n|**c**");
    view = mount("a \\*| c");
    press(view, "Backspace");
    expect(shown(view)).toBe("a | c");
    view = mount("a |\\_\\_init");
    press(view, "Delete");
    expect(shown(view)).toBe("a |\\_init");
  });

  test.each([
    ["**a|b** c", "X\n\nY", "**a**X\n\nY|**b** c"],
    ["**a |b** c", "X\nY", "**a** X\nY|**b** c"],
    ["**ab|** c", "X\n\nY", "**ab**X\n\nY| c"],
    ["a **b|c** d| e", "X\n\nY", "a **b**X\n\nY| e"],
    ["a **b|c** d| e", "**X** y", "a **bX y|** e"],
    ["[[a|b]] c", "X\nY", "[[ab]]X\nY| c"],
    ["**a|b** c", "X", "**aX|b** c"],
    ["**a|b** c", "x ==y==", "**ax ==y==|b** c"],
    ["x |one| y", "5 * 6 and **b**", "x 5 * 6 and **b**| y"],
    ["a| c", "**X**\nY", "a**X**\nY| c"],
    ["**Done.|** c", "X\n\nY", "**Done**.X\n\nY| c"],
    ["**a|(b)** c", "X\nY", "**a**X\nY|(**b)** c"],
    ["**a|b** c", "X\n**Y**", "**a**X\n**Y|b** c"],
    ["**a|b** c", "**X**\nY", "**aX**\nY|**b** c"],
    ["**Do|ne.** |c", "[l](https://q.r)", "**Do**[l](https://q.r)|c"],
    ["[|a|](https://x.y) b", "[l](https://q.r)", "[l](https://q.r)| b"],
    ["[|a|](https://x.y) b", "z", "[z|](https://x.y) b"],
    ["see [[|n|]] c", "[[m]]", "see [[m]]| c"],
    ["see [the |plan](https://x.y) now", "2 * 3", "see [the 2 * 3|plan](https://x.y) now"],
    ["*see |now*", "2*3*4", "*see 2*3*4|now*"],
    ["**a|b** c", "__init__", "**a__init__|b** c"],
    ["**see |now**", "https://a.b/c_d=e", "**see https://a.b/c_d=e|now**"],
    ["a |*b*", "*i*", "a *i|b*"],
    ["a **b|c** d", "snake_case 5*6", "a **bsnake_case 5*6|c** d"],
    ["**ab**| c", "**X**", "**abX**| c"],
    ["**ab**| c", "x ==y==", "**ab**x ==y==| c"],
  ])("%s with %j pasted", (before, text, after) => {
    const view = mount(before);
    paste(view, text);
    expect(shown(view)).toBe(after);
    undo(view);
    expect(view.state.doc.toString()).toBe(before.replace(/\|/g, ""));
  });

  test("bold words selected on into code are still bold", () => {
    const doc = "**a|b** x\n\n```\nc|d\n```";
    let view = mount(doc);
    cut(view);
    expect(shown(view)).toBe("**a|**d\n```");
    view = mount(doc);
    type(view, "x");
    expect(shown(view)).toBe("**ax|**d\n```");
    view = mount(doc);
    paste(view, "**X**");
    expect(shown(view)).toBe("**aX**|d\n```");
    view = mount(doc);
    press(view, "Enter");
    expect(shown(view)).toBe("**a**\n|d\n```");
    view = mount("```\nc|d\n```\n\nx **a|b** y");
    cut(view);
    expect(shown(view)).toBe("```\nc|**b** y");
  });

  test("Enter over all of an item's words is the next item, not the end of the list", () => {
    const view = mount("1. a\n2. |one|\n3. b");
    press(view, "Enter");
    expect(shown(view)).toBe("1. a\n2. \n3. |\n4. b");
    const last = mount("- |one|");
    press(last, "Enter");
    expect(shown(last)).toBe("- \n- |");
    press(last, "Enter");
    expect(shown(last)).not.toContain("- |");
    const done = mount("- [x] |done|");
    press(done, "Enter");
    expect(shown(done)).toBe("- [x] \n- [ ] |");
    const quoted = mount("> |a|");
    press(quoted, "Enter");
    expect(shown(quoted)).toBe("> \n> |");
  });
});
