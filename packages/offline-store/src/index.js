/** A driver across a process boundary can allow just these statements, by name. */
export const STATEMENTS = Object.freeze({
  wal: "PRAGMA journal_mode = WAL",
  secureDelete: "PRAGMA secure_delete = ON",
  checkpoint: "PRAGMA wal_checkpoint(TRUNCATE)",
  createList: `CREATE TABLE IF NOT EXISTS list (
    scope TEXT NOT NULL, ws TEXT NOT NULL, meta TEXT NOT NULL,
    PRIMARY KEY(scope, ws)) WITHOUT ROWID`,
  createRow: `CREATE TABLE IF NOT EXISTS row (
    scope TEXT NOT NULL, ws TEXT NOT NULL, path TEXT NOT NULL, json TEXT NOT NULL,
    PRIMARY KEY(scope, ws, path)) WITHOUT ROWID`,
  createBody: `CREATE TABLE IF NOT EXISTS body (
    scope TEXT NOT NULL, ws TEXT NOT NULL, slot TEXT NOT NULL, path TEXT NOT NULL, text TEXT NOT NULL,
    PRIMARY KEY(scope, ws, slot, path)) WITHOUT ROWID`,

  // Assemble the list in SQLite. Only one string crosses the driver boundary.
  readIndex: `SELECT json_set(meta, '$.entries', json((
    SELECT json_group_array(json(r.json)) FROM row r WHERE r.scope = l.scope AND r.ws = l.ws
  ))) AS whole FROM list l WHERE scope = ? AND ws = ?`,
  listed: "SELECT 1 FROM list WHERE scope = ? AND ws = ?",
  putList: `INSERT INTO list(scope, ws, meta) VALUES (?, ?, ?)
    ON CONFLICT(scope, ws) DO UPDATE SET meta = excluded.meta WHERE list.meta <> excluded.meta`,
  // Joining the list also refuses orphan rows if the list was never started.
  putRows: `INSERT INTO row(scope, ws, path, json)
    SELECT l.scope, l.ws, json_extract(e.value, '$.path'), e.value
    FROM list l, json_each(?) e WHERE l.scope = ? AND l.ws = ?
    ON CONFLICT(scope, ws, path) DO UPDATE SET json = excluded.json WHERE row.json <> excluded.json`,
  removeRows: `DELETE FROM row WHERE scope = ? AND ws = ?
    AND path IN (SELECT value FROM json_each(?))`,
  pruneRows: `DELETE FROM row WHERE scope = ? AND ws = ?
    AND path NOT IN (SELECT json_extract(value, '$.path') FROM json_each(?))`,

  readBody: "SELECT text FROM body WHERE scope = ? AND ws = ? AND slot = ? AND path = ?",
  putBody: "INSERT OR REPLACE INTO body(scope, ws, slot, path, text) VALUES (?, ?, ?, ?, ?)",
  removeBody: "DELETE FROM body WHERE scope = ? AND ws = ? AND slot = ? AND path = ?",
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

/** @param {import("./index.js").SqlDriver} driver */
export async function openSqlNotes(driver) {
  const one = async (statement, params = []) => (await driver.run([[statement, params]]))[0];
  await one(sql.wal);
  await one(sql.secureDelete);
  await driver.run([[sql.createList, []], [sql.createRow, []], [sql.createBody, []]]);

  async function checkpoint() {
    // A busy reader can leave deleted words in the log even if the statement succeeded.
    const [result] = await one(sql.checkpoint);
    if (result?.busy !== 0) throw new Error("Could not truncate the notes log");
  }

  return {
    kind: "files",
    async readIndex(scope, ws) {
      const [list] = await one(sql.readIndex, [scope, ws]);
      return list?.whole ?? null;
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
      const steps = [meta === null ? [sql.listed, [scope, ws]] : [sql.putList, [scope, ws, meta]]];
      if (put.length) steps.push([sql.putRows, [JSON.stringify(put), scope, ws]]);
      if (remove.length) steps.push([sql.removeRows, [scope, ws, JSON.stringify(remove)]]);
      const [listed] = await driver.run(steps);
      return meta !== null || listed.length > 0;
    },
    async readBody(scope, ws, slot, path) {
      const [body] = await one(sql.readBody, [scope, ws, slot, path]);
      return body?.text ?? null;
    },
    async writeBody(scope, ws, slot, path, text) {
      await one(sql.putBody, [scope, ws, slot, path, text]);
    },
    async removeBody(scope, ws, slot, path) {
      await one(sql.removeBody, [scope, ws, slot, path]);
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
