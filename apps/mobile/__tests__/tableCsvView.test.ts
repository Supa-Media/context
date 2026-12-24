/**
 * @jest-environment jsdom
 */
/**
 * Forms cut A1, the old-table half (Steve Jobs, 2026-12-04, option 1): an old Markdown table keeps its editable grid
 * and takes the CSV view's look. These hold the parts that decide what is drawn and copied
 * (`livePreview/tableCsvView.ts`) and that the drawn grid wears them (`livePreview/tableWidget.ts`), and that the
 * note's text is never touched by any of it.
 */

import { describe, expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { TableGridWidget } from "../features/console/files/livePreview/tableWidget";
import { markdownLanguage, tableGrids } from "../features/console/files/livePreview";
import { csvViewAlign, proseColumns, tableAsCsv, tableRowCount } from "../features/console/files/livePreview/tableCsvView";

function gridOf(doc: string) {
  const state = EditorState.create({ doc, extensions: [markdownLanguage()] });
  const grid = tableGrids(state)[0];
  if (grid === undefined) throw new Error("no table drawn");
  return grid;
}

const PRICES = ["| Item | Price | Qty |", "| --- | --- | :-: |", "| Tea | 3.50 | 2 |", "| Cake | $4 | 1 |"].join("\n");

describe("an old Markdown table in the CSV view", () => {
  test("a column of figures is drawn right-aligned, as the CSV view lines them up", () => {
    expect(csvViewAlign(gridOf(PRICES))).toEqual([null, "right", "center"]);
  });

  test("what the delimiter row says wins over the figures", () => {
    const doc = ["| a | n |", "| --: | :-- |", "| x | 5 |"].join("\n");
    expect(csvViewAlign(gridOf(doc))).toEqual(["right", "left"]);
  });

  test("a column with one word among its figures stays left", () => {
    const doc = ["| a | n |", "| --- | --- |", "| x | 5 |", "| y | five |"].join("\n");
    expect(csvViewAlign(gridOf(doc))).toEqual([null, null]);
  });

  test("Copy CSV copies the header and every row, quoting what needs it", () => {
    const doc = ["| Name | Note |", "| --- | --- |", '| Ada | says "hi", twice |', "| Bo | one<br>two |"].join("\n");
    expect(tableAsCsv(gridOf(doc))).toBe('Name,Note\nAda,"says ""hi"", twice"\nBo,"one\ntwo"\n');
  });

  test("the caption counts every row: a Markdown table is never cut", () => {
    expect(tableRowCount(gridOf(PRICES))).toBe("2 rows");
    expect(tableRowCount(gridOf(["| a |", "| --- |", "| 1 |"].join("\n")))).toBe("1 row");
  });

  test("the file is never rewritten: reading the table for the CSV view changes nothing", () => {
    const state = EditorState.create({ doc: PRICES, extensions: [markdownLanguage()] });
    const grid = tableGrids(state)[0]!;
    csvViewAlign(grid);
    tableAsCsv(grid);
    expect(state.doc.toString()).toBe(PRICES);
    expect(grid.source).toBe(PRICES);
  });

  test("the drawn grid wears it, in a reader's view and an editor's: figures right, a caption with Copy CSV", () => {
    for (const canEdit of [false, true]) {
      const state = EditorState.create({ doc: PRICES, extensions: [markdownLanguage()] });
      const view = new EditorView({ state });
      const dom = new TableGridWidget(tableGrids(state)[0]!, canEdit).toDOM(view);
      // The page's own table, not a boxed spreadsheet (Quiet, 2026-12-22).
      expect(dom.classList.contains("cm-lp-grid-plain")).toBe(true);
      const price = dom.querySelector('td[data-lp-row="0"][data-lp-column="1"]');
      expect(price?.classList.contains("cm-lp-grid-right")).toBe(true);
      expect(dom.querySelector('td[data-lp-row="0"][data-lp-column="0"]')?.classList.contains("cm-lp-grid-right")).toBe(false);
      const caption = dom.querySelector(".cm-lp-grid-cap");
      expect(caption?.textContent).toContain("table");
      expect(caption?.textContent).toContain("2 rows");
      expect(caption?.querySelector("button")?.textContent).toBe("Copy CSV");
      view.destroy();
      expect(state.doc.toString()).toBe(PRICES);
    }
  });

  /*
    Sayo, 2026-12-24: an eight-column table of sentences was squeezed to the measure and broke its words mid-letter.
    The columns that hold phrases are marked so the shared table style (`styles/tables.ts`) gives them a floor and the
    table scrolls instead; a column of short values stays as narrow as its words.
  */
  const WIDE = [
    "| # | Test | Cost |",
    "| --- | --- | --- |",
    "| 1 | Know where Tex sign-ups come from. Fill ref from tagged links | Engineering time |",
    "| 2 | Ask on day one | $0 |",
  ].join("\n");

  test("a column of phrases is marked as one, and a column of short values is not", () => {
    expect(proseColumns(gridOf(WIDE))).toEqual([false, true, false]);
  });

  test("the drawn grid carries the mark on every cell of that column, the header's too", () => {
    const state = EditorState.create({ doc: WIDE, extensions: [markdownLanguage()] });
    const view = new EditorView({ state });
    const dom = new TableGridWidget(tableGrids(state)[0]!, false).toDOM(view);
    const marked = [...dom.querySelectorAll(".cm-lp-grid-prose")].map((cell) => (cell as HTMLElement).dataset.lpColumn);
    expect(marked).toEqual(["1", "1", "1"]);
    view.destroy();
  });
});
