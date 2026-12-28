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

import { keptUnread, MAX_UNREAD, mailSeen, serveMailSeen, threadKeyOf } from "../src/workspaceStore/mailRows/seen.js";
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

test("a thread marked unread stays so until its reader reads it, and only for them", () => {
  const w = world();
  w.serve("ada", { thread: "all", at: 900 });
  w.told.length = 0;
  assert.deepEqual(w.serve("ada", { thread: TEAM_THREAD, unread: true }), { served: true, ok: true, chat: "pos-1--pos-4", at: 900 });
  assert.deepEqual(keptUnread(w.sql, "ada"), [TEAM_THREAD]);
  assert.deepEqual(keptUnread(w.sql, "lin"), [], "attack: somebody else's list");
  assert.deepEqual(w.told.map((event) => [event.what, event.person]), [["seen", "ada"]], "their other devices hear of it, and nobody else does");
  w.serve("ada", { thread: TEAM_THREAD, unread: true });
  assert.equal(w.told.length, 1, "twice is once");
  // Reading it again to a mark that does not move still ends it, and is told.
  w.serve("ada", { thread: TEAM_THREAD, at: 500 });
  assert.deepEqual(keptUnread(w.sql, "ada"), []);
  assert.equal(w.told.length, 2);
  assert.equal(w.seen.at("ada", TEAM_THREAD), 900, "the marks themselves never went back");
});

test("marking everything read ends every unread mark, and one person keeps so many", () => {
  let clock = 1_000;
  const w = world();
  const seen = mailSeen(w.sql, { now: () => (clock += 1) });
  for (let each = 0; each < MAX_UNREAD + 3; each += 1) seen.unread("ada", `n:t_${String(each).padStart(4, "0")}`);
  const kept = keptUnread(w.sql, "ada");
  assert.equal(kept.length, MAX_UNREAD);
  assert.ok(!kept.includes("n:t_0002") && kept.includes("n:t_0003"), "the oldest made room");
  seen.mark("ada", SEEN_ALL, clock);
  assert.deepEqual(keptUnread(w.sql, "ada"), []);
});

test("attack: an unread mark on a thread the reader may not see, or on no thread, keeps nothing", () => {
  const w = world();
  for (const [who, ask] of [["lin", { thread: HR_THREAD, unread: true }], ["gone", { thread: TEAM_THREAD, unread: true }], ["ada", { thread: "all", unread: true }], ["ada", { thread: "closed", unread: true }], ["ada", { thread: TEAM_THREAD, unread: true, at: 5 }], ["ada", { thread: TEAM_THREAD, unread: "yes" }], ["ada", { thread: TEAM_THREAD, unread: 1, at: 5 }]]) {
    assert.deepEqual(w.serve(who, ask), REFUSED, JSON.stringify(ask));
  }
  assert.equal(w.sql.exec("SELECT * FROM ws_mail_seen").toArray().length, 0);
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
