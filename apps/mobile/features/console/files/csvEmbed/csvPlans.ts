/**
 * The writes an editable ```csv grid makes back into its fence.
 *
 * A cell edit replaces one field's characters and nothing else, as a pipe table's does (`../tableEdit.ts`
 * `planCellEdit`): a keystroke never reformats the rest of the block. A change of shape (a row or column added,
 * removed or moved) goes through the sheet module's own functions (`../sheet/sheetEdits.ts`), the same ones a
 * `.csv` sheet uses, and only the characters that differ are written, so a collaborator typing in another row
 * keeps their edit.
 *
 * Column indexes are the drawn grid's: the cell-comments column is never drawn, so each plan maps a drawn column
 * to the file's own before it acts. Pure over the state; `__tests__/csvGrid.test.ts` holds it.
 */

import type { EditorState, TransactionSpec } from "@codemirror/state";

import { moveColumn, parseSheet, serializeSheet } from "../../../../../mcp/src/sheets/csv.js";
import { deleteRow, insertColumn, insertRow, removeColumn } from "../sheet/sheetEdits";
import type { CellSpan, TableRegion } from "../tableEdit";
import { csvFenceAt, csvFieldText, csvRecords, drawnColumns, safeToRewrite, type CsvFenceRange } from "./csvGrid";

/** One field, replaced by what was typed into its cell. `null` when nothing changes. */
export function planCsvCellEdit(state: EditorState, span: CellSpan, typed: string): TransactionSpec | null {
  if (state.readOnly) return null;
  if (span.from < 0 || span.to > state.doc.length || span.to < span.from) return null;
  const insert = csvFieldText(typed);
  if (state.doc.sliceString(span.from, span.to) === insert) return null;
  return { changes: { from: span.from, to: span.to, insert } };
}

/** The smallest change that turns `before` into `after`, at `offset`: their common start and end are kept. */
export function minimalChange(before: string, after: string, offset: number): { from: number; to: number; insert: string } | null {
  if (before === after) return null;
  let start = 0;
  const shorter = Math.min(before.length, after.length);
  while (start < shorter && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return { from: offset + start, to: offset + before.length - end, insert: after.slice(start, after.length - end) };
}

/** The fence's body now, and a function that writes a new body back as its smallest change. */
function withBody(
  state: EditorState,
  region: TableRegion,
  change: (body: string, columns: ReturnType<typeof drawnColumns>) => string | null,
): TransactionSpec | null {
  if (state.readOnly) return null;
  const range: CsvFenceRange | null = csvFenceAt(state, region.from);
  if (range === null) return null;
  const body = state.doc.sliceString(range.bodyFrom, range.bodyTo);
  if (!safeToRewrite(body)) return null;
  const head = csvRecords(body, 0)[0];
  if (head === undefined) return null;
  const next = change(body, drawnColumns(head.map((field) => field.value)));
  if (next === null) return null;
  const edit = minimalChange(body, next, range.bodyFrom);
  return edit === null ? null : { changes: edit };
}

interface Sheet {
  columns: { name: string; type: string }[];
  rows: Record<string, string>[];
}

const load = (body: string): Sheet => parseSheet(body) as unknown as Sheet;

/** A drawn column's place in the file's header, for an insert beside it. */
function fileIndex(columns: ReturnType<typeof drawnColumns>, drawn: number, fileWidth: number): number {
  if (drawn < 0) return 0;
  if (drawn >= columns.length) return fileWidth;
  return columns[drawn].index;
}

/** A row under row `after` (`-1`: under the header). */
export function planCsvAddRow(state: EditorState, region: TableRegion, after: number): TransactionSpec | null {
  return withBody(state, region, (body) => insertRow(body, after + 1));
}

/** A row above or below row `at`. */
export function planCsvInsertRow(state: EditorState, region: TableRegion, at: number, where: "above" | "below"): TransactionSpec | null {
  return withBody(state, region, (body) => insertRow(body, where === "below" ? at + 1 : at));
}

export function planCsvDeleteRow(state: EditorState, region: TableRegion, at: number): TransactionSpec | null {
  return withBody(state, region, (body) => {
    // The header is all that is left after the last row goes: a table with no rows is still a table.
    const next = deleteRow(body, at);
    return next === body ? null : next;
  });
}

export function planCsvMoveRow(state: EditorState, region: TableRegion, at: number, by: -1 | 1): TransactionSpec | null {
  return withBody(state, region, (body) => {
    const sheet = load(body);
    const to = at + by;
    if (sheet.rows[at] === undefined || sheet.rows[to] === undefined) return null;
    const rows = sheet.rows.slice();
    [rows[at], rows[to]] = [rows[to], rows[at]];
    return serializeSheet({ columns: sheet.columns, rows });
  });
}

/** A column right of drawn column `after` (`-1`: first). */
export function planCsvAddColumn(state: EditorState, region: TableRegion, after: number): TransactionSpec | null {
  return withBody(state, region, (body, columns) => {
    const width = load(body).columns.length;
    const at = after >= columns.length - 1 ? width : fileIndex(columns, after + 1, width);
    return insertColumn(body, at);
  });
}

export function planCsvInsertColumn(state: EditorState, region: TableRegion, at: number, where: "left" | "right"): TransactionSpec | null {
  return planCsvAddColumn(state, region, where === "right" ? at : at - 1);
}

export function planCsvDeleteColumn(state: EditorState, region: TableRegion, at: number): TransactionSpec | null {
  return withBody(state, region, (body, columns) => {
    // The last drawn column is the table: removing it would leave a block with nothing to draw.
    if (columns.length <= 1 || columns[at] === undefined) return null;
    return removeColumn(body, columns[at].name);
  });
}

export function planCsvMoveColumn(state: EditorState, region: TableRegion, at: number, by: -1 | 1): TransactionSpec | null {
  return withBody(state, region, (body, columns) => {
    const from = columns[at];
    const to = columns[at + by];
    if (from === undefined || to === undefined) return null;
    return serializeSheet(moveColumn(load(body), from.name, to.index) as Sheet);
  });
}

/** The whole fence, and the line break after it when there is one. */
export function planCsvDeleteTable(state: EditorState, region: TableRegion): TransactionSpec | null {
  if (state.readOnly) return null;
  const range = csvFenceAt(state, region.from);
  if (range === null) return null;
  const to = range.to < state.doc.length && state.doc.sliceString(range.to, range.to + 1) === "\n" ? range.to + 1 : range.to;
  return { changes: { from: range.from, to, insert: "" } };
}
