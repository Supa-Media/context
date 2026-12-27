/**
 * One hourly run of the bots' server source (Seyi, 2026-12-27; docs/decisions/app-and-console/server-boxes.md, "Whether
 * it is up is looked at every five minutes"): how many minutes of each Eastern day the server a workspace's bots work on
 * was looked at, and how many of them it could take work, from the workspace's own object (`workspaceStore/serverWatch.js`)
 * into `server-days.csv` in a source folder (`source: server`). The uptime metric reads that sheet.
 *
 * `turns` and `answered`, how many of the bots' own turns were answered that day, are not Context's to count. Whoever
 * keeps the sheet writes them, and a run never changes them.
 *
 * Every run asks again who armed it and what its about.md says, as each source does.
 */

import { frontMatterFields } from "./about.js";
import { mergeSynced } from "./keep.js";
import { sourceFolderOf } from "./run.js";
import { armerReader, failed, noteAndDataFolder, noteText, openStoreFor, readSheet, sheetRowAt, stopped, writeOver } from "./runParts.js";

const FILE = "server-days.csv";
const HAND = ["turns", "answered"];
const COLUMNS = [
  { name: "day", type: "date" },
  { name: "turns", type: "number" },
  { name: "answered", type: "number" },
  { name: "minutes", type: "number" },
  { name: "up", type: "number" },
];

/** Whether the about.md says this is the bots' server source. */
export function isServerAbout(text) {
  return String(frontMatterFields(text).source ?? "").trim().toLowerCase() === "server";
}

/** Run the source. `deps` as `runMailSource`'s: `{env, client, workspaceId, source: {noteId, armedBy}, now?, openStore?}`. */
export async function runServerSource(deps) {
  const { client, workspaceId, source } = deps;
  const now = typeof deps.now === "function" ? deps.now() : Date.now();

  const armer = await armerReader(client, source.armedBy);
  if (armer.result) return armer.result;
  const { reader } = armer;
  const found = await noteAndDataFolder(client, reader, source.noteId, "its about.md");
  if (found.result) return found.result;
  const folder = sourceFolderOf(found.path, found.dataFolder);
  if (folder === null) return stopped("Stopped: its about.md is no longer in a source folder of the Data folder.");
  const about = await noteText(client, reader, found.path, "its about.md");
  if (about.result) return about.result;
  if (!isServerAbout(about.text)) return stopped("Stopped: its about.md no longer says source: server.");
  const path = `${folder}/${FILE}`;
  const row = await sheetRowAt(client, reader, path, `Make it with the columns ${COLUMNS.map(({ name }) => name).join(", ")}.`);
  if (row.result) return row.result;

  let answer;
  try {
    answer = await client.machines.uptime();
  } catch {
    answer = null;
  }
  if (answer?.ok !== true) return failed("Context couldn't read how the server has been just now; it will try again within the hour.");

  const opened = await openStoreFor(deps, workspaceId, source.armedBy);
  if (opened.result) return opened.result;
  const sheet = await readSheet(opened.store, row.row.key, path);
  if (sheet.result) return sheet.result;
  const incoming = answer.days.map(({ day, minutes, up }) => ({ day, minutes: String(minutes), up: String(up) }));
  const merged = mergeSynced({ path, sheet: sheet.sheet.columns.length > 0 ? sheet.sheet : null, columns: COLUMNS, incoming, key: "day", dateColumn: "day", now, handColumns: HAND });
  if (!merged.ok) return failed(`Nothing was written: ${merged.refused}.`);
  if (merged.text !== sheet.text) {
    const wrote = await writeOver({ store: opened.store, client, workspaceId, armedBy: source.armedBy, path, key: row.row.key, current: sheet.current, next: merged.text, now, details: { rows: merged.rows, added: merged.added, changed: merged.changed, from: "the bots' server" } });
    if (wrote !== null) return wrote.result;
  }
  return { outcome: "ok", rows: merged.rows, path };
}
