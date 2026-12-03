/**
 * The tip under a long Markdown table: `<N> rows. Move this to a CSV and embed it.`
 *
 * A Markdown table over `LONG_TABLE_ROWS` rows is hard to read on a phone and
 * hard to edit anywhere; a CSV gets the sheet view and is drawn in the note
 * as its first rows. The tip says so, **in the app's editor only** — to the
 * person who can act on it, while they are writing. It is never a warning on
 * save: the gateway accepts a long table like any other Markdown, and the
 * table keeps working unchanged whether or not anyone follows the tip.
 *
 * Drawn per the doc-collaboration ui-spec in the hint blue, with a ×
 * that hides it for that table for the rest of the session. A table is known
 * by its header row, which survives rows being added under it.
 */

import { WidgetType, type EditorView } from "@codemirror/view";

import { icon } from "./icons";
import { LONG_TABLE_ROWS } from "./model";

/** Tables whose tip was dismissed this session, by `tableTipKey`. */
const dismissed = new Set<string>();

/** Which table a tip is for: its header row, as written. */
export function tableTipKey(source: string): string {
  return source.slice(0, source.indexOf("\n") === -1 ? undefined : source.indexOf("\n")).trim();
}

/** Whether a table of `rows` body rows gets the tip, for a person who can edit the note, unless it was dismissed. */
export function wantsTableTip(rows: number, canEdit: boolean, key = ""): boolean {
  return canEdit && rows > LONG_TABLE_ROWS && !dismissed.has(key);
}

/** Hide the tip for this table until the app is reloaded. */
export function dismissTableTip(key: string): void {
  dismissed.add(key);
}

export class TableTipWidget extends WidgetType {
  constructor(
    private readonly rows: number,
    private readonly key: string,
  ) {
    super();
  }

  eq(other: TableTipWidget): boolean {
    return other.rows === this.rows && other.key === this.key;
  }

  toDOM(view: EditorView): HTMLElement {
    const tip = document.createElement("div");
    tip.className = "cm-lp-table-tip";
    const line = document.createElement("div");
    line.className = "cm-lp-table-tip-line";
    const words = document.createElement("span");
    words.textContent = `${this.rows} rows. Move this to a CSV and embed it.`;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "cm-lp-table-tip-x";
    close.setAttribute("aria-label", "Dismiss");
    close.append(icon("x"));
    close.addEventListener("mousedown", (event) => event.preventDefault());
    close.addEventListener("click", (event) => {
      event.preventDefault();
      dismissTableTip(this.key);
      // Nothing in the document changed; the decorations rebuild on a selection, as a list redraw does, and leave the tip out.
      view.dispatch({ selection: view.state.selection });
    });
    line.append(icon("table"), words, close);
    tip.append(line);
    return tip;
  }

  ignoreEvent(event: Event): boolean {
    return (event.target as Element | null)?.closest?.(".cm-lp-table-tip-x") != null;
  }
}
