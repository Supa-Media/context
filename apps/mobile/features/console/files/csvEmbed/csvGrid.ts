/**
 * A ```csv fence read as an editable grid: every cell, and where its characters are.
 *
 * Dev, 2026-12-11: "when I go click into an inline block like a csv, it just collapses, so I cant edit the text
 * normally or comment on a cell". The fence used to be a picture of a table that gave its Markdown back on a click.
 * It is now the same editable grid a pipe table is (`../livePreview/tableWidget.ts`), and that grid needs what this
 * file reads: the rows as the sheet reads them, and the raw span of each field in the note, so typing in a cell
 * replaces exactly that field and nothing else.
 *
 * Pure over the state, so `__tests__/csvGrid.test.ts` holds it without a browser.
 */

import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

import { isCommentsColumn, parseHeaderCell, parseSheet } from "../../../../../mcp/src/sheets/csv.js";
import { fenceTag } from "../listBlock/model";
import { TYPE_GLYPH, type ColumnType } from "../sheet/sheetModel";
import type { CellSpan } from "../tableEdit";
import type { CellAlign, TableGrid } from "../livePreview/tableModel";
import { CSV_FENCE_LANG } from "./fence";
import { cellText } from "./widget";

/** One field of the body: its raw range in the document (quotes included) and its value. */
export interface CsvField {
  readonly from: number;
  readonly to: number;
  readonly value: string;
}

/**
 * The body's records, each a list of fields with document offsets.
 *
 * The same reading as `parseCsvRecords` in the shared sheet module (quotes, doubled quotes, line breaks inside
 * quotes, `\r\n`), with positions kept. A record that is one empty field is a blank line, which the sheet skips,
 * so this skips it too and the row indexes here are the sheet's.
 */
export function csvRecords(body: string, offset: number): CsvField[][] {
  const records: CsvField[][] = [];
  let record: CsvField[] = [];
  let start = 0;
  let value = "";
  let quoted = false;
  let wasQuoted = false;
  const push = (end: number) => {
    record.push({ from: offset + start, to: offset + end, value });
    value = "";
    wasQuoted = false;
  };
  const endRecord = () => {
    const blank = record.length === 1 && record[0].value === "" && record[0].from === record[0].to;
    if (!blank) records.push(record);
    record = [];
  };
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          value += '"';
          i += 1;
        } else quoted = false;
      } else value += ch;
      continue;
    }
    if (ch === '"' && value === "" && !wasQuoted && i === start) {
      quoted = true;
      wasQuoted = true;
      continue;
    }
    if (ch === ",") {
      push(i);
      start = i + 1;
      continue;
    }
    if (ch === "\r" && body[i + 1] === "\n") continue;
    if (ch === "\n" || ch === "\r") {
      const end = ch === "\n" && body[i - 1] === "\r" ? i - 1 : i;
      push(end);
      endRecord();
      start = i + 1;
      continue;
    }
    value += ch;
  }
  if (start < body.length || record.length > 0) {
    push(body.length);
    endRecord();
  }
  return records;
}

/** A csv fence's range and its body's range, by the fence node. */
export interface CsvFenceRange {
  readonly from: number;
  readonly to: number;
  readonly bodyFrom: number;
  /** Just past the body's last line break: the start of the closing fence line. */
  readonly bodyTo: number;
}

/** The closed ```csv fence that starts at `from`, if the document still has one there. */
export function csvFenceAt(state: EditorState, from: number): CsvFenceRange | null {
  if (from < 0 || from > state.doc.length) return null;
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(from, 1);
  for (; node !== null; node = node.parent) {
    if (node.name === "FencedCode") break;
  }
  if (node === null || node.from !== from) return null;
  if (fenceTag(state.doc, node) !== CSV_FENCE_LANG) return null;
  return rangeOf(state, node);
}

/** A fence node's ranges, or `null` for one that is not closed on a line of its own. */
export function rangeOf(state: EditorState, fence: SyntaxNode): CsvFenceRange | null {
  const open = state.doc.lineAt(fence.from);
  const close = state.doc.lineAt(fence.to);
  if (open.from !== fence.from || close.to !== fence.to) return null;
  if (fence.getChildren("CodeMark").length < 2 || close.number === open.number) return null;
  return { from: fence.from, to: fence.to, bodyFrom: Math.min(open.to + 1, close.from), bodyTo: close.from };
}

/** A column of the drawn grid and the column of the file it is (the comments column is never drawn). */
export interface CsvColumn {
  readonly index: number;
  readonly name: string;
  readonly type: ColumnType;
}

/** The columns a grid draws, in order: every column of the file except its cell-comments column. */
export function drawnColumns(headerCells: readonly string[]): CsvColumn[] {
  return headerCells
    .map((cell, index) => {
      const column = parseHeaderCell(cell) as { name: string; type: string };
      return { index, name: column.name, type: column.type as ColumnType };
    })
    .filter((column) => !isCommentsColumn(column));
}

/** Whether a rewrite of this body through the sheet module keeps every cell (`parseSheet`'s `lossy` errors). */
export function safeToRewrite(body: string): boolean {
  const sheet = parseSheet(body) as { errors: { lossy?: boolean; message: string }[]; tooLarge: boolean };
  if (sheet.tooLarge) return false;
  return !sheet.errors.some((error) => error.lossy === true || /never closed/.test(error.message));
}

/** The most rows a csv block is drawn as an editable grid with. Past it, "Show source" is the way to edit it. */
export const CSV_GRID_MAX_ROWS = 300;

/** A csv grid: the table grid the widget draws, plus each drawn column's type glyph. */
export interface CsvGrid extends TableGrid {
  readonly glyphs: readonly string[];
}

/**
 * The fence at `range`, as a grid: header names with their type glyph, values drawn for their type (`$389`),
 * figures right-aligned, and the raw span of every field. `null` when the body is not a table this can draw, so
 * the fence keeps its read-only drawing.
 */
export function readCsvGrid(state: EditorState, range: CsvFenceRange): CsvGrid | null {
  const body = state.doc.sliceString(range.bodyFrom, range.bodyTo);
  if (body.trim() === "" || !safeToRewrite(body)) return null;
  const records = csvRecords(body, range.bodyFrom);
  if (records.length === 0) return null;
  const [head, ...rows] = records;
  // Every cell of an editable grid is drawn; a block past this many rows keeps its 20-row drawing instead.
  if (rows.length > CSV_GRID_MAX_ROWS) return null;
  const columns = drawnColumns(head.map((field) => field.value));
  if (columns.length === 0) return null;

  const span = (field: CsvField | undefined): CellSpan | null => (field === undefined ? null : { from: field.from, to: field.to });
  const align: CellAlign[] = columns.map((column) => (column.type === "number" || column.type === "usd" ? "right" : null));
  return {
    from: range.from,
    to: range.to,
    source: state.doc.sliceString(range.from, range.to),
    align,
    glyphs: columns.map((column) => TYPE_GLYPH[column.type] ?? TYPE_GLYPH.text),
    header: columns.map((column) => [{ text: column.name, className: null }]),
    headerSpans: columns.map((column) => span(head[column.index])),
    rows: rows.map((fields) =>
      columns.map((column) => [{ text: cellText(column.type, fields[column.index]?.value ?? ""), className: null }]),
    ),
    rowSpans: rows.map((fields) => columns.map((column) => span(fields[column.index]))),
  };
}

/** What a focused cell shows and edits: the field's value as the file has it (`389`, not `$389`). */
export function csvCellSource(state: EditorState, span: CellSpan): string {
  const raw = state.doc.sliceString(span.from, span.to);
  const record = csvRecords(raw, 0)[0];
  return record?.[0]?.value ?? "";
}

/** One value as a CSV field: quoted when it holds a comma, a quote, a line break or edge spaces. */
export function csvFieldText(value: string): string {
  return /[",\r\n]/.test(value) || /^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
