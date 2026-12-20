// SUPA-267: the app chat's ticket (bot_run op "chat") stages a person's first line to a bot as urgent before the
// chat creates their note with it (`bots/<bot>/mail/<handle>.md`). Live prod, 2026-12-20: the first message to
// Torvalds answered 409 "Couldn't mark this message urgent." because the workspace object refused to stage urgency
// against a note that did not exist yet. Fake names and ids only.
import test from "node:test";
import assert from "node:assert/strict";
import { MAIL_OPS, serveMail } from "../src/workspaceStore/mailOps.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function world({ bots = ["torvalds"] } = {}) {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  sql.exec("CREATE TABLE ws_rows (id TEXT PRIMARY KEY, note_id TEXT, path TEXT NOT NULL, kind TEXT NOT NULL, storage_key TEXT, gone INTEGER NOT NULL DEFAULT 0)");
  const store = { sql, rows: { home: () => "object" }, unifiedInbox: () => false, isBotMail: (name) => bots.includes(name) };
  const judge = (hidden = []) => ({ sees: (row) => row !== null && !hidden.some((prefix) => String(row.path).startsWith(prefix)) });
  const add = (path, key = "notes/0b6f3a52-6d0e-4a51-9d7e-2f1c3b4a5d6e.md") =>
    sql.exec("INSERT INTO ws_rows(id, note_id, path, kind, storage_key) VALUES(?, ?, ?, 'file', ?)", path, path, path, key);
  return { store, judge, add, sql };
}

const path = "bots/seyi/torvalds/mail/seyi.md";
const ticket = (extra = {}) => ({ path, sender: "@seyi", to: "torvalds", at: new Date().toISOString(), human: true, ...extra });

test("a person's chat ticket stages urgency for their first line, before their note with the bot exists", { skip }, async () => {
  const w = world();
  const answer = await serveMail(w.store, MAIL_OPS.URGENT, ticket(), w.judge());
  assert.deepEqual(answer, { served: true, ok: true });
  const rows = w.sql.exec("SELECT path, sender, recipient, origin FROM ws_mail_urgency").toArray();
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ path, sender: "@seyi", recipient: "torvalds", origin: 2 }]);
});

test("once the note exists, the ticket still stages, and a hidden note stays refused", { skip }, async () => {
  const w = world();
  w.add(path);
  assert.equal((await serveMail(w.store, MAIL_OPS.URGENT, ticket(), w.judge())).ok, true);
  const hidden = world();
  hidden.add(path);
  assert.equal((await serveMail(hidden.store, MAIL_OPS.URGENT, ticket(), hidden.judge(["bots/seyi/torvalds/mail/"]))).ok, false);
});

test("a missing note is staged only for a person's line, a mail note, a reader who may see it, and a bot with a card", { skip }, async () => {
  const w = world();
  assert.equal((await serveMail(w.store, MAIL_OPS.URGENT, ticket({ human: false, reason: "x", grantId: "g" }), w.judge())).ok, false, "a bot's escalation");
  assert.equal((await serveMail(w.store, MAIL_OPS.URGENT, ticket({ path: "bots/seyi/torvalds/notes.md" }), w.judge())).ok, false, "not a mail note");
  assert.equal((await serveMail(w.store, MAIL_OPS.URGENT, ticket(), w.judge(["bots/seyi/"]))).ok, false, "a folder the reader may not see");
  assert.equal((await serveMail(w.store, MAIL_OPS.URGENT, ticket({ to: "nobody" }), w.judge())).ok, false, "no bot by that name");
});
