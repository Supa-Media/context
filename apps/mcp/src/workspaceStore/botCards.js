/**
 * The bots' cards as a table, copied from their notes (SUPA-476; Dev2, 2026-12-26: "make sure that editing the note also
 * edits the table atomically"). A card is found by where its note sits, so finding them walked every file under the bots
 * folder, their mail included: about 14,000 rows in the busiest workspace, for a report of what a bot spent.
 *
 * - `ws_bot_cards`: a row a card, its path and front matter as written, in the order the directory lists them.
 * - `ws_bot_card_notes`: the storage key of every note that is a card or could become one by an edit.
 * - `ws_bot_card_state`: whether one changed since (`stale`), which build the rows are, and the Areas folder they were
 *   read for.
 *
 * The notes stay the source of truth, and it cannot fall behind unseen, both as `organization/object/orgTables.js`: triggers on the notes'
 * rows and text set `stale` in the same statement as the change, a save writes the rows again before it ends
 * (`botCardsSaved`), and a read that finds the mark does so first.
 *
 * Every card is here whoever may see it, as `botDirectory.js` has always read them: nothing here is handed to a reader.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import { hasTable } from "./hasTable.js";

const { PEOPLE_FOLDER, botsHome, isBotCardPath, legacyBotsFolder } = areaRoutines;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

const TABLES = [
  "CREATE TABLE IF NOT EXISTS ws_bot_card_state (id INTEGER PRIMARY KEY CHECK (id = 1), stale INTEGER NOT NULL, version INTEGER NOT NULL, areas TEXT NOT NULL)",
  "INSERT OR IGNORE INTO ws_bot_card_state (id, stale, version, areas) VALUES (1, 1, 0, 'areas')",
  "CREATE TABLE IF NOT EXISTS ws_bot_card_notes (key TEXT PRIMARY KEY) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS ws_bot_cards (n INTEGER PRIMARY KEY, path TEXT NOT NULL, props TEXT NOT NULL)",
];
const MARK = "UPDATE ws_bot_card_state SET stale = 1 WHERE id = 1 AND stale = 0";

/** Whether a trigger's `row` is where a card can be: an `about.md` in a bots folder, or a note right in the people folder. */
const place = (row) => `(${row}.kind = 'file' AND (
  (substr(${row}.path, 1, 5) = 'bots/' AND substr(${row}.path, -9) = '/about.md')
  OR EXISTS (SELECT 1 FROM ws_bot_card_state WHERE
    (substr(${row}.path, 1, length(areas) + 6) = areas || '/bots/' AND substr(${row}.path, -9) = '/about.md')
    OR (substr(${row}.path, 1, length(areas) + 8) = areas || '/people/' AND instr(substr(${row}.path, length(areas) + 9), '/') = 0))))`;
const held = (key) => `EXISTS (SELECT 1 FROM ws_bot_card_notes WHERE key = ${key})`;
const changed = ["path", "gone", "kind", "note_id", "storage_key"];
const TRIGGERS = [
  `CREATE TRIGGER IF NOT EXISTS ws_bot_card_row_added AFTER INSERT ON ws_rows WHEN NEW.gone = 0 AND ${place("NEW")} BEGIN ${MARK}; END`,
  `CREATE TRIGGER IF NOT EXISTS ws_bot_card_row_changed AFTER UPDATE OF ${changed.join(", ")} ON ws_rows
    WHEN (${changed.map((column) => `OLD.${column} IS NOT NEW.${column}`).join(" OR ")}) AND ((OLD.gone = 0 AND ${place("OLD")}) OR (NEW.gone = 0 AND ${place("NEW")}))
    BEGIN ${MARK}; END`,
  `CREATE TRIGGER IF NOT EXISTS ws_bot_card_text_added AFTER INSERT ON objects WHEN ${held("NEW.key")} BEGIN ${MARK}; END`,
  `CREATE TRIGGER IF NOT EXISTS ws_bot_card_text_changed AFTER UPDATE OF etag, uploaded ON objects WHEN ${held("NEW.key")} BEGIN ${MARK}; END`,
  `CREATE TRIGGER IF NOT EXISTS ws_bot_card_text_gone AFTER DELETE ON objects WHEN ${held("OLD.key")} BEGIN ${MARK}; END`,
];

/** Each object's facts, and its cards as last read here with the build they are: the first read after an object starts builds again, so newer code never answers from rows an older one wrote. */
const sources = new WeakMap();

/** Make the table and its triggers, once an object. False where the notes' own tables aren't here. */
export function prepareBotCards(sql, facts) {
  if (sources.has(sql)) return true;
  if (!hasTable(sql, "ws_rows") || !hasTable(sql, "objects")) return false;
  for (const statement of [...TABLES, ...TRIGGERS]) sql.exec(statement);
  sources.set(sql, { facts, kept: null });
  return true;
}

/** Every row was replaced at once with no trigger to see one leave (`rows.js`): the cards are read again. */
export function botCardRowsReplaced(sql) {
  if (hasTable(sql, "ws_bot_card_state")) sql.exec(MARK);
}

const stateOf = (sql) => all(sql.exec("SELECT stale, version, areas FROM ws_bot_card_state WHERE id = 1"))[0] ?? { stale: 1, version: 0, areas: "" };

/** A note was saved, moved or deleted: where a card is read from it, the rows are written again now, in the same step. */
export function botCardsSaved(sql) {
  const source = sources.get(sql);
  if (source === undefined || Number(stateOf(sql).stale) === 0) return;
  const root = source.facts.jobs?.({}, null, () => true)?.jobs?.areas ?? null;
  if (root !== null) botCardNotes(sql, root);
}

/** Every bot's card, `[{path, props}]`, for the Areas folder `root`: from the rows while they are current, or read from the notes and written first. */
export function botCardNotes(sql, root) {
  const source = sources.get(sql);
  const { stale, version, areas } = stateOf(sql);
  const last = source.kept;
  if (Number(stale) === 0 && areas === root && last !== null) {
    if (last.version !== Number(version)) source.kept = { version: Number(version), notes: fromTable(sql) };
    return source.kept.notes;
  }
  const { notes, keys } = fromNotes(sql, source.facts, root);
  sql.exec("DELETE FROM ws_bot_cards");
  sql.exec("DELETE FROM ws_bot_card_notes");
  for (const key of keys) sql.exec("INSERT OR IGNORE INTO ws_bot_card_notes (key) VALUES (?)", key);
  notes.forEach(({ path, props }, n) => sql.exec("INSERT INTO ws_bot_cards (n, path, props) VALUES (?, ?, ?)", n, path, JSON.stringify(props)));
  // Last, so rows cut short by a throw are still marked.
  sql.exec("UPDATE ws_bot_card_state SET stale = 0, version = ?, areas = ? WHERE id = 1", Number(version) + 1, root);
  source.kept = { version: Number(version) + 1, notes };
  return notes;
}

// full-scan-ok: every card is what is asked for, and the table holds nothing else.
const fromTable = (sql) => all(sql.exec("SELECT path, props FROM ws_bot_cards ORDER BY n")).map(({ path, props }) => ({ path, props: JSON.parse(props) }));

/** An `about.md`, in the words of `ws_rows_abouts` (`rows.js` `IS_ABOUT`), which only a query that says the same can use. */
const IS_ABOUT = "substr(path, -9) = '/about.md'";
const KEY = "COALESCE(storage_key, 'notes/' || note_id || '.md')";
const isBot = (properties) => (typeof properties?.bot === "string" && properties.bot.trim() !== "") || properties?.kind === "agent";
/** Cards read at most: a workspace with more is read up to here. */
const MAX_CARDS = 500;

/** The cards as their notes are now, and the key of every note one could be in. */
function fromNotes(sql, facts, root) {
  const abouts = (folder) =>
    all(sql.exec(`SELECT path, ${KEY} AS key FROM ws_rows INDEXED BY ws_rows_abouts WHERE gone = 0 AND kind = 'file' AND ${IS_ABOUT} AND path > ? || '/' AND path < ? || '0' ORDER BY path`, folder, folder)).filter(({ path }) => isBotCardPath(path, root));
  const people = `${root}/${PEOPLE_FOLDER}`;
  const persons = all(sql.exec(`SELECT path, ${KEY} AS key FROM ws_rows INDEXED BY ws_rows_live_files WHERE gone = 0 AND kind = 'file' AND path > ? || '/' AND path < ? || '0' AND instr(substr(path, length(?) + 2), '/') = 0 ORDER BY path`, people, people, people));
  const found = [...new Set([botsHome(root), legacyBotsFolder(root)])].flatMap(abouts).concat(persons);
  return { notes: cardsRead(facts, found.map(({ path }) => path)), keys: found.map(({ key }) => key).filter((key) => typeof key === "string") };
}

/** The bots' cards among `paths`, with their front matter as it is now: a person's note or a sealed one is left out. */
export function cardsRead(facts, paths) {
  const asked = [...new Set(paths)].slice(0, MAX_CARDS);
  const notes = [];
  for (const each of asked.length === 0 ? [] : facts.props({ paths: asked }, () => true).props ?? []) {
    if (each.sealed) continue;
    let properties;
    try {
      properties = JSON.parse(each.props ?? "null")?.properties ?? null;
    } catch {
      properties = null;
    }
    if (isBot(properties)) notes.push({ path: each.path, props: properties });
  }
  return notes;
}
