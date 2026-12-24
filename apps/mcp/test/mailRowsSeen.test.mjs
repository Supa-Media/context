/**
 * Read and unread that follow the person (`src/workspaceStore/mailRows/seen.js`, SUPA-292).
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted. Dropping `who` from the query in `heldAt` fails "one person's mark never answers for another". Dropping the `sees`
 * test in `serveMailSeen` fails "a thread the reader may not see answers as a missing one". Dropping the
 * audience check in it, or taking `at` as it comes, fails "whose mark it is" and "a mark only moves forward".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { mailSeen, serveMailSeen, threadKeyOf } from "../src/workspaceStore/mailRows/seen.js";
import { MAIL_ROW_OPS, serveMailRows } from "../src/workspaceStore/mailRows/index.js";
import { SEEN_ALL } from "../src/workspaceStore/mailRows/schema.js";
import { HR_THREAD, mailWorld, TEAM_NOTE, TEAM_THREAD } from "./mailRowsWorld.mjs";

const REFUSED = { served: true, ok: false };

function world() {
  const w = mailWorld();
  const told = [];
  w.store.mailRows.changes.listen((event) => told.push(event));
  const serve = (userId, ask, over) => {
    const { fields, judge } = w.judged(userId, over);
    return serveMailRows(w.store, MAIL_ROW_OPS.SEEN, { ...ask, ...fields }, judge);
  };
  return { ...w, seen: mailSeen(w.sql), told, serve };
}

test("one person's mark never answers for another", () => {
  const w = world();
  assert.deepEqual(w.serve("ada", { thread: TEAM_THREAD, at: 500 }), { served: true, ok: true, chat: "pos-1--pos-4", at: 500 });
  assert.equal(w.seen.at("ada", TEAM_THREAD), 500);
  assert.equal(w.seen.at("lin", TEAM_THREAD), 0);
  w.serve("ada", { thread: "all", at: 900 });
  assert.equal(w.seen.at("lin", TEAM_THREAD), 0);
  assert.equal(w.seen.at(undefined, TEAM_THREAD), 0);
  assert.ok(w.told.every((event) => event.person === "ada"));
});

test("whose mark it is comes from the reader the gateway named, never the request", () => {
  const w = world();
  w.serve("ada", { thread: TEAM_THREAD, at: 500, userId: "lin", who: "lin", person: "lin" });
  assert.equal(w.seen.at("lin", TEAM_THREAD), 0);
  assert.equal(w.seen.at("ada", TEAM_THREAD), 500);
  w.store.rows.putRules(w.store.rows.rules("member"), "guest");
  assert.deepEqual(w.serve("ada", { thread: TEAM_THREAD, at: 700 }, { audience: "guest" }), REFUSED, "a guest keeps no marks");
  assert.deepEqual(w.serve(undefined, { thread: TEAM_THREAD, at: 500 }), REFUSED);
});

test("a thread the reader may not see answers as a missing one, and nothing is kept", () => {
  const w = world();
  assert.deepEqual(w.serve("lin", { thread: HR_THREAD, at: 500 }), REFUSED);
  assert.deepEqual(w.serve("lin", { thread: `${TEAM_NOTE}:t_0000`, at: 500 }), REFUSED);
  assert.deepEqual(w.serve("gone", { thread: TEAM_THREAD, at: 500 }), REFUSED, "someone no longer a member");
  assert.equal(w.sql.exec("SELECT * FROM ws_mail_seen").toArray().length, 0);
  assert.deepEqual(w.told, []);
});

test("a mark only moves forward and never past now, and only a move is told", () => {
  const w = world();
  w.serve("ada", { thread: TEAM_THREAD, at: 500 });
  w.serve("ada", { thread: TEAM_THREAD, at: 400 });
  w.serve("ada", { thread: TEAM_THREAD, at: 500 });
  assert.equal(w.seen.at("ada", TEAM_THREAD), 500);
  assert.deepEqual(w.told, [{ note_id: TEAM_NOTE, chat: "pos-1--pos-4", threads: [TEAM_THREAD], at: 500, what: "seen", person: "ada" }]);
  w.serve("ada", { thread: TEAM_THREAD, at: Date.now() + 60_000 });
  assert.ok(w.seen.at("ada", TEAM_THREAD) <= Date.now(), "mail that comes later still shows as new");
});

test("a mark on everything covers every thread up to then and clears the marks beneath it", () => {
  const w = world();
  w.serve("ada", { thread: TEAM_THREAD, at: 500 });
  w.serve("ada", { thread: HR_THREAD, at: 800 });
  w.serve("ada", { thread: "all", at: 600 });
  assert.equal(w.seen.at("ada", TEAM_THREAD), 600);
  assert.equal(w.seen.at("ada", HR_THREAD), 800);
  const kept = w.sql.exec("SELECT thread FROM ws_mail_seen ORDER BY thread").toArray().map((row) => row.thread);
  assert.deepEqual(kept, [SEEN_ALL, HR_THREAD]);
});

test("a malformed mark is refused", () => {
  const w = world();
  for (const ask of [{ thread: TEAM_THREAD }, { thread: TEAM_THREAD, at: "500" }, { thread: TEAM_THREAD, at: -1 }, { thread: "", at: 5 }, { thread: [TEAM_THREAD], at: 5 }, { thread: "t_8f2a", at: 5 }]) {
    assert.deepEqual(w.serve("ada", ask), REFUSED, JSON.stringify(ask));
  }
  assert.deepEqual(threadKeyOf(TEAM_THREAD), { noteId: TEAM_NOTE, id: "t_8f2a", openedAt: null });
  assert.deepEqual(threadKeyOf(`${TEAM_THREAD}~1796205600000`), { noteId: TEAM_NOTE, id: "t_8f2a", openedAt: 1796205600000 }, "an archived thread whose short id was taken");
  assert.equal(threadKeyOf(`${TEAM_THREAD}~`), null);
  assert.equal(threadKeyOf(`${TEAM_THREAD}:x`), null);
});
