/**
 * One hourly run of the bots' server source (Seyi, 2026-12-27; docs/decisions/app-and-console/server-boxes.md, "Whether
 * it is up is looked at every five minutes"): how many minutes of each Eastern day the server a workspace's bots work on
 * was looked at, and how many of them it could take work, from the workspace's own object (`workspaceStore/serverWatch.js`)
 * into `server-days.csv` in a source folder (`source: server`). The uptime metric reads that sheet.
 *
 * `turns` and `answered`, how many of the bots' own turns were answered that day, are not Context's to count. Whoever
 * keeps the sheet writes them, and a run never changes them.
 *
 * Then what each project's bot runs used each day (`workspaceStore/projectUse.js`) into `project-days.csv` beside it, for a
 * workspace that made that sheet. It names only projects the whole team can see; any other has its id and no name.
 *
 * Every run asks again who armed it and what its about.md says, as each source does.
 */

import { frontMatterFields } from "./about.js";
import { withoutTextExtension } from "../../../../../packages/shared/src/fileKinds.cjs";
import { UNNUMBERED } from "../../workspaceStore/projectUse.js";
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

const PROJECT_FILE = "project-days.csv";
const PROJECT_COLUMNS = [
  { name: "row", type: "text" },
  { name: "day", type: "date" },
  { name: "id", type: "text" },
  { name: "project", type: "text" },
  { name: "part", type: "text" },
  ...["runs", "answers", "new_tokens", "cached_tokens", "output_tokens", "list_usd"].map((name) => ({ name, type: "number" })),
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
  const unwritten = await writeProjects({ deps, client, reader, folder, store: opened.store, now });
  // The server's own sheet is written by now, so what went wrong with the other is only part of the run.
  return unwritten === null ? { outcome: "ok", rows: merged.rows, path } : { outcome: "partial", rows: merged.rows, path, said: `${FILE} is up to date, but ${PROJECT_FILE} isn't. ${unwritten.said}` };
}

/** The name a row has when it has no project's: one the whole team can't see, a folder with no id, and no project at all. */
const [NOT_LISTED, NO_ID, NONE] = ["not listed", "no id", "none"];

/** Every project a plain member of the team sees: its folder's name by its id. Null when it can't be read. */
async function teamProjects(client, reader) {
  // `seatRun` is read as a plain member (`members.js` `judgedReader`): none of the armer's own groups or an owner's reach.
  const answer = await client.facts({ ask: "projectList", index: "serve", sheets: false, ...reader, scope: "team", seatRun: true }).catch(() => null);
  if (answer?.served !== true || answer.behind === true || !Array.isArray(answer.projects)) return null;
  return new Map(answer.projects.map(({ path, id }) => [id, path.endsWith("/about.md") ? path.split("/").at(-2) : withoutTextExtension(path.split("/").at(-1))]));
}

/** One day's counts as the sheet has them. A row is known by the project's id, so it stays one row whatever its folder is called. */
function projectRow({ day, project, part, ...each }, names) {
  const known = project !== "" && project !== UNNUMBERED;
  const name = known ? (names.get(project) ?? NOT_LISTED) : project === "" ? NONE : NO_ID;
  return {
    row: `${day} ${known ? project : name} ${part}`, day, id: known ? project : "", project: name, part, runs: String(each.runs), answers: String(each.answers),
    new_tokens: String(each.fresh), cached_tokens: String(each.cached), output_tokens: String(each.output), list_usd: String(each.usd),
  };
}

/** The projects' sheet, where there is one: null when it is written or not there, or why it was not. */
async function writeProjects({ deps, client, reader, folder, store, now }) {
  const path = `${folder}/${PROJECT_FILE}`;
  const row = await sheetRowAt(client, reader, path, "");
  if (row.missing) return null;
  if (row.result) return row.result;
  const answer = await client.machines.projectDays().catch(() => null);
  if (answer?.ok !== true) return failed("Context couldn't read what each project used just now; it will try again within the hour.");
  const sheet = await readSheet(store, row.row.key, path);
  if (sheet.result) return sheet.result;
  const names = await teamProjects(client, reader);
  if (names === null) return failed("Context couldn't read this workspace's projects just now; it will try again within the hour.");
  const incoming = answer.days.map((each) => projectRow(each, names));
  // Older rows are named anew too: a project renamed since goes by its new name, and one hidden since by none.
  const held = sheet.sheet.columns.length > 0 ? { ...sheet.sheet, rows: sheet.sheet.rows.map((each) => (each.id ? { ...each, project: names.get(each.id) ?? NOT_LISTED } : each)) } : null;
  const merged = mergeSynced({ path, sheet: held, columns: PROJECT_COLUMNS, incoming, key: "row", dateColumn: "day", now });
  if (!merged.ok) return failed(`Nothing was written: ${merged.refused}.`);
  if (merged.text === sheet.text) return null;
  const wrote = await writeOver({ store, client, workspaceId: deps.workspaceId, armedBy: deps.source.armedBy, path, key: row.row.key, current: sheet.current, next: merged.text, now, details: { rows: merged.rows, added: merged.added, changed: merged.changed, from: "the bots' server" } });
  return wrote === null ? null : wrote.result;
}
