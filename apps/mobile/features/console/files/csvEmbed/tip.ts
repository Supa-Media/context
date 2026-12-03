/**
 * The tip under a long Markdown table: move it to a CSV and embed it.
 *
 * A Markdown table over `LONG_TABLE_ROWS` rows is hard to read on a phone and
 * hard to edit anywhere; a CSV gets the sheet view and is drawn in the note
 * as its first rows. The tip says so, **in the app's editor only** — to the
 * person who can act on it, while they are writing. It is never a warning on
 * save: the gateway accepts a long table like any other Markdown, and the
 * table keeps working unchanged whether or not anyone follows the tip.
 */

import { WidgetType } from "@codemirror/view";

import { LONG_TABLE_ROWS } from "./model";

/** Whether a table of `rows` body rows gets the tip, for a person who can edit the note. */
export function wantsTableTip(rows: number, canEdit: boolean): boolean {
  return canEdit && rows > LONG_TABLE_ROWS;
}

export class TableTipWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const tip = document.createElement("div");
    tip.className = "cm-lp-table-tip";
    tip.append("Long table? Move it to a CSV and embed it with ");
    const code = document.createElement("code");
    code.textContent = "![[data/name.csv]]";
    tip.append(code, " to get a sheet you can sort and filter.");
    return tip;
  }

  ignoreEvent(): boolean {
    return false;
  }
}
