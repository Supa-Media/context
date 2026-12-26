import { cellProblem } from "../../../../../mcp/src/sheets/csv.js";
import { displayText, type ColumnType } from "./sheetModel";

/**
 * What a cell holds, for a screen reader. A cell is one button, and a button's
 * name replaces everything drawn inside it, so the value has to be in the name:
 * without it a sheet read as "Price, row 1", "Price, row 2" and no prices.
 */
export function spokenCell(type: ColumnType, text: string): string {
  const value = text.trim();
  if (type === "checkbox" && !cellProblem(type, text)) return value === "true" ? "checked" : "not checked";
  if (value === "") return "empty";
  const problem = cellProblem(type, text);
  return problem ? `${value}, ${problem}` : displayText(type, value);
}
