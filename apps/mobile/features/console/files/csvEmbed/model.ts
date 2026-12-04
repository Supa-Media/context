/**
 * A CSV embedded in a note: which lines are drawn as a table, and where the
 * table's rows come from.
 *
 * `![[data/x.csv]]` on a line of its own is drawn as the first rows of that
 * file (`./widget.ts`), with "Open full table" to the sheet view. Everything
 * the editor decides about it is here and pure, so `__tests__/csvEmbed.test.ts`
 * holds it without a browser: which lines count, that one inside code does
 * not, that half-typed markup is left as text, and that the caret on the line
 * gives the Markdown back (the reveal rule, as a `list` fence follows it).
 *
 * The file is read through the list host (`ListHostContext.readBody`), the
 * same source a folder list reads: this viewer's copy at their clearance, or
 * the server, which applies the same clearance. A surface with no such reader
 * draws nothing and leaves the embed as the text it is.
 *
 * Which file a target names, and the first rows shown, are
 * `packages/shared/src/csvEmbeds.cjs`, shared with the gateway, so an agent
 * reading the note is told the same file and the same rows.
 */

import type { EditorState } from "@codemirror/state";

import { csvEmbedPath } from "../../../../../../packages/shared/src/csvEmbeds.cjs";
import { isSheetPath } from "../../../../../mcp/src/sheets/csv.js";
import { parseImageLine } from "../imageLine";
import { inCode } from "../imageBlock/model";
import { listHost } from "../listBlock/model";
import { revealSelection } from "../livePreview/engagement";
import { selectionTouches } from "../livePreview/reveal";

export { CSV_EMBED_ROWS, LONG_TABLE_ROWS } from "../../../../../../packages/shared/src/csvEmbeds.cjs";

/** Does this embed target name a CSV? Such a line is a table, never an image row (`imageRows` agrees). */
export function isCsvTarget(target: string): boolean {
  return isSheetPath(target.trim().split("#")[0]);
}

/** One drawn table: the line it replaces, the target as written, and the file it resolves to. */
export interface CsvEmbedRow {
  from: number;
  to: number;
  /** As the note writes it, for the gap's words: "Embed not found: data/x.csv". */
  target: string;
  /** The workspace path it resolves to, or `null` when it resolves to nothing (and is drawn as a gap). */
  path: string | null;
}

/**
 * The lines to draw as tables: a line that is one CSV embed and nothing else,
 * outside code, outside the frontmatter, with the selection elsewhere, and
 * only where the host can read a file.
 *
 * One embed per line, because a table is a block: two CSVs on one line, or a
 * CSV beside an image, stay as text rather than being drawn as something the
 * line does not say. The grammar is `parseImageLine`'s, so an embed only
 * counts once its `]]` is typed — an unclosed `![[data/x.csv` is text and
 * cannot reach past its own line.
 */
export function csvEmbedRows(state: EditorState, frontEnd = 0): CsvEmbedRow[] {
  const host = state.facet(listHost)?.current;
  if (host == null || host.readBody === undefined) return [];
  const selection = revealSelection(state);
  const rows: CsvEmbedRow[] = [];
  for (let pos = frontEnd; pos <= state.doc.length; ) {
    const line = state.doc.lineAt(pos);
    pos = line.to + 1;
    if (!line.text.includes("![") || !/\.csv/i.test(line.text)) continue;
    const parsed = parseImageLine(line.text);
    if (parsed === null || parsed.images.length !== 1) continue;
    const [embed] = parsed.images;
    if (!isCsvTarget(embed.target)) continue;
    if (inCode(state, line.from + 1)) continue;
    if (selectionTouches({ from: line.from, to: line.to }, selection)) continue;
    rows.push({
      from: line.from,
      to: line.to,
      target: embed.target,
      path: csvEmbedPath(embed.target, host.selfPath ?? ""),
    });
  }
  return rows;
}

/* ------------------------------ reserved height ----------------------------- */

/**
 * The fixed parts of a drawn table, in px, as the ui-spec draws the sheet
 * grid: a 32px header, 34px rows, and the caption under the frame. A row with
 * a long cell wraps and grows, so this is the height of a table whose cells
 * each fit on one line: the floor a drawn table holds, never a cap.
 */
export const CSV_LAYOUT = { head: 32, row: 34, caption: 27, spacing: 12 } as const;

/**
 * The height a table takes for `rows` rows shown, frame and caption, so the
 * box can be that tall before the file arrives and the note under it does not
 * jump when it does.
 */
export function csvEmbedHeight(rows: number): number {
  // + 2 for the frame's border, top and bottom.
  return CSV_LAYOUT.head + rows * CSV_LAYOUT.row + 2 + CSV_LAYOUT.caption;
}

/** The caption's count: `N rows`, or `showing 20 of N rows` when cut (`20 of N` where narrow). */
export function csvCount(shown: number, total: number): { wide: string; narrow: string } {
  const all = `${total.toLocaleString("en-US")} row${total === 1 ? "" : "s"}`;
  if (shown >= total) return { wide: all, narrow: all };
  return { wide: `showing ${shown} of ${all}`, narrow: `${shown} of ${total.toLocaleString("en-US")}` };
}

/**
 * Is this column drawn right-aligned? A `number` or `usd` column, or an
 * untyped one whose every filled cell shown is a number, so a plain CSV's
 * figures line up as a typed sheet's do.
 */
export function isNumericColumn(type: string, values: readonly string[]): boolean {
  if (type === "number" || type === "usd") return true;
  if (type !== "text") return false;
  const filled = values.filter((value) => value.trim() !== "");
  return filled.length > 0 && filled.every((value) => /^[-+]?[$€£]?\s?[\d,]*\.?\d+%?$/.test(value.trim()));
}

/** Why a table is drawn as a gap rather than as its rows. */
export type CsvGap = "missing" | "encrypted" | "unreadable" | "empty";

/** The text a gap says, naming the embed as the note writes it. */
export function csvGapText(kind: CsvGap, target: string): string {
  if (kind === "encrypted") return `Embed not shown: ${target} is encrypted`;
  if (kind === "unreadable") return `Embed not shown: ${target} could not be read`;
  if (kind === "empty") return `Embed is empty: ${target}`;
  return `Embed not found: ${target}`;
}
