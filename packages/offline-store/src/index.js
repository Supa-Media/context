import { FACT_STATEMENTS } from "./facts.js";
import { SEARCH_STATEMENTS } from "./search.js";

/** The folder a path is in, as "a/b/", and "" at the top: everything after the last "/" taken off. */
const FOLDER = (path) => `rtrim(${path}, replace(${path}, '/', ''))`;

/** A driver across a process boundary can allow just these statements, by name. */
export const STATEMENTS = Object.freeze({
  ...FACT_STATEMENTS,
  ...SEARCH_STATEMENTS,
  wal: "PRAGMA journal_mode = WAL",
  secureDelete: "PRAGMA secure_delete = ON",
  checkpoint: "PRAGMA wal_checkpoint(TRUNCATE)",
  createList: `CREATE TABLE IF NOT EXISTS list (
    scope TEXT NOT NULL, ws TEXT NOT NULL, meta TEXT NOT NULL,
    PRIMARY KEY(scope, ws)) WITHOUT ROWID`,
  createRow: `CREATE TABLE IF NOT EXISTS row (
    scope TEXT NOT NULL, ws TEXT NOT NULL, path TEXT NOT NULL, json TEXT NOT NULL,
    PRIMARY KEY(scope, ws, path)) WITHOUT ROWID`,
  // One folder's notes without reading any other's. Made over the rows already there.
  indexFolder: `CREATE INDEX IF NOT EXISTS row_folder ON row(scope, ws, ${FOLDER("path")}, path)`,
  createBody: `CREATE TABLE IF NOT EXISTS body (
    scope TEXT NOT NULL, ws TEXT NOT NULL, slot TEXT NOT NULL, path TEXT NOT NULL, text TEXT NOT NULL,
    PRIMARY KEY(scope, ws, slot, path)) WITHOUT ROWID`,

  // Assemble the list in SQLite. Only one string crosses the driver boundary.
  readIndex: `SELECT json_set(meta, '$.entries', json((
    SELECT json_group_array(json(r.json)) FROM row r WHERE r.scope = l.scope AND r.ws = l.ws
  ))) AS whole FROM list l WHERE scope = ? AND ws = ?`,
  // The list with the notes of the asked folders only. `beneath` is the first note of every folder that
  // holds one, and what it inherits: how a folder nothing names is known, and what its row says.
  readFolders: `SELECT json_set(meta, '$.entries', json((
    SELECT json_group_array(json(r.json)) FROM json_each(?) asked CROSS JOIN row r INDEXED BY row_folder
      WHERE r.scope = l.scope AND r.ws = l.ws AND ${FOLDER("r.path")} = asked.value
  )), '$.beneath', json((
    SELECT json_group_array(json_array(path, json_extract(first.json, '$.inherited'))) FROM (
      SELECT MIN(path) AS path FROM row WHERE scope = l.scope AND ws = l.ws GROUP BY ${FOLDER("path")}
    ) JOIN row first USING (path) WHERE first.scope = l.scope AND first.ws = l.ws
  ))) AS whole FROM list l WHERE scope = ? AND ws = ?`,
  readNames: `SELECT json_object('paths', json((
    SELECT json_group_array(r.path) FROM row r WHERE r.scope = l.scope AND r.ws = l.ws
  )), 'folders', json_extract(meta, '$.folders'), 'listedAt',
    CASE WHEN json_extract(meta, '$.listedComplete') THEN json_extract(meta, '$.listedAt') END) AS names FROM list l WHERE scope = ? AND ws = ?`,
  listed: "SELECT 1 FROM list WHERE scope = ? AND ws = ?",
  updateList: "UPDATE list SET meta = ? WHERE scope = ? AND ws = ? AND meta <> ?",
  putList: `INSERT INTO list(scope, ws, meta) VALUES (?, ?, ?)
    ON CONFLICT(scope, ws) DO UPDATE SET meta = excluded.meta WHERE list.meta <> excluded.meta`,
  // Joining the list also refuses orphan rows if the list was never started.
  putRows: `INSERT INTO row(scope, ws, path, json)
    SELECT l.scope, l.ws, json_extract(e.value, '$.path'), e.value
    FROM list l, json_each(?) e WHERE l.scope = ? AND l.ws = ?
    ON CONFLICT(scope, ws, path) DO UPDATE SET json = excluded.json WHERE row.json <> excluded.json`,
  removeRows: `DELETE FROM row WHERE scope = ? AND ws = ?
    AND EXISTS (SELECT 1 FROM list l WHERE l.scope = row.scope AND l.ws = row.ws)
    AND path IN (SELECT value FROM json_each(?))`,
  pruneRows: `DELETE FROM row WHERE scope = ? AND ws = ?
    AND path NOT IN (SELECT json_extract(value, '$.path') FROM json_each(?))`,

  readBody: "SELECT text FROM body WHERE scope = ? AND ws = ? AND slot = ? AND path = ?",
  hasBody: "SELECT 1 FROM body WHERE scope = ? AND ws = ? AND slot = ? AND path = ?",
  putBody: "INSERT OR REPLACE INTO body(scope, ws, slot, path, text) VALUES (?, ?, ?, ?, ?)",
  removeBody: "DELETE FROM body WHERE scope = ? AND ws = ? AND slot = ? AND path = ? RETURNING 1",
  readNote: `SELECT r.json, b.text FROM row r
    JOIN list l USING (scope, ws)
    JOIN body b USING (scope, ws, path)
    WHERE r.scope IN (?, ?) AND r.ws = ? AND r.path = ? AND b.slot = ?
    ORDER BY r.scope = ? DESC`,
  roots: `SELECT scope, ws AS workspaceId FROM list
    UNION SELECT scope, ws FROM body`,
  forgetBodies: "DELETE FROM body WHERE ws = ?",
  forgetRows: "DELETE FROM row WHERE ws = ?",
  forgetLists: "DELETE FROM list WHERE ws = ?",
  clearBodies: "DELETE FROM body",
  clearRows: "DELETE FROM row",
  clearLists: "DELETE FROM list",
});

const sql = STATEMENTS;

/** A folder's notes are the paths from "a/b/" to before "a/b0", the character after "/". */
const range = (folder) => (folder === "" ? ["", "\u{10ffff}"] : [`${folder}/`, `${folder}0`]);

/** How many slashes a path may have to be `deep` folders below `folder`. */
const depth = (folder, deep) => (deep === undefined ? 1_000_000 : deep + (folder === "" ? 0 : folder.split("/").length));

/**
 * @param {import("./index.js").SqlDriver} driver
 * @param {() => void} [onDirty] Request a later tidy, outside the transaction.
 * @param {(error: unknown) => boolean} [isDamaged] Interpret driver-specific SQLite errors.
 */
export async function openSqlNotes(driver, onDirty, isDamaged) {
  const one = async (statement, params = []) => (await driver.run([[statement, params]]))[0];
  await one(sql.wal);
  await one(sql.secureDelete);
  await driver.run([[sql.createList, []], [sql.createRow, []], [sql.createBody, []]]);
  // A full disk can refuse it. Everything else still works, and a read by folder is then refused too.
  try {
    await one(sql.indexFolder);
  } catch (error) {
    if (isDamaged?.(error)) throw error;
  }
  let facts = true;
  // Together or not at all: a trigger with no table would refuse every later change.
  try {
    await driver.run([sql.createFact, sql.factRowGone, sql.factRowChanged, sql.factBodyGone, sql.adoptFacts, sql.dropLists].map((each) => [each, []]));
  } catch (error) {
    facts = false;
    if (isDamaged?.(error)) throw error;
  }

  let changes = 0;
  let cleaned = 0;
  function changed() {
    changes += 1;
    onDirty?.();
  }

  async function checkpoint() {
    const through = changes;
    // A busy reader can leave deleted words in the log even if the statement succeeded.
    const [result] = await one(sql.checkpoint);
    if (result?.busy !== 0) throw new Error("Could not truncate the notes log");
    cleaned = through;
  }

  // Finish a pending cleanup even if the app stopped before its timer fired.
  try {
    await checkpoint();
  } catch (error) {
    if (isDamaged?.(error) || error?.errcode === 11 || error?.errcode === 26) throw error;
    // A busy log does not prevent reads. Leave it pending for the next tidy.
    changes += 1;
  }
  return {
    kind: "files",
    wholeFirst: true,
    async tidy() {
      if (cleaned !== changes) await checkpoint();
    },
    async readIndex(scope, ws) {
      const [list] = await one(sql.readIndex, [scope, ws]);
      return list?.whole ?? null;
    },
    async readFolders(scope, ws, folders) {
      const asked = folders.map((folder) => (folder === "" ? "" : `${folder}/`));
      const [list] = await one(sql.readFolders, [JSON.stringify(asked), scope, ws]);
      return list?.whole ?? null;
    },
    async readNames(scope, ws) {
      const [list] = await one(sql.readNames, [scope, ws]);
      return list?.names ?? null;
    },
    async readNotes(scope, ws, ask) {
      const here = [scope, ws];
      const [statement, params] =
        "within" in ask ? [sql.notesWithin, [JSON.stringify(ask.within.map(({ folder, deep, fronts = [] }) => [...range(folder), depth(folder, deep), `/${fronts.join("/")}/`])), ...here]]
        : "at" in ask ? [sql.notesAt, [JSON.stringify(ask.at), ...here]]
        : "newest" in ask ? [sql.notesNewest, [...here, ...range(ask.folder ?? ""), ...(ask.without ? range(ask.without) : ["", ""]), ask.folder === undefined ? 0 : 1, ask.newest, ...here]]
        : "typed" in ask ? [sql.notesTyped, [ask.typed, JSON.stringify([ask.typed]), ...here]]
        : "unread" in ask ? [sql.notesUnread, [...here, ask.after ?? "", ask.unread, ...here]]
        : [sql.notesTagged, here];
      const [list] = await one(statement, params);
      return list?.found ?? null;
    },
    async searchNotes(scope, ws, words, after, limit) {
      const [list] = await one(sql.searchNotes, [JSON.stringify(words), scope, ws, after, limit, scope, ws]);
      return list?.answer ?? null;
    },
    async writeFacts(scope, ws, facts) {
      await one(sql.putFacts, [JSON.stringify(facts), scope, ws]);
    },
    async writeIndex(scope, ws, json) {
      const { entries, ...meta } = JSON.parse(json);
      if (!Array.isArray(entries)) throw new Error("Missing note entries");
      const rows = JSON.stringify(entries);
      await driver.run([
        [sql.putList, [scope, ws, JSON.stringify(meta)]],
        [sql.putRows, [rows, scope, ws]],
        [sql.pruneRows, [scope, ws, rows]],
      ]);
    },
    async applyIndex(scope, ws, put, remove, meta) {
      // The existence check and the guarded changes share a transaction.
      // A late change cannot recreate a workspace that was just forgotten.
      const steps = [[sql.listed, [scope, ws]]];
      if (meta !== null) steps.push([sql.updateList, [meta, scope, ws, meta]]);
      if (put.length) steps.push([sql.putRows, [JSON.stringify(put), scope, ws]]);
      if (remove.length) steps.push([sql.removeRows, [scope, ws, JSON.stringify(remove)]]);
      const [listed] = await driver.run(steps);
      // What a sealed note said was taken away with its old row: out of the log too.
      if (put.some((row) => row?.encrypted === true)) changed();
      return listed.length > 0;
    },
    async readBody(scope, ws, slot, path) {
      const [body] = await one(sql.readBody, [scope, ws, slot, path]);
      return body?.text ?? null;
    },
    async writeBody(scope, ws, slot, path, text) {
      const key = [scope, ws, slot, path];
      const [previous] = await driver.run([[sql.hasBody, key], [sql.putBody, [...key, text]]]);
      if (previous.length) changed();
    },
    async removeBody(scope, ws, slot, path) {
      // The words may still be in an older store, where no trigger here sees them go.
      const fact = facts && slot === "current" ? [[sql.dropFact, [scope, ws, path]]] : [];
      const removed = await driver.run([[sql.removeBody, [scope, ws, slot, path]], ...fact]);
      if (removed.some((rows) => rows.length)) changed();
    },
    async readNote(scope, ws, path) {
      // Both candidates come from the same snapshot. A team reader asks only for team.
      const candidates = await one(sql.readNote, [scope, "team", ws, path, "current", scope]);
      for (const candidate of candidates) {
        try {
          const entry = JSON.parse(candidate.json);
          if (entry?.body !== true || entry.path !== path || typeof entry.etag !== "string") continue;
          const body = JSON.parse(candidate.text);
          if (body?.path === path && body.etag === entry.etag && typeof body.text === "string") {
            return { entry, text: body.text };
          }
        } catch {
          // An unreadable copy cannot confirm this version.
        }
      }
      return null;
    },
    roots: () => one(sql.roots),
    async forgetWorkspace(ws) {
      await driver.run([[sql.forgetBodies, [ws]], [sql.forgetRows, [ws]], [sql.forgetLists, [ws]]]);
      await checkpoint();
    },
    async clearAll() {
      await driver.run([[sql.clearBodies, []], [sql.clearRows, []], [sql.clearLists, []]]);
      await checkpoint();
    },
  };
}
