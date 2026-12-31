/**
 * What an editable grid writes into, as one object: a pipe table's pipes, or a ```csv fence's commas.
 *
 * The grid (`./tableWidget.ts`, `./cellEditing.ts`) draws cells, moves the caret and runs the handles' menus the
 * same way for both. What differs is how the source is read and written, and that is all a dialect is: where the
 * table is now, where a cell's characters are, and the plan for each change. Splitting it here is what lets a
 * ```csv block be the same grid a pipe table is (Dev, 2026-12-11) instead of a second editor that drifts.
 *
 * Part of the Live Preview extension; `../livePreview.ts` is the facade.
 */

import type { EditorState, TransactionSpec } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import {
  planAddColumn,
  planAddRow,
  planAlignColumn,
  planDeleteColumn,
  planDeleteRow,
  planDeleteTable,
  planInsertColumn,
  planInsertRow,
  planMoveColumn,
  planMoveRow,
  type CellSpan,
  type ColumnAlign,
  type TableRegion,
} from "../tableEdit";
import type { CommentHighlight } from "../comments/state";
import { cellSource, cellSourceHighlights, planCommentedCellEdit } from "./cellComments";
import { readTable, type TableGrid } from "./tableModel";

type Plan = TransactionSpec | null;

export interface GridDialect {
  /** The caption's word for the block: `table` for pipes, `csv` for a fence. */
  readonly label: string;
  /** Whether a column can be aligned by hand; a csv column aligns by its type. */
  readonly canAlign: boolean;
  /** Whether ⌘B and its neighbours write Markdown markers into a cell. A csv value is plain text. */
  readonly formats: boolean;
  /** What Shift-Enter writes into a cell: a `<br>` in a pipe table, a line break in a quoted csv field. */
  readonly lineBreak: string;
  /** The table that starts at `from`, as the document has it now. */
  gridAt(state: EditorState, from: number): TableGrid | null;
  regionAt(state: EditorState, from: number): TableRegion | null;
  /** What a focused cell shows: the characters it is edited as. */
  cellSource(state: EditorState, span: CellSpan): string;
  /** The commented parts of that, where a comment is on words in a cell. */
  cellHighlights?(state: EditorState, span: CellSpan): CommentHighlight[];
  planCellEdit(state: EditorState, span: CellSpan, typed: string): Plan;
  planAddRow(state: EditorState, region: TableRegion, after: number): Plan;
  planAddColumn(state: EditorState, region: TableRegion, after: number): Plan;
  planInsertRow(state: EditorState, region: TableRegion, at: number, where: "above" | "below"): Plan;
  planInsertColumn(state: EditorState, region: TableRegion, at: number, where: "left" | "right"): Plan;
  planDeleteRow(state: EditorState, region: TableRegion, at: number): Plan;
  planDeleteColumn(state: EditorState, region: TableRegion, at: number): Plan;
  planMoveRow(state: EditorState, region: TableRegion, at: number, by: -1 | 1): Plan;
  planMoveColumn(state: EditorState, region: TableRegion, at: number, by: -1 | 1): Plan;
  planAlignColumn(state: EditorState, region: TableRegion, at: number, align: ColumnAlign): Plan;
  planDeleteTable(state: EditorState, region: TableRegion): Plan;
  /** What Copy CSV copies, when the block's own text is already CSV; otherwise the grid is turned into CSV. */
  copyText?(state: EditorState, from: number): string | null;
}

/** The `Table` node that starts at `from`, if the document still has one. */
export function tableNodeAt(state: EditorState, from: number): SyntaxNode | null {
  if (from < 0 || from > state.doc.length) return null;
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(from, 1);
  for (; node !== null; node = node.parent) {
    if (node.name === "Table") return node;
  }
  return null;
}

/** A GFM pipe table: the dialect the grid was written for. */
export const PIPE_DIALECT: GridDialect = {
  label: "table",
  canAlign: true,
  formats: true,
  lineBreak: "<br>",
  gridAt(state, from) {
    const table = tableNodeAt(state, from);
    return table === null ? null : readTable(state, table);
  },
  regionAt(state, from) {
    const table = tableNodeAt(state, from);
    return table === null ? null : { from: table.from, to: table.to };
  },
  cellSource,
  cellHighlights: cellSourceHighlights,
  planCellEdit: planCommentedCellEdit,
  planAddRow,
  planAddColumn,
  planInsertRow,
  planInsertColumn,
  planDeleteRow,
  planDeleteColumn,
  planMoveRow,
  planMoveColumn,
  planAlignColumn,
  planDeleteTable,
};
