"use strict";
/**
 * A CSV embedded in a note (`![[data/x.csv]]`): which file it names, and the
 * first rows of it that every surface shows in its place.
 *
 * Shared by the gateway, which describes an embedded table in `read_note`'s
 * header (`apps/mcp/src/notes/tableEmbeds.js`), and the app's editor, which
 * draws one inline (`apps/mobile/features/console/files/csvEmbed/`), so an
 * agent and a person are told the same file and the same first rows.
 *
 * Pure: text in, text out. Whether the reader may see the file is the
 * caller's question, asked before any of this runs.
 */

const { isSheetPath, parseSheet, isCommentsColumn, cellText } = require("./sheetCsv.cjs");

/** The rows an embed shows in place of the file. The rest are one "Open full table" away. */
const CSV_EMBED_ROWS = 20;

/** A markdown table longer than this gets the app editor's "move this to a CSV" tip. */
const LONG_TABLE_ROWS = 10;

/**
 * The workspace path an embed target names, or `null` when it is not a CSV
 * this can resolve.
 *
 * `data/x.csv` is rooted at the workspace (as Obsidian writes a path with a
 * folder in it), `./x.csv` and `../x.csv` are relative to the note's folder,
 * and a bare `x.csv` is looked for beside the note. A target that climbs out
 * of the workspace, or names a web address, resolves to nothing.
 */
function csvEmbedPath(target, fromPath) {
  if (typeof target !== "string") return null;
  let file = target.trim().split("#")[0].split("|")[0].trim();
  if (file === "" || /^[a-z][a-z0-9+.-]*:/i.test(file)) return null;
  try {
    file = decodeURIComponent(file);
  } catch {
    // Written with a literal `%`: taken as it is.
  }
  if (!isSheetPath(file)) return null;
  const from = typeof fromPath === "string" ? fromPath : "";
  const folder = from.includes("/") ? from.slice(0, from.lastIndexOf("/")).split("/") : [];
  const relative = file.startsWith("./") || file.startsWith("../") || !file.includes("/");
  const segments = [];
  for (const part of [...(relative ? folder : []), ...file.replace(/^\/+/, "").split("/")]) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(part);
  }
  return segments.length === 0 ? null : segments.join("/");
}

/**
 * The first `limit` rows of a CSV, as plain strings, and how many rows it has.
 *
 * Columns are named as the sheet names them (`amount:usd` is `amount`, with
 * its type in `types`), and a
 * sheet's cell-comments column is left out, as the sheet view leaves it out.
 * `problem` is set, and nothing else is, when the file is too large to read.
 */
function csvPreview(text, limit = CSV_EMBED_ROWS) {
  const sheet = parseSheet(text);
  if (sheet.tooLarge) {
    return { columns: [], types: [], rows: [], rowCount: 0, problem: sheet.errors[0]?.message ?? "too large to preview" };
  }
  const shown = sheet.columns.filter((column) => !isCommentsColumn(column));
  const columns = shown.map((column) => column.name);
  const types = shown.map((column) => column.type);
  const rows = sheet.rows.slice(0, Math.max(0, limit)).map((row) => columns.map((name) => cellText(row[name])));
  return { columns, types, rows, rowCount: sheet.rows.length, problem: null };
}

module.exports = { CSV_EMBED_ROWS, LONG_TABLE_ROWS, csvEmbedPath, csvPreview };
