/**
 * An old Markdown table drawn in the CSV view's look (forms cut A1, Steve Jobs 2026-12-04, option 1).
 *
 * A Markdown table stays the editable grid it was (`./tableWidget.ts`): cells typed into in place, rows and columns
 * moved by their handles. What it takes from the CSV view (`../csvEmbed/widget.ts` `csvGrid`) is the look:
 * figures right-aligned in a column of figures, the first column pinned, the rows in a frame, and a caption that
 * counts the rows and copies the table as CSV. The file is never rewritten: everything here reads the grid.
 *
 * Pure and DOM-free, so `__tests__/tableCsvView.test.ts` holds it without a browser.
 */

import { isNumericColumn } from "../csvEmbed/model";
import type { CellAlign, CellRun, TableGrid } from "./tableModel";

/** A cell's text as written, without its markup runs split apart. A `<br>` is the `\n` `cellRuns` made of it. */
export function cellPlain(runs: readonly CellRun[]): string {
  return runs.map((run) => run.text).join("");
}

/**
 * How each column is drawn. What the delimiter row says wins (`:--`, `:-:`, `--:`); a column it leaves to the
 * default is right-aligned when every filled cell is a figure, as the CSV view lines up a plain CSV's figures.
 */
export function csvViewAlign(grid: TableGrid): CellAlign[] {
  return grid.header.map((_, column) => {
    const said = grid.align[column] ?? null;
    if (said !== null) return said;
    const values = grid.rows.map((row) => cellPlain(row[column] ?? []));
    return isNumericColumn("text", values) ? "right" : null;
  });
}

/** Past this many characters a cell holds a phrase rather than a value: "Count rows in sign-ups.csv", not "$4". */
export const PROSE_CELL_CHARS = 24;

/**
 * Which columns hold phrases, by the longest body cell in each (a header is left out: it never wraps). Such a column
 * is given a floor of its own (`styles/tables.ts` `.cm-lp-grid-prose`), so a wide table scrolls sideways rather
 * than squeezing a sentence into a column one word wide.
 */
export function proseColumns(grid: TableGrid): boolean[] {
  return grid.header.map((_, column) =>
    grid.rows.some((row) => cellPlain(row[column] ?? []).trim().length > PROSE_CELL_CHARS),
  );
}

/** One CSV field: quoted when it holds a comma, a quote or a line break, with its quotes doubled. */
function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** The table as CSV: the header, then every row, the cells' text as written. What Copy CSV puts on the clipboard. */
export function tableAsCsv(grid: TableGrid): string {
  const lines = [grid.header, ...grid.rows].map((cells) => cells.map((runs) => csvField(cellPlain(runs))).join(","));
  return `${lines.join("\n")}\n`;
}

/** The caption's count, as the CSV view words it: `N rows`. Every row: a Markdown table is never cut. */
export function tableRowCount(grid: TableGrid): string {
  const total = grid.rows.length;
  return `${total.toLocaleString("en-US")} row${total === 1 ? "" : "s"}`;
}
