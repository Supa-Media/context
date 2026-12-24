/**
 * @jest-environment jsdom
 *
 * COMMENTS ON A ```csv BLOCK'S CELLS, AS ON A .csv SHEET'S.
 *
 * Dev, 2026-12-11: "I cant edit the text normally or comment on a cell". Pinned here, in a mounted note:
 *
 *  - ⌘M on a focused cell starts a comment there; sending it writes a thread into the block's hidden
 *    `comments:comments` column, which is never drawn, and leaves every value as it was;
 *  - the cell then carries the amber mark, the cell whose thread is open the wash, and a resolve takes the
 *    mark away;
 *  - a wide pane shows the bar on the focused cell and the card under it, named "Cost · row 1"; Esc puts the
 *    card away;
 *  - a phone shows the chip under the focused cell ("Comment", then "1 comment") and the sheet it opens;
 *  - Copy CSV leaves the comments column out;
 *  - "@Tex" in a message brings Tex's answer into the thread, and nothing it says changes a cell.
 *
 * ## Sabotage record
 *
 * Applied, run, observed failing, reverted (2026-12-11).
 *
 *  1. `cellMarks.ts` never adding `cm-lp-csv-marked` → "the cell carries the mark" fails.
 *  2. `sendOnCell` writing the thread with no column → "a comment is written on its cell" fails.
 *  3. `cellSheet.ts` showing the chip while typing → "the chip hides once the cell is typed in" fails.
 *  4. `cellCard.ts` opening a marked cell's card at any width → "a click on a marked cell" fails.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { editorExtensions } from "../features/console/files/editorSetup";
import { comments } from "../features/console/files/comments/extension";
import { commentSheet } from "../features/console/files/comments/sheet";
import { texInNoteHost, type NoteRunEvent, type NoteRunRequest } from "../features/console/files/comments/tex/contract";
import { CSV_DIALECT } from "../features/console/files/csvEmbed/csvDialect";
import { csvCellCard } from "../features/console/files/csvEmbed/cellCard";
import { csvCellUi, fenceThreads, openCsvCell, openCell, resolveOnCell, sendOnCell } from "../features/console/files/csvEmbed/cellThreads";

const BODY = "item,qty:number,cost:usd\nSlip rails,4,1280\n\"Cleats, 6 in\",12,216\n";
const NOTE = `# Order\n\n\`\`\`csv\n${BODY}\`\`\`\n\nafter\n`;
const AT = NOTE.indexOf("```csv");

function bodyOf(doc: string): string {
  const open = doc.indexOf("```csv\n") + "```csv\n".length;
  return doc.slice(open, doc.indexOf("```", open));
}

function mount(options: { wide?: boolean; tex?: (request: NoteRunRequest) => NoteRunEvent[] } = {}): EditorView {
  const parent = document.createElement("div");
  document.body.append(parent);
  const tex = options.tex;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: NOTE,
      selection: { anchor: NOTE.length },
      extensions: [
        editorExtensions({
          editable: true,
          editableCompartment: new Compartment(),
          handlers: { current: { onChange: () => {}, onSave: () => {} } },
        }),
        comments({ author: () => "@dev" }),
        commentSheet({ placement: "viewport" }),
        csvCellCard,
        texInNoteHost.of(
          tex === undefined
            ? null
            : {
                async *run(request) {
                  for (const event of tex(request)) yield event;
                },
                runs: async () => [],
                note: () => ({ workspace: "w1", noteId: "n1", path: "order.md" }),
                people: () => [],
              },
        ),
      ],
    }),
  });
  Object.defineProperty(view.scrollDOM, "clientWidth", { configurable: true, get: () => (options.wide ? 900 : 360) });
  return view;
}

/** Run the measure cycle now: jsdom never paints, so the marks and placements wait for this. */
function flush(view: EditorView) {
  (view as unknown as { measure(): void }).measure();
}

function cellOf(view: EditorView, row: number, column: number): HTMLElement {
  const cell = view.dom.querySelector<HTMLElement>(`td[data-lp-row="${row}"][data-lp-column="${column}"]`);
  if (cell === null) throw new Error(`no cell at ${row},${column}`);
  return cell;
}

function focus(cell: HTMLElement) {
  cell.focus();
  cell.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("a comment on a csv block's cell", () => {
  test("⌘M on a focused cell starts a comment there", () => {
    const view = mount();
    const cell = cellOf(view, 0, 2);
    focus(cell);
    cell.dispatchEvent(new window.KeyboardEvent("keydown", { key: "m", ctrlKey: true, bubbles: true }));
    expect(view.state.field(csvCellUi)).toEqual({ fence: AT, row: 0, column: "cost", thread: null, prefill: "" });
  });

  test("a comment is written on its cell, in the hidden column, and every value stays", () => {
    const view = mount();
    openCell(view, AT, 0, "cost", false);
    expect(sendOnCell(view, "Is this with the fitting?")).toBeNull();
    const threads = fenceThreads(view.state, AT);
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({ row: 0, column: "cost" });
    expect(threads[0].thread.events[0]).toMatchObject({ author: "@dev", text: "Is this with the fitting?" });
    expect(view.state.field(csvCellUi)?.thread).toBe(threads[0].thread.id);
    const body = bodyOf(view.state.doc.toString());
    expect(body.split("\n")[0]).toBe("item,qty:number,cost:usd,comments:comments");
    expect(body).toContain("Slip rails,4,1280,");
    expect(body).toContain('"Cleats, 6 in",12,216');
    // The column is never drawn: still three columns.
    expect(view.dom.querySelectorAll("th.cm-lp-grid-cell, th[data-lp-column]").length).toBe(3);
  });

  test("the cell carries the mark, the open one the wash, and a resolve takes the mark away", () => {
    const view = mount();
    openCell(view, AT, 0, "cost", false);
    sendOnCell(view, "Check this");
    flush(view);
    expect(cellOf(view, 0, 2).classList.contains("cm-lp-csv-marked")).toBe(true);
    expect(cellOf(view, 0, 2).classList.contains("cm-lp-csv-opened")).toBe(true);
    expect(cellOf(view, 0, 1).classList.contains("cm-lp-csv-marked")).toBe(false);
    const thread = view.state.field(csvCellUi)!.thread!;
    expect(resolveOnCell(view, thread, true)).toBeNull();
    flush(view);
    expect(cellOf(view, 0, 2).classList.contains("cm-lp-csv-marked")).toBe(false);
  });
});

test("Copy CSV leaves the comments column out", () => {
  const view = mount();
  openCell(view, AT, 0, "cost", false);
  sendOnCell(view, "Check this");
  expect(CSV_DIALECT.copyText!(view.state, AT)).toBe(BODY);
});

describe("on a wide pane", () => {
  test("the bar shows on the focused cell, and hides once it is typed in", () => {
    const view = mount({ wide: true });
    // Not in the page until a cell has focus: the note's own selection bar is the only .cm-seltool otherwise.
    expect(view.scrollDOM.querySelector(".cm-seltool.cm-lp-csv-bar")).toBeNull();
    const cell = cellOf(view, 0, 1);
    focus(cell);
    const bar = view.scrollDOM.querySelector<HTMLElement>(".cm-lp-csv-bar")!;
    expect(bar.hidden).toBe(false);
    expect(bar.textContent).toBe("Comment");
    // Over a cell the shortcut is in the hover tip only, so the bar stays short.
    expect(bar.querySelector("button")!.title).toMatch(/^Comment \(.+M\)$/);
    cell.dispatchEvent(new window.Event("input", { bubbles: true }));
    expect(view.scrollDOM.querySelector(".cm-lp-csv-bar")).toBeNull();
  });

  test("a click on a marked cell opens its card; on a phone it does not", () => {
    for (const wide of [true, false]) {
      const view = mount({ wide });
      openCell(view, AT, 0, "cost", false);
      sendOnCell(view, "Check this");
      view.dispatch({ effects: openCsvCell.of(null) });
      flush(view);
      cellOf(view, 0, 2).dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      expect(view.state.field(csvCellUi) !== null).toBe(wide);
      view.destroy();
    }
  });

  test("the card names the cell, and Esc puts it away", () => {
    const view = mount({ wide: true });
    openCell(view, AT, 1, "qty", false);
    const card = view.scrollDOM.querySelector<HTMLElement>(".cm-lp-csv-card")!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("qty · row 2");
    const close = [...card.querySelectorAll<HTMLButtonElement>("button")].find((b) => /close/i.test(b.getAttribute("aria-label") ?? ""));
    close!.click();
    expect(view.state.field(csvCellUi)).toBeNull();
    expect(view.scrollDOM.querySelector(".cm-lp-csv-card")).toBeNull();
  });
});

describe("on a phone", () => {
  test("the chip sits under the focused cell, counts its comments, and opens the sheet", () => {
    const view = mount();
    openCell(view, AT, 0, "item", false);
    sendOnCell(view, "Which rails?");
    // Put the sheet away, then come back to the cell.
    const close = document.querySelector<HTMLButtonElement>(".cm-cmt-sheet .cm-cmt-close")!;
    close.click();
    focus(cellOf(view, 0, 0));
    const chip = view.scrollDOM.querySelector<HTMLButtonElement>(".cm-lp-csv-chip")!;
    expect(chip.hidden).toBe(false);
    expect(chip.textContent).toBe("1 comment");
    chip.click();
    const sheet = document.querySelector<HTMLElement>(".cm-cmt-sheet-layer.cm-cmt-sheet-viewport:not([hidden]) .cm-cmt-sheet")!;
    expect(sheet.textContent).toContain("On “Slip rails”");
    expect(sheet.textContent).toContain("item · row 1");
    expect(sheet.textContent).toContain("Which rails?");
  });

  test("the chip hides once the cell is typed in", () => {
    const view = mount();
    expect(view.scrollDOM.querySelector(".cm-lp-csv-chip")).toBeNull();
    const cell = cellOf(view, 1, 1);
    focus(cell);
    const chip = view.scrollDOM.querySelector<HTMLButtonElement>(".cm-lp-csv-chip")!;
    expect(chip.hidden).toBe(false);
    expect(chip.textContent).toBe("Comment");
    cell.dispatchEvent(new window.Event("input", { bubbles: true }));
    expect(chip.isConnected).toBe(false);
  });
});

describe("Tex in a cell's thread", () => {
  test("its answer lands in the thread and no cell changes", async () => {
    const asked: NoteRunRequest[] = [];
    const view = mount({
      tex: (request) => {
        asked.push(request);
        return [
          { type: "answer", text: "1280 is the rails alone." },
          { type: "done", runId: "r1", sources: [] },
        ];
      },
    });
    openCell(view, AT, 0, "cost", true);
    expect(view.state.field(csvCellUi)?.prefill).toBe("@Tex ");
    expect(sendOnCell(view, "@Tex is this with the fitting?")).toBeNull();
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(asked[0]).toMatchObject({ anchor: { text: "1280" }, ask: "is this with the fitting?" });
    expect(asked[0].cell).toBeUndefined();
    const thread = fenceThreads(view.state, AT)[0].thread;
    expect(thread.events.map((e) => [e.author, e.text])).toEqual([
      ["@dev", "@Tex is this with the fitting?"],
      ["Tex", "1280 is the rails alone."],
    ]);
    expect(bodyOf(view.state.doc.toString())).toContain("Slip rails,4,1280,");
  });
});
