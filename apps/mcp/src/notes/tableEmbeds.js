/**
 * The CSVs a note embeds (`![[data/x.csv]]`), described in `read_note`'s header.
 *
 * A note that embeds a table shows the first rows of it in the app. An agent
 * reading the same note gets the same: for each embedded CSV, its path, how
 * many rows it has, its header and its first rows (`CSV_EMBED_ROWS`), as
 * header lines, never in the body — the body stays byte-identical to the file
 * for the reason `drawingEmbedLine` gives (a client writes back what it read).
 *
 * **An embed this reader may not open is a gap, never a quote.** The note may
 * be shared more widely than the table it embeds: a team note embedding a
 * private CSV must not hand a team reader the private rows. `canSee` is asked
 * of the CSV's own path, as `read_note` asks it, and a CSV the reader may not
 * see is named in the same words as one that is not there
 * (`embed not read: data/x.csv`), at the same cost (one lookup, no body read),
 * so the gap tells nobody which of the two it is.
 *
 * Fetching the CSV itself is unchanged: `read_note` on `data/x.csv` returns
 * its rows as it always has.
 */

import { canSee } from "../privacy/engine.js";
import { parseLinks } from "../links.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { probeWithLegacyFallback } from "./storage.js";
import { openStoredNote } from "./sealing.js";
import { isSheetPath } from "../sheets/csv.js";
import { noteFileKind } from "../../../../packages/shared/src/noteFiles.cjs";
import { CSV_EMBED_ROWS, csvEmbedPath, csvPreview } from "../../../../packages/shared/src/csvEmbeds.cjs";

/** The most embedded tables one read describes; any past it are named as gaps, so a note cannot fan one read out. */
export const MAX_TABLE_EMBEDS = 5;

/** The CSV embeds in `text`, as written, in order and once each. Code spans and fences are not embeds (`parseLinks`). */
export function csvEmbedTargets(text) {
  if (!/\.csv/i.test(text)) return [];
  const seen = new Set();
  for (const link of parseLinks(text)) {
    if (!link.embed) continue;
    const target = link.target.trim().split("#")[0];
    // A sheet attached to a message is not a table of the note's: it opens as a file (`notes/noteFiles.js`).
    if (isSheetPath(target) && noteFileKind(target) === null) seen.add(target);
  }
  return [...seen];
}

/** One cell on one header line: no line breaks, so a cell can never start a header key or end the header block. */
function cellOnOneLine(value) {
  const flat = String(value).replace(/[\r\n]+/g, " ");
  return /[",]/.test(flat) ? `"${flat.replace(/"/g, '""')}"` : flat;
}

/** The header lines for one table this reader may open. */
function describeTable(path, text) {
  const preview = csvPreview(text, CSV_EMBED_ROWS);
  if (preview.problem !== null) return `\nembedded table: ${path} (${preview.problem}; read it with read_note)`;
  const count = `${preview.rowCount} row${preview.rowCount === 1 ? "" : "s"}`;
  const shown = preview.rowCount > preview.rows.length ? `; first ${preview.rows.length} below, read the rest with read_note` : "";
  const lines = [`\nembedded table: ${path} (${count}${shown})`];
  // Indented, so every row is visibly part of this entry and none is blank: a blank line would end the header.
  lines.push(`  ${preview.columns.map(cellOnOneLine).join(",")}`);
  for (const row of preview.rows) lines.push(`  ${row.map(cellOnOneLine).join(",")}`);
  return lines.join("\n");
}

/** The gap a table becomes when it is not read, in the same words whatever the reason. */
const gap = (target) => `\nembed not read: ${target}`;

/**
 * The header lines for every CSV `text` embeds, read through `view` (the
 * read's lookup over `store`) for a reader at `scope`. `fromPath` is the
 * note's own path, for relative targets.
 */
export async function tableEmbedLines({ store, view = store, fromPath, text, scope, rules, overrides }) {
  const targets = csvEmbedTargets(text);
  if (targets.length === 0) return "";
  const parts = await Promise.all(
    targets.map(async (target, index) => {
      const path = csvEmbedPath(target, fromPath);
      if (path === null || index >= MAX_TABLE_EMBEDS) return gap(target);
      if (!canSee(path, scope, rules, overrides)) {
        // Asked anyway, so a held-back table costs what a missing one does.
        await probeWithLegacyFallback(view, path).catch(() => null);
        return gap(target);
      }
      const obj = await getWithLegacyFallback(view, path).catch(() => null);
      if (!obj) return gap(target);
      const opened = await openStoredNote(store, await obj.text()).catch(() => ({ ok: false }));
      if (!opened.ok) return gap(target);
      return describeTable(path, opened.text);
    }),
  );
  return parts.join("");
}
