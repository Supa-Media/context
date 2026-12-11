/**
 * A ```csv fence as an editable grid's dialect (`../livePreview/gridDialect.ts`): read with `./csvGrid.ts`,
 * written with `./csvPlans.ts`.
 */

import type { GridDialect } from "../livePreview/gridDialect";
import { csvCellSource, csvFenceAt, readCsvGrid } from "./csvGrid";
import {
  planCsvAddColumn,
  planCsvAddRow,
  planCsvCellEdit,
  planCsvDeleteColumn,
  planCsvDeleteRow,
  planCsvDeleteTable,
  planCsvInsertColumn,
  planCsvInsertRow,
  planCsvMoveColumn,
  planCsvMoveRow,
} from "./csvPlans";

export const CSV_DIALECT: GridDialect = {
  label: "csv",
  canAlign: false,
  formats: false,
  lineBreak: "\n",
  gridAt(state, from) {
    const range = csvFenceAt(state, from);
    return range === null ? null : readCsvGrid(state, range);
  },
  regionAt(state, from) {
    const range = csvFenceAt(state, from);
    return range === null ? null : { from: range.from, to: range.to };
  },
  cellSource: csvCellSource,
  planCellEdit: planCsvCellEdit,
  planAddRow: planCsvAddRow,
  planAddColumn: planCsvAddColumn,
  planInsertRow: planCsvInsertRow,
  planInsertColumn: planCsvInsertColumn,
  planDeleteRow: planCsvDeleteRow,
  planDeleteColumn: planCsvDeleteColumn,
  planMoveRow: planCsvMoveRow,
  planMoveColumn: planCsvMoveColumn,
  planAlignColumn: () => null,
  planDeleteTable: planCsvDeleteTable,
  copyText(state, from) {
    const range = csvFenceAt(state, from);
    return range === null ? null : state.doc.sliceString(range.bodyFrom, range.bodyTo);
  },
};
