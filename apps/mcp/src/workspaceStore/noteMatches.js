// Additional property selectors share the note index's durable change marks,
// version checks, live-path resolution and delete handling. The numbered ID
// selector uses the existing indexed ID column and needs no additional writes.
import { ProjectLimit } from "./projectWork.js";

export function matches(properties, where) {
  return properties != null && Object.hasOwn(properties, where.field) &&
    (where.op === "present" ? properties[where.field] != null : properties[where.field] === where.value);
}

export function noteMatches(sql, filters) {
  if (!filters.length) return null;
  const revision = JSON.stringify(filters.map(([name]) => name).sort());
  function schema() {
    sql.exec("CREATE TABLE IF NOT EXISTS ws_note_matches (key TEXT, selector TEXT, PRIMARY KEY(key,selector))");
    sql.exec("CREATE INDEX IF NOT EXISTS ws_note_matches_selector ON ws_note_matches(selector,key)");
    sql.exec("CREATE TABLE IF NOT EXISTS ws_note_build (id INTEGER PRIMARY KEY, revision TEXT, cursor TEXT)");
    // A selector change requires a bounded pass over cached facts. Wipe old
    // postings in chunks before rebuilding, including those of retired plans.
    sql.exec(`INSERT INTO ws_note_build (id, revision, cursor) VALUES (1, ?, '')
      ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, cursor = NULL WHERE revision <> excluded.revision`, revision);
  }

  function update(key, json) {
    const properties = json ? JSON.parse(json).properties : null;
    const next = new Set();
    for (const [selector, where] of filters) if (matches(properties, where)) next.add(selector);
    // A save that changes only body text doesn't rewrite memberships.
    for (const { selector } of sql.exec("SELECT selector FROM ws_note_matches WHERE key = ?", key).toArray()) {
      if (!next.delete(selector)) sql.exec("DELETE FROM ws_note_matches WHERE key = ? AND selector = ?", key, selector);
    }
    for (const selector of next) sql.exec("INSERT INTO ws_note_matches (key,selector) VALUES (?,?)", key, selector);
  }

  // A new declaration can arrive after the note index is ready. Avoid a
  // workspace scan or new body read on the warm path. Save progress even
  // when the caller gets retry_query. A clean index has current note facts.
  function build(apply) {
    let { cursor } = sql.exec("SELECT cursor FROM ws_note_build WHERE id = 1").toArray()[0];
    if (cursor === "done") return;
    if (cursor === null) {
      // note-walk-ok: retire at most one bounded page of old memberships.
      sql.exec("DELETE FROM ws_note_matches WHERE rowid IN (SELECT rowid FROM ws_note_matches WHERE rowid > 0 ORDER BY rowid LIMIT 512)");
      // note-walk-ok: one entry suffices to defer rebuilding until the next request.
      if (sql.exec("SELECT 1 FROM ws_note_matches WHERE rowid > 0 LIMIT 1").toArray().length) throw new ProjectLimit("retry_query");
      cursor = "";
    }
    for (let page = 0; page < 4; page++) {
      const rows = sql.exec(`SELECT i.key, i.etag, f.etag AS parsed, f.props FROM ws_project_index i
        LEFT JOIN ws_facts f ON f.key = i.key WHERE i.key > ? ORDER BY i.key LIMIT 32`, cursor).toArray();
      for (const row of rows) {
        if (row.etag === row.parsed) update(row.key, row.props);
        else apply(row.key); // Includes a trashed note that can later be restored.
      }
      cursor = rows.length < 32 ? "done" : rows.at(-1).key;
      sql.exec("UPDATE ws_note_build SET cursor = ? WHERE id = 1", cursor);
      if (cursor === "done") return;
    }
    throw new ProjectLimit("retry_query");
  }

  return { schema, build, update };
}
