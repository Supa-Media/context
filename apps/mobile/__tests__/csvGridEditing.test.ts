/**
 * @jest-environment jsdom
 *
 * A ```csv BLOCK IS EDITED IN PLACE, AS A PIPE TABLE IS.
 *
 * Dev, 2026-12-11: "when I go click into an inline block like a csv, it just collapses, so I cant edit the text
 * normally". Pinned here:
 *
 *  - reading: fields and their raw spans (quotes, doubled quotes, line breaks in quotes, `\r\n`, blank lines),
 *    the comments column never drawn, values drawn for their type with the header's glyph;
 *  - writing: a cell edit replaces one field and quotes what needs it; a row or column added, deleted or moved
 *    through the sheet module and written as its smallest change; a body the sheet would lose cells of is left
 *    to its drawing;
 *  - in a mounted view: an editable note draws the grid, a click on a cell does not reveal the source, typing
 *    writes the field and keeps the same focused cell, Show source gives the Markdown back; a reader gets the
 *    old drawing.
 *
 * ## Sabotage record
 *
 * Applied, run, observed failing, reverted (2026-12-11).
 *
 *  1. `decorations.ts` drawing `CsvFenceWidget` for every csv fence → "an editable note draws the grid" fails.
 *  2. `planCsvCellEdit` writing `typed` unquoted → "a value with a comma is quoted" fails.
 *  3. `planCsvDeleteColumn` using the drawn index as the file's → "the comments column is skipped" fails.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { editorExtensions } from "../features/console/files/editorSetup";
import { markdownLanguage } from "../features/console/files/livePreview";
import { csvFenceAt, csvRecords, readCsvGrid } from "../features/console/files/csvEmbed/csvGrid";
import {
  minimalChange,
  planCsvAddColumn,
  planCsvAddRow,
  planCsvCellEdit,
  planCsvDeleteColumn,
  planCsvDeleteRow,
  planCsvMoveRow,
} from "../features/console/files/csvEmbed/csvPlans";

const BODY = "item,qty:number,cost:usd\nSlip rails,4,1280\n\"Cleats, 6 in\",12,216\n";
const NOTE = `# Order\n\n\`\`\`csv\n${BODY}\`\`\`\n\nafter\n`;
const AT = NOTE.indexOf("```csv");

function stateOf(doc: string): EditorState {
  return EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [markdownLanguage()] });
}

function apply(state: EditorState, spec: ReturnType<typeof planCsvAddRow>): string {
  expect(spec).not.toBeNull();
  return state.update(spec!).state.doc.toString();
}

function bodyOf(doc: string): string {
  const open = doc.indexOf("```csv\n") + "```csv\n".length;
  return doc.slice(open, doc.indexOf("```", open));
}

describe("reading a csv block", () => {
  test("fields keep their raw spans", () => {
    const body = 'a,"b, c"\r\n"say ""hi""",2\n\n"x\ny",3\n';
    const records = csvRecords(body, 10);
    expect(records.map((r) => r.map((f) => f.value))).toEqual([["a", "b, c"], ['say "hi"', "2"], ["x\ny", "3"]]);
    const quoted = records[0][1];
    expect(body.slice(quoted.from - 10, quoted.to - 10)).toBe('"b, c"');
  });

  test("the grid draws names, glyphs and typed values, and hides the comments column", () => {
    const doc = "```csv\nitem,cost:usd,notes:comments\nPump,389,\n```\n";
    const state = stateOf(doc);
    const grid = readCsvGrid(state, csvFenceAt(state, 0)!)!;
    expect(grid.header.map((runs) => runs[0].text)).toEqual(["item", "cost"]);
    expect(grid.glyphs).toEqual(["Aa", "$"]);
    expect(grid.rows[0][1][0].text).toBe("$389");
    expect(grid.align).toEqual([null, "right"]);
    const span = grid.rowSpans[0][1]!;
    expect(doc.slice(span.from, span.to)).toBe("389");
  });

  test("a block past the row cap keeps its drawing", () => {
    const rows = Array.from({ length: 301 }, (_, i) => `r${i},${i}`).join("\n");
    const state = stateOf(`\`\`\`csv\nname,n\n${rows}\n\`\`\`\n`);
    expect(readCsvGrid(state, csvFenceAt(state, 0)!)).toBeNull();
  });

  test("a body the sheet would lose cells of is not made editable", () => {
    const state = stateOf("```csv\na,a\n1,2\n```\n");
    expect(readCsvGrid(state, csvFenceAt(state, 0)!)).toBeNull();
  });
});

describe("writing a csv block", () => {
  const state = stateOf(NOTE);
  const grid = readCsvGrid(state, csvFenceAt(state, AT)!)!;
  const region = { from: grid.from, to: grid.to };

  test("a cell edit replaces one field", () => {
    const doc = apply(state, planCsvCellEdit(state, grid.rowSpans[0][1]!, "5"));
    expect(bodyOf(doc)).toBe(BODY.replace("Slip rails,4,", "Slip rails,5,"));
  });

  test("a value with a comma is quoted", () => {
    const doc = apply(state, planCsvCellEdit(state, grid.rowSpans[0][0]!, "Rails, slip"));
    expect(bodyOf(doc)).toContain('"Rails, slip",4,1280');
  });

  test("rows are added, deleted and moved", () => {
    expect(bodyOf(apply(state, planCsvAddRow(state, region, 1)))).toBe(`${BODY},,\n`);
    expect(bodyOf(apply(state, planCsvDeleteRow(state, region, 0)))).toBe('item,qty:number,cost:usd\n"Cleats, 6 in",12,216\n');
    expect(bodyOf(apply(state, planCsvMoveRow(state, region, 0, 1)))).toBe('item,qty:number,cost:usd\n"Cleats, 6 in",12,216\nSlip rails,4,1280\n');
  });

  test("a column is added at the end", () => {
    expect(bodyOf(apply(state, planCsvAddColumn(state, region, 2))).split("\n")[0]).toBe("item,qty:number,cost:usd,new column");
  });

  test("the comments column is skipped", () => {
    const doc = "```csv\nnotes:comments,item,qty:number\n,a,1\n```\n";
    const s = stateOf(doc);
    const next = apply(s, planCsvDeleteColumn(s, { from: 0, to: doc.lastIndexOf("```") + 3 }, 0));
    expect(bodyOf(next).split("\n")[0]).toBe("notes:comments,qty:number");
  });

  test("only the characters that differ are written", () => {
    expect(minimalChange("a,b\n1,2\n", "a,b\n1,3\n", 100)).toEqual({ from: 106, to: 107, insert: "3" });
    expect(minimalChange("x", "x", 0)).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */

function mount(editable = true): EditorView {
  const parent = document.createElement("div");
  document.body.append(parent);
  return new EditorView({
    parent,
    state: EditorState.create({
      doc: NOTE,
      selection: { anchor: NOTE.length },
      extensions: [
        editorExtensions({
          editable,
          editableCompartment: new Compartment(),
          handlers: { current: { onChange: () => {}, onSave: () => {} } },
        }),
        EditorState.readOnly.of(!editable),
      ],
    }),
  });
}

function cellOf(view: EditorView, row: number, column: number): HTMLElement {
  const cell = view.dom.querySelector<HTMLElement>(`[data-lp-row="${row}"][data-lp-column="${column}"]`);
  if (cell === null) throw new Error(`no cell at ${row},${column}`);
  return cell;
}

afterEach(() => {
  document.querySelectorAll(".cm-lp-grid-menu").forEach((menu) => menu.remove());
  document.body.replaceChildren();
});

describe("a csv block in a mounted note", () => {
  test("an editable note draws the grid, with editable cells and the csv caption", () => {
    const view = mount();
    const cell = cellOf(view, 0, 0);
    expect(cell.getAttribute("contenteditable")).toBe("true");
    const caption = view.dom.querySelector(".cm-lp-grid-cap")!;
    expect(caption.textContent).toContain("csv");
    expect(caption.textContent).toContain("Show source");
    expect(view.dom.querySelector(".cm-lp-csv-glyph")?.textContent).toBe("Aa");
  });

  test("a click on a cell leaves the table drawn", () => {
    const view = mount();
    const cell = cellOf(view, 0, 1);
    cell.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
    cell.dispatchEvent(new window.MouseEvent("mouseup", { bubbles: true }));
    cell.dispatchEvent(new window.FocusEvent("focus"));
    expect(view.state.selection.main.head).toBe(NOTE.length);
    expect(view.dom.querySelector(".cm-lp-grid")).not.toBeNull();
  });

  test("typing writes the field and keeps the cell", () => {
    const view = mount();
    const cell = cellOf(view, 0, 2);
    cell.dispatchEvent(new window.FocusEvent("focus"));
    expect(cell.textContent).toBe("1280");
    cell.textContent = "1300";
    cell.dispatchEvent(new window.Event("input", { bubbles: true }));
    expect(bodyOf(view.state.doc.toString())).toContain("Slip rails,4,1300");
    expect(cellOf(view, 0, 2)).toBe(cell);
  });

  test("Show source gives the Markdown back", () => {
    const view = mount();
    const button = [...view.dom.querySelectorAll<HTMLButtonElement>(".cm-lp-csv-source")][0];
    button.click();
    expect(view.dom.querySelector(".cm-lp-grid")).toBeNull();
    expect(view.dom.textContent).toContain("Slip rails,4,1280");
    // The caption stays under the Markdown, with the way back.
    const back = view.dom.querySelector<HTMLButtonElement>(".cm-lp-csv-back .cm-lp-csv-source")!;
    expect(back.textContent).toBe("Show table");
    back.click();
    expect(view.dom.querySelector(".cm-lp-grid")).not.toBeNull();
    expect(view.dom.querySelector(".cm-lp-csv-back")).toBeNull();
  });

  test("a reader gets the drawing, with nothing editable", () => {
    const view = mount(false);
    expect(view.dom.querySelector(".cm-lp-grid")).toBeNull();
    expect(view.dom.querySelector(".cm-lp-csv-fence")).not.toBeNull();
  });
});
