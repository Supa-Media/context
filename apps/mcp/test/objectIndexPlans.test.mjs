// Statements a busy workspace object runs on every save or check-in, each read through an index rather than every row
// (@supa, 2026-12-16, named by the `stmt` meter: a bot-event prune ~41,000 rows, a bot's newest line ~5,500, the date
// format read on a save ~30,000). Checked by SQLite's own plan, on the schemas the object builds. Fake values only.
// Sabotage: drop `ws_bot_events_at`, `ws_bot_events_bot` or `ws_rows_live_files_at` from its SCHEMA → its case fails.
import test from "node:test";
import assert from "node:assert/strict";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { botEvents } from "../src/workspaceStore/botEvents.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function world() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|EXPLAIN)/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  workspaceRows(sql);
  botEvents(sql, { now: () => 0 });
  db.exec("CREATE TABLE IF NOT EXISTS ws_facts (key TEXT PRIMARY KEY, etag TEXT NOT NULL, props TEXT, sealed INTEGER, whole INTEGER)");
  const plan = (query, ...binds) => sql.exec(`EXPLAIN QUERY PLAN ${query}`, ...binds).toArray().map((row) => row.detail).join(" | ");
  return { plan };
}

test("pruning old bot events reads them by time, not every event", { skip }, () => {
  const { plan } = world();
  assert.match(plan("DELETE FROM ws_bot_events WHERE at < ?", 1), /USING (COVERING )?INDEX ws_bot_events_at\b/);
});

test("a bot's newest event is read from an index on the bot alone", { skip }, () => {
  const { plan } = world();
  assert.match(plan("SELECT MAX(seq) AS seq FROM ws_bot_events WHERE bot = ?", "ada"), /INDEX ws_bot_events_bot\b/);
});

test("the date format read on a save walks live notes newest first and needs no sort", { skip }, () => {
  const { plan } = world();
  const key = "COALESCE(r.storage_key, CASE WHEN r.note_id IS NULL THEN NULL ELSE 'notes/' || r.note_id || '.md' END)";
  const found = plan(
    `SELECT r.path AS path, f.props AS props FROM ws_facts f JOIN ws_rows r ON ${key} = f.key
     WHERE r.gone = 0 AND r.kind = 'file' AND (f.props LIKE '%created%' OR f.props LIKE '%modified%' OR f.props LIKE '%updated%') ORDER BY r.at DESC LIMIT ?`,
    400,
  );
  assert.match(found, /INDEX ws_rows_live_files_at\b/);
  assert.doesNotMatch(found, /TEMP B-TREE FOR ORDER BY/);
});
