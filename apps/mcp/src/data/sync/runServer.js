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
 * workspace that made that sheet. Helpers' rows are what a project cost; a bot's own turns have a row for the bot. It names
 * only the projects and bots the whole team can see; any other has its id and no name.
 *
 * Every run asks again who armed it and what its about.md says, as each source does.
 */

import { frontMatterFields } from "./about.js";
import { withoutTextExtension } from "../../../../../packages/shared/src/fileKinds.cjs";
import { BOT, UNNUMBERED } from "../../workspaceStore/projectUse.js";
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

const CACHE_FILE = "cache-hours.csv";
const CACHE_COLUMNS = [
  { name: "hour", type: "date" },
  { name: "new_tokens", type: "number" },
  { name: "cached_tokens", type: "number" },
];

const PROJECT_FILE = "project-days.csv";
const PROJECT_COLUMNS = [
  { name: "row", type: "text" },
  { name: "day", type: "date" },
  { name: "id", type: "text" },
  { name: "project", type: "text" },
  { name: "part", type: "text" },
  { name: "bot", type: "text" },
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
  const context = { deps, client, reader, folder, store: opened.store, now };
  const projects = await writeProjects(context);
  const cache = await writeCache(context);
  const issues = [projects && PROJECT_FILE + ": " + projects.said, cache && CACHE_FILE + ": " + cache.said].filter(Boolean);
  return issues.length === 0 ? { outcome: "ok", rows: merged.rows, path } : { outcome: "partial", rows: merged.rows, path, said: FILE + " is up to date, but " + issues.join(" ") };
}

/** The name a row has when it has no project's: one the whole team can't see, a folder with no id, and no project at all. */
const [NOT_LISTED, NO_ID, NONE] = ["not listed", "no id", "none"];

/** What a note is known by: its folder for an about.md, else its file. */
const folderName = (path) => (path.endsWith("/about.md") ? path.split("/").at(-2) : withoutTextExtension(path.split("/").at(-1)));

/** Every project a plain member of the team sees: its folder's name by its id. Null when it can't be read. */
async function teamProjects(client, reader) {
  // `seatRun` is read as a plain member (`members.js` `judgedReader`): none of the armer's own groups or an owner's reach.
  const answer = await client.facts({ ask: "projectList", index: "serve", sheets: false, ...reader, scope: "team", seatRun: true }).catch(() => null);
  if (answer?.served !== true || answer.behind === true || !Array.isArray(answer.projects)) return null;
  return new Map(answer.projects.map(({ path, id }) => [id, folderName(path)]));
}

/** The bots with these card ids that a plain member of the team sees: a card's folder, or its file's name, by its id. Null when it can't be read. */
async function teamBots(client, reader, ids) {
  if (ids.length === 0) return new Map();
  const answer = await client.rows.resolve({ noteIds: ids, ...reader, scope: "team", seatRun: true }).catch(() => null);
  if (answer === null || answer.behind === true || !Array.isArray(answer.rows)) return null;
  return new Map(answer.rows.flatMap((row, at) => (row?.found === true ? [[ids[at], folderName(row.path)]] : [])));
}

/** One day's counts as the sheet has them. A row is known by the project's id, or the bot's, so it stays one row whatever it is called. */
function projectRow({ day, project, part, ...each }, names, bots) {
  const bot = project.startsWith(BOT) ? project.slice(BOT.length) : "";
  const known = bot === "" && project !== "" && project !== UNNUMBERED;
  const name = known ? (names.get(project) ?? NOT_LISTED) : project === UNNUMBERED ? NO_ID : NONE;
  return {
    row: `${day} ${known || bot !== "" ? project : name} ${part}`, day, id: known ? project : "", project: name, part, bot: bot === "" ? "" : (bots.get(bot) ?? NOT_LISTED), runs: String(each.runs), answers: String(each.answers),
    new_tokens: String(each.fresh), cached_tokens: String(each.cached), output_tokens: String(each.output), list_usd: String(each.usd),
  };
}

/** The bot's card id, which the `row` of its turns has after the day; null for any other row. */
const botIn = ({ row }) => {
  const of = String(row).split(" ")[1] ?? "";
  return of.startsWith(BOT) ? of.slice(BOT.length) : null;
};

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
  const older = sheet.sheet.rows ?? [];
  const bots = await teamBots(client, reader, [...new Set([...answer.days.filter(({ project }) => project.startsWith(BOT)).map(({ project }) => project.slice(BOT.length)), ...older.map(botIn).filter(Boolean)])]);
  if (bots === null) return failed("Context couldn't read this workspace's bots just now; it will try again within the hour.");
  const incoming = answer.days.map((each) => projectRow(each, names, bots));
  // Older rows are named anew too: a project or a bot renamed since goes by its new name, and one hidden since by none.
  const held = sheet.sheet.columns.length > 0 ? { ...sheet.sheet, rows: older.map((each) => (each.id ? { ...each, project: names.get(each.id) ?? NOT_LISTED } : botIn(each) ? { ...each, bot: bots.get(botIn(each)) ?? NOT_LISTED } : each)) } : null;
  const merged = mergeSynced({ path, sheet: held, columns: PROJECT_COLUMNS, addedColumns: ["bot"], incoming, key: "row", dateColumn: "day", now });
  if (!merged.ok) return failed(`Nothing was written: ${merged.refused}.`);
  if (merged.text === sheet.text) return null;
  const wrote = await writeOver({ store, client, workspaceId: deps.workspaceId, armedBy: deps.source.armedBy, path, key: row.row.key, current: sheet.current, next: merged.text, now, details: { rows: merged.rows, added: merged.added, changed: merged.changed, from: "the bots' server" } });
  return wrote === null ? null : wrote.result;
}

/** Only publish finished hours. Replaying a sync replaces the same UTC row even after a missed run. */
async function writeCache({ deps, client, reader, folder, store, now }) {
  const path = folder + "/" + CACHE_FILE;
  const row = await sheetRowAt(client, reader, path, "");
  if (row.missing) return null;
  if (row.result) return row.result;
  const answer = await client.machines.cacheHours().catch(() => null);
  if (!answer?.ok) return failed("The workspace did not answer the hourly request.");
  if (answer.hours === null) return failed("The workspace could not read its hourly counters.");
  if (!Array.isArray(answer.hours)) return failed("The workspace does not yet serve hourly counts.");
  const sheet = await readSheet(store, row.row.key, path);
  if (sheet.result) return sheet.result;
  const incoming = answer.hours.filter(({ hour }) => hour + 3600000 <= now).map(({ hour, fresh, cached }) => ({
    hour: new Date(hour).toISOString(), new_tokens: String(fresh), cached_tokens: String(cached),
  }));
  const merged = mergeSynced({ path, sheet: sheet.sheet.columns.length ? sheet.sheet : null, columns: CACHE_COLUMNS, incoming, key: "hour", dateColumn: "hour", now });
  if (!merged.ok) return failed(merged.refused);
  if (merged.text === sheet.text) return null;
  const wrote = await writeOver({ store, client, workspaceId: deps.workspaceId, armedBy: deps.source.armedBy, path, key: row.row.key, current: sheet.current, next: merged.text, now, details: { rows: merged.rows, added: merged.added, changed: merged.changed, from: "the bots' server" } });
  return wrote === null ? null : wrote.result;
}
