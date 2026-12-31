/**
 * @jest-environment jsdom
 *
 * COMMENTS IN A TABLE'S CELL.
 *
 * Dev2, 2026-12-30: "i cant comment in a table? whats happenin". Each cell of a drawn table is a text box of its own,
 * so the words selected in one were never the editor's selection and nothing offered to comment on them. Pinned here,
 * in a mounted note: the selected words get a thread, the markers never show in the cell, typing keeps them, and the
 * table stays a table throughout.
 *
 * Sabotage record (applied, run, observed failing, reverted, 2026-12-30): `cellRange` left out of
 * `commentableSelection` fails the first test; `planCommentedCellEdit` replaced by `planCellEdit` fails "typing";
 * the `commentsChanged` line taken out of `livePreview/extension.ts` fails "the open thread's words".
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { editorExtensions } from "../features/console/files/editorSetup";
import { addToThread, commentUi, commentableSelection, comments, commentsParsed, removeFromThread, sendComment, startComment } from "../features/console/files/comments/extension";
import { texEditFor } from "../features/console/files/comments/tex/edit";
import { cellRangeOf, planCommentedCellEdit, textForCell } from "../features/console/files/livePreview/cellComments";
import { setDraft, setMenuRange } from "../features/console/files/comments/state";
import { runEditorMenuAction } from "../features/console/files/liveEditorWeb/contextMenu";
import { cellSelection, selectInCell } from "../features/console/files/livePreview/gridDom";

const DOC = "# Script\n\n| Time | Voice |\n| --- | --- |\n| 0:08 | One's in a chat with **Claude**. |\n| 0:15 | a \\| b |\n\nafter\n";

function mount(doc = DOC, editable = true): EditorView {
  const parent = document.createElement("div");
  document.body.append(parent);
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        editorExtensions({ editable, editableCompartment: new Compartment(), handlers: { current: { onChange: () => {}, onSave: () => {} } } }),
        EditorState.readOnly.of(!editable),
        comments({ author: () => "@dev" }),
      ],
    }),
  });
}

function cellOf(view: EditorView, row: number, column: number): HTMLElement {
  return view.dom.querySelector<HTMLElement>(`[data-lp-row="${row}"][data-lp-column="${column}"]`)!;
}

/** Select words in a cell as a person does: into the cell, then across them. */
function select(cell: HTMLElement, words: string): void {
  cell.focus();
  const at = cell.textContent!.indexOf(words);
  selectInCell(cell, at, at + words.length);
  document.dispatchEvent(new window.Event("selectionchange"));
}

function type(cell: HTMLElement, text: string): void {
  cell.textContent = text;
  cell.dispatchEvent(new window.Event("input", { bubbles: true }));
}

/** The note's text without its comments block. */
const body = (view: EditorView) => view.state.doc.toString().split("\n```comments")[0]!;
const line = (view: EditorView, start: string) => body(view).split("\n").find((one) => one.startsWith(start));

function commented(words = "One's"): { view: EditorView; id: string } {
  const view = mount();
  select(cellOf(view, 0, 1), words);
  expect(startComment(view)).toBe(true);
  expect(sendComment(view, null, "Tighter?")).toBeNull();
  return { view, id: view.state.field(commentsParsed).threads[0]!.id };
}

afterEach(() => {
  document.body.replaceChildren();
  window.getSelection()?.removeAllRanges();
});

describe("a comment on words in a table's cell", () => {
  test("the selected words are what there is to comment on, and nothing is after the cell is left", async () => {
    const view = mount();
    const cell = cellOf(view, 0, 1);
    select(cell, "One's");
    const range = commentableSelection(view.state)!;
    expect(view.state.sliceDoc(range.from, range.to)).toBe("One's");
    cell.blur();
    window.getSelection()?.removeAllRanges();
    await Promise.resolve();
    expect(commentableSelection(view.state)).toBeNull();
  });

  test("⌘M in the cell starts it, sending writes it around those words, and the table stays drawn", () => {
    const view = mount();
    const cell = cellOf(view, 0, 1);
    select(cell, "One's");
    cell.dispatchEvent(new window.KeyboardEvent("keydown", { key: "m", ctrlKey: true, bubbles: true }));
    expect(view.state.field(commentUi).draft).toMatchObject({ cell: true });
    // The words are marked while the comment on them is written.
    expect(cellOf(view, 0, 1).querySelector(".cm-cmt-hl-active")?.textContent).toBe("One's");
    expect(sendComment(view, null, "Tighter?")).toBeNull();
    const thread = view.state.field(commentsParsed).threads[0]!;
    expect(thread).toMatchObject({ quote: "One's", anchored: true });
    expect(line(view, "| 0:08")).toBe(`| 0:08 | <!--c:${thread.id}-->One's<!--/c:${thread.id}--> in a chat with **Claude**. |`);
    expect(view.dom.querySelectorAll("table.cm-lp-grid-table")).toHaveLength(1);
  });

  test("the markers never show, in the cell drawn or typed in, and the words are highlighted in both", () => {
    const { view, id } = commented();
    const cell = cellOf(view, 0, 1);
    expect(cell.textContent).toBe("One's in a chat with Claude.");
    expect(cell.querySelector(`[data-comment="${id}"]`)?.textContent).toBe("One's");
    cell.focus();
    expect(cell.textContent).toBe("One's in a chat with **Claude**.");
    expect(cell.querySelector(`[data-comment="${id}"]`)?.textContent).toBe("One's");
  });

  test("the open thread's words are marked as open, and a press opens and closes it", async () => {
    const { view, id } = commented();
    await Promise.resolve();
    const words = () => cellOf(view, 0, 1).querySelector(`[data-comment="${id}"]`)!;
    expect(words().classList.contains("cm-cmt-hl-active")).toBe(true);
    cellOf(view, 0, 0).dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    expect(view.state.field(commentUi).active).toBeNull();
    expect(words().classList.contains("cm-cmt-hl-active")).toBe(false);
    words().dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    expect(view.state.field(commentUi).active).toBe(id);
  });

  test("a thread resolved while its cell is typed in takes the highlight off those words", () => {
    const { view, id } = commented();
    const cell = cellOf(view, 0, 1);
    cell.focus();
    expect(addToThread(view, id, "resolved")).toBeNull();
    expect(cell.querySelector(".cm-cmt-hl")).toBeNull();
    expect(cell.textContent).toBe("One's in a chat with **Claude**.");
  });

  test("typing in the cell keeps the comment on its words, and the caret's cell keeps its element", () => {
    const { view, id } = commented();
    const cell = cellOf(view, 0, 1);
    cell.focus();
    type(cell, "One's in a long chat with **Claude**.");
    expect(line(view, "| 0:08")).toBe(`| 0:08 | <!--c:${id}-->One's<!--/c:${id}--> in a long chat with **Claude**. |`);
    type(cell, "One is in a long chat with **Claude**.");
    type(cell, "So One is in a long chat with **Claude**.");
    expect(line(view, "| 0:08")).toBe(`| 0:08 | So <!--c:${id}-->One is<!--/c:${id}--> in a long chat with **Claude**. |`);
    expect(cellOf(view, 0, 1)).toBe(cell);
  });

  test("words deleted whole take the markers, and the thread stays without them", () => {
    const { view } = commented();
    const cell = cellOf(view, 0, 1);
    cell.focus();
    type(cell, "in a chat with **Claude**.");
    expect(line(view, "| 0:08")).toBe("| 0:08 | in a chat with **Claude**. |");
    expect(view.state.field(commentsParsed).threads[0]).toMatchObject({ anchored: false });
    type(cell, "");
    expect(line(view, "| 0:08")).toBe("| 0:08 |  |");
  });

  test("a deleted comment leaves the row as it was, with the note's caret at the table's end", () => {
    const view = mount();
    select(cellOf(view, 0, 1), "chat");
    startComment(view);
    sendComment(view, null, "Which?");
    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf("a \\| b |") + 8 } });
    const thread = view.state.field(commentsParsed).threads[0]!;
    expect(removeFromThread(view, thread.id, 0, thread.events[0]!)).toBeNull();
    expect(body(view).trimEnd()).toBe(DOC.trimEnd());
    expect(view.dom.querySelectorAll("table.cm-lp-grid-table")).toHaveLength(1);
  });

  test("an edit above the table does not move the next comment", () => {
    const view = mount();
    view.dispatch({ changes: { from: 0, insert: "A line above.\n\n" } });
    select(cellOf(view, 0, 1), "chat");
    const range = commentableSelection(view.state)!;
    expect(view.state.sliceDoc(range.from, range.to)).toBe("chat");
    // The same lost offsets lost what was typed: the cell went back to its old words when it was left.
    type(cellOf(view, 0, 0), "0:09");
    expect(body(view)).toContain("| 0:09 | One's in a chat");
  });

  test("somebody who can only read sees the words marked and opens the thread", () => {
    const { view: written, id } = commented();
    const view = mount(written.state.doc.toString(), false);
    const words = cellOf(view, 0, 1).querySelector(`[data-comment="${id}"]`)!;
    expect(words.textContent).toBe("One's");
    words.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    expect(view.state.field(commentUi).active).toBe(id);
  });
});

describe("with more than one table", () => {
  const TWO = "top\n\n| a | b |\n| --- | --- |\n| A1 | A2 |\n\nmid\n\n| c | d |\n| --- | --- |\n| B1 | B2 |\n\nend\n";
  const first = TWO.slice(5, TWO.indexOf("mid"));

  test("a table taken away or added while a cell is typed in never puts that cell's words in another table", () => {
    for (const change of [{ from: 5, to: 5 + first.length, insert: "" }, { from: 5, to: 5, insert: "| n | m |\n| --- | --- |\n| N1 | N2 |\n\n" }]) {
      const view = mount(TWO);
      const cell = cellOf(view, 0, 0);
      cell.focus();
      view.dispatch({ changes: change });
      if (cell.isConnected) type(cell, "A1x");
      const text = view.state.doc.toString();
      expect(text).toContain("| B1 | B2 |");
      if (change.insert !== "") expect(text).toContain("| N1 | N2 |");
    }
  });

  test("the second table is still typed in where it is after the first goes", () => {
    const view = mount(TWO);
    const cell = view.dom.querySelectorAll<HTMLElement>('[data-lp-row="0"][data-lp-column="0"]')[1]!;
    cell.focus();
    view.dispatch({ changes: { from: 5, to: 5 + first.length, insert: "" } });
    expect(cell.isConnected).toBe(true);
    type(cell, "B1x");
    expect(view.state.doc.toString()).toContain("| B1x | B2 |");
  });
});

describe("a cell whose table changes under it", () => {
  const A = "| Ah | A2h |\n| --- | --- |\n| A1 | A2 |\n";
  const B = "| Bh | B2h |\n| --- | --- |\n| B1 | B2 |\n";
  const cases: [string, string, (doc: string) => { from: number; to: number; insert: string }][] = [
    ["the text between goes with the first table", `top\n\n${A}\nmid\n\n${B}\nend\n`, (doc) => ({ from: doc.indexOf("| Ah"), to: doc.indexOf("| Bh"), insert: "" })],
    ["one table is written over another", `top\n\n${A}\nend\n`, (doc) => ({ from: doc.indexOf("| Ah"), to: doc.indexOf("\nend"), insert: B })],
    ["the cell itself is changed by somebody else", `top\n\n${A}\nend\n`, (doc) => ({ from: doc.indexOf("A1"), to: doc.indexOf("A1") + 2, insert: "B1" })],
  ];
  test.each(cases)("%s: the next letter adds to what is there now", (_name, doc, change) => {
    const view = mount(doc);
    const cell = cellOf(view, 0, 0);
    cell.focus();
    selectInCell(cell, 2, 2);
    view.dispatch({ changes: change(doc) });
    const now = cellOf(view, 0, 0);
    expect(now.textContent).toBe("B1");
    now.focus();
    type(now, `${now.textContent}x`);
    expect(view.state.doc.toString()).toMatch(/\| B1x \| (A2|B2) \|/);
  });

  test.each([
    ["an edit to another cell", "A1|yes no", 9, "A2", "A2!", "A1|yes no", 9],
    ["words put after it, past a `|` just typed,", "A1|yes no", 6, "no", "no more", "A1\\|yes no more", 7],
    ["words put before it with a `|` just typed", "A1|yes no", 6, "A1", "X A1", "X A1\\|yes no", 9],
    ["words put before the caret by somebody else", "A1 hello", 8, "A1", "X A1", "X A1 hello", 10],
  ])("%s leaves the caret beside the characters it was beside", (_name, typed, caret, words, insert, shown, after) => {
    const doc = `top\n\n${A}\nend\n`;
    const view = mount(doc);
    const cell = cellOf(view, 0, 0);
    cell.focus();
    type(cell, typed);
    selectInCell(cell, caret, caret);
    const from = view.state.doc.toString().lastIndexOf(words);
    view.dispatch({ changes: { from, to: from + words.length, insert } });
    expect(cell.textContent).toBe(shown);
    expect(cellSelection(cell)).toEqual({ from: after, to: after });
  });

  test("a csv block that takes another's place is not written over either", () => {
    const doc = `top\n\n${"```csv\nh,i\nA1,2\n```"}\n\n${"```csv\nh,i\nB1,2\n```"}\n\nend\n`;
    const view = mount(doc);
    const cell = cellOf(view, 0, 0);
    cell.focus();
    view.dispatch({ changes: { from: doc.indexOf("```csv"), to: doc.lastIndexOf("```csv"), insert: "" } });
    expect(cellOf(view, 0, 0).textContent).toBe("B1");
  });
});

describe("the characters", () => {
  test("typing in the cell keeps the comment being written on it", () => {
    const view = mount();
    const cell = cellOf(view, 0, 1);
    select(cell, "chat");
    startComment(view);
    cell.focus();
    type(cell, `${cell.textContent}!`);
    const { draft } = view.state.field(commentUi);
    expect(view.state.sliceDoc(draft!.from, draft!.to)).toBe("chat");
  });

  test("backticks typed around commented words do not bring the markers on screen", () => {
    const { view } = commented("chat");
    const cell = cellOf(view, 0, 1);
    cell.focus();
    type(cell, "One's in a `chat` with **Claude**.");
    cell.blur();
    expect(cell.textContent).toBe("One's in a chat with Claude.");
  });

  /** `typed` written to the first cell of `| <raw> | KEEP |`, and the comment's words afterwards. */
  function write(raw: string, typed: string) {
    const lead = "| h | i |\n| --- | --- |\n|";
    const doc = `${lead}${raw}| KEEP |\n\n\`\`\`comments\nk7f2 open\n- 2026-12-30T00:00:00Z @dev: hm\n\`\`\`\n`;
    const state = stateOf(doc);
    const plan = planCommentedCellEdit(state, { from: lead.length, to: lead.length + raw.length }, typed);
    const after = plan === null ? state : state.update(plan).state;
    const anchor = after.field(commentsParsed).anchors.get("k7f2");
    return { plan, line: after.doc.line(3).text, words: anchor === undefined ? null : after.sliceDoc(anchor.from, anchor.to) };
  }
  const OK = " <!--c:k7f2-->ok<!--/c:k7f2-->";

  test("an emoji is written whole, never one half of it", () => {
    for (const [raw, typed] of [[`${OK} 😀 done `, "ok 😁 done"], [`${OK} 😀 done `, "ok 😂😀 done"], [" 😀 ", "😁"]] as const) {
      const { plan, line } = write(raw, typed);
      expect(line.replace(/<!--.*?-->/g, "")).toBe(`| ${typed} | KEEP |`);
      for (const { insert } of plan!.changes as unknown as { insert: string }[]) expect(insert.isWellFormed()).toBe(true);
    }
  });

  test("bold over more than the commented words, and off again, keeps the comment", () => {
    expect(write(`${OK} then `, "**ok then**")).toMatchObject({ line: "| **<!--c:k7f2-->ok<!--/c:k7f2--> then** | KEEP |", words: "ok" });
    expect(write(" a <!--c:k7f2-->ok<!--/c:k7f2--> ", "**a ok**")).toMatchObject({ line: "| **a <!--c:k7f2-->ok<!--/c:k7f2-->** | KEEP |", words: "ok" });
    expect(write(" a <!--c:k7f2-->ok<!--/c:k7f2--> b ", "a **ok** b")).toMatchObject({ words: "ok" });
    expect(write(" **a <!--c:k7f2-->ok<!--/c:k7f2-->** ", "a ok")).toMatchObject({ line: "| a <!--c:k7f2-->ok<!--/c:k7f2--> | KEEP |", words: "ok" });
  });

  test("a backslash and the `|` typed after it are never parted by a marker", () => {
    expect(write(" <!--c:k7f2-->path\\<!--/c:k7f2--> x ", "path\\|x").line).toMatch(/\\\|.*x \| KEEP \|$/);
  });

  test("somebody else typing in the cell keeps the comment being written on it", () => {
    const view = mount();
    select(cellOf(view, 0, 1), "chat");
    startComment(view);
    const doc = view.state.doc.toString();
    view.dispatch(planCommentedCellEdit(stateOf(doc), span(doc), "Hey, One's in a chat with **Claude**.!")!);
    const { draft } = view.state.field(commentUi);
    expect(view.state.sliceDoc(draft!.from, draft!.to)).toBe("chat");
  });

  test("the menu's Comment is about its words wherever they have moved to, and about nothing once they are gone", () => {
    const view = mount();
    select(cellOf(view, 0, 1), "chat");
    view.dispatch({ effects: setMenuRange.of(commentableSelection(view.state)) });
    view.dispatch({ changes: { from: 0, insert: "new line\n" } });
    const pick = () => runEditorMenuAction("comment", { view: { current: view }, menuAt: { x: 0, y: 0, cell: true }, setTableAt: () => {}, handlers: { current: {} } } as never);
    pick();
    const { draft } = view.state.field(commentUi);
    expect(view.state.sliceDoc(draft!.from, draft!.to)).toBe("chat");
    view.dispatch({ effects: setDraft.of(null) });
    const at = view.state.doc.toString().indexOf("chat");
    view.dispatch({ changes: { from: at, to: at + 4 } });
    pick();
    expect(view.state.field(commentUi).draft).toBeNull();
  });

  test("Tex's words over several cells keep the pipes between them", () => {
    const doc = "| a | b |\n| --- | --- |\n| <!--c:k7f2-->A1 | A2<!--/c:k7f2--> |\n";
    const from = doc.indexOf("A1");
    const to = doc.indexOf("A2") + 2;
    const edit = texEditFor(stateOf(doc), { from, to, closeEnd: to + "<!--/c:k7f2-->".length }, "X1 | X2")!;
    expect(edit.changes.at(-1)!.insert).toBe("X1 | X2");
  });

  test("Tex's words ending in a backslash stay in their cell", () => {
    expect(textForCell("C:\\")).toBe("C:\\ ");
    expect(textForCell("a\\\\")).toBe("a\\\\");
  });


  test("a backslash typed last in a commented cell never reaches the next one", () => {
    const view = mount("|a|b|\n|---|---|\n|path C:|KEEP|\n");
    select(cellOf(view, 0, 0), "path");
    startComment(view);
    sendComment(view, null, "Which?");
    const cell = cellOf(view, 0, 0);
    cell.focus();
    type(cell, "path C:\\");
    type(cell, "path C:\\U");
    expect(body(view)).toMatch(/C:\\U \|KEEP\|/);
  });

  test("a new word after commented ones is not drawn as part of them, and the caret stays after it", () => {
    const { view, id } = commented("chat");
    const cell = cellOf(view, 0, 1);
    cell.focus();
    const mark = cell.querySelector(`[data-comment="${id}"]`)!;
    mark.textContent = "chat room";
    selectInCell(cell, 19, 19);
    cell.dispatchEvent(new window.Event("input", { bubbles: true }));
    expect(cell.querySelector(`[data-comment="${id}"]`)!.textContent).toBe("chat");
    expect(cell.textContent).toBe("One's in a chat room with **Claude**.");
    expect(window.getSelection()!.toString()).toBe("");
    expect(window.getSelection()!.anchorNode!.textContent).toContain(" room");
  });


  const stateOf = (doc: string) => mount(doc).state;
  const cell = "a \\| b";
  const span = (doc: string) => ({ from: doc.indexOf(cell) - 1, to: doc.indexOf(cell) + cell.length + 1 });

  test("a comment never lands inside an escaped pipe, which would end the cell", () => {
    const state = stateOf(DOC);
    const range = cellRangeOf(state, span(DOC), cell, 3, 6)!;
    expect(state.sliceDoc(range.from, range.to)).toBe("\\| b");
  });

  test("a cell that no longer says what is on screen takes no comment", () => {
    expect(cellRangeOf(stateOf(DOC), span(DOC), "something else", 0, 4)).toBeNull();
  });

  test("a cell with no comment is written as it always was", () => {
    const state = stateOf(DOC);
    const { from, to } = span(DOC);
    const after = state.update(planCommentedCellEdit(state, span(DOC), "c")!).state.doc.toString();
    expect(after).toBe(`${DOC.slice(0, from)} c ${DOC.slice(to)}`);
  });

  test("Tex's words go into a cell as one cell's text", () => {
    const { view, id } = commented();
    const anchor = view.state.field(commentsParsed).anchors.get(id)!;
    const edit = texEditFor(view.state, anchor, "Two\nor | three")!;
    view.dispatch({ changes: edit.changes });
    expect(line(view, "| 0:08")).toContain("Two<br>or \\| three in a chat");
  });
});
