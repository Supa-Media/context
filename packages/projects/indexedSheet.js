import { readDeclared } from "../sdk/sheets.js";
import { lifecycleSheet } from "./lifecycleSheet.js";
import { drawnRows, drawnSheet } from "./object/projectSheets.js";

/** A lifecycle as either copy of it tells the List (`object/projectSheets.js`): its own, or the row index's, of a sheet it leaves no row out of. */
export function indexedSheet(text) {
  const { rows, bad, missing, whole } = readDeclared(lifecycleSheet, text);
  return [drawnSheet(text), ...(whole && bad.length + missing.length === 0 ? [drawnRows(rows)] : [])];
}
