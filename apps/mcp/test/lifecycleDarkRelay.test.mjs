// A step ask to a seat dark over 2 hours is relayed once to its manager (`src/workspaceStore/darkRelay.js`, SUPA-301).
import test from "node:test";
import assert from "node:assert/strict";
import { objectPeople } from "../src/apps/objectPeople.js";
import { appDb } from "../src/apps/objectDb.js";
import { lifecycleAsksWatch } from "../src/projects/object/lifecycleAsks.js";
import { SHEETS_INDEX } from "../src/workspaceStore/rows.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { DARK_AFTER_MS, MAX_ATTEMPTS } from "../src/workspaceStore/darkRelay.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

const NOW = Date.parse("2026-12-09T04:00:00.000Z");
const SHEET = "projects/relay-steps/lifecycle.csv";
const TEXT = "id,step,type,owner,approvers,state\ncode,Code,blocking,Grok Bot,,waiting\n";
const card = (slug, holder) => ({ slug, path: `bots/ada/${slug}/about.md`, ownerFolder: "ada", props: { holder } });
const CARDS = new Map([["grok-bot", card("grok-bot", "Grok Bot")], ["hermes", card("hermes", "Hermes")], ["workhorse", card("workhorse", "Workhorse")]]);
const bots = {
  cardOfMail: (mail) => CARDS.get(mail) ?? null,
  cardOf: (name) => [...CARDS.values()].find((each) => each.props.holder.toLowerCase() === String(name).toLowerCase()) ?? null,
};
const SEATS = [
  { id: "pos-9", kind: "bot", actor: "grok-bot", parent: "pos-2" },
  { id: "pos-2", kind: "bot", actor: "hermes", parent: null },
  { id: "pos-5", kind: "bot", actor: "workhorse", parent: "pos-5x" },
  { id: "pos-7", kind: "bot", actor: "hermes", parent: "pos-7" },
];

function world({ seats = SEATS, enabled = true } = {}) {
  const { sql } = durableSqlite();
  let clock = NOW;
  sql.exec("CREATE TABLE ws_rows (id TEXT, note_id TEXT, path TEXT, kind TEXT, etag TEXT, gone INTEGER NOT NULL DEFAULT 0)");
  sql.exec(SHEETS_INDEX);
  sql.exec("INSERT INTO ws_rows (id, note_id, path, kind, etag) VALUES ('r', 'n-1', ?, 'file', 'e1')", SHEET);
  const rows = {
    byPath: (path) => (path === SHEET ? { noteId: "n-1", path, etag: "e1" } : null),
    byNoteId: () => ({ path: SHEET }),
    filesUnder: () => [],
  };
  const facts = { props: () => ({ props: [] }) };
  const real = botInbox(sql, { rows, now: () => clock });
  const flag = { fail: 0, enabled };
  const inbox = new Proxy(real, {
    get: (target, key) => (key === "add" ? (line) => {
      if (line.thread.startsWith("lifecycle-relay:") && flag.fail > 0) {
        flag.fail -= 1;
        throw new Error("send failed");
      }
      return target.add(line);
    } : target[key]),
  });
  const watch = lifecycleAsksWatch(appDb(sql), {
    rows, ...objectPeople({ facts, rows, bots: () => bots, areasRoot: () => "areas" }), inbox: () => inbox, bots: () => bots, areasRoot: () => "areas", now: () => clock,
    dark: { seats: () => seats, lastCheck: (bot) => real.lastCheck(bot), enabled: () => flag.enabled },
  });
  const relays = () => sql.exec("SELECT * FROM ws_ask_relays").toArray();
  const lines = (bot) => sql.exec("SELECT thread_key FROM ws_bot_asks WHERE bot = ? AND thread_key LIKE 'lifecycle-relay:%'", bot).toArray();
  return { sql, real, watch, flag, relays, lines, tick: (ms) => (clock += ms), save: () => watch.saved({ path: SHEET, text: TEXT }) };
}

test("a dark seat's ask is relayed once to its manager and marked sent", { skip }, () => {
  const w = world();
  w.real.seen("grok-bot", NOW - DARK_AFTER_MS - 1000);
  w.save();
  assert.deepEqual(w.lines("hermes").map((row) => row.thread_key), ["lifecycle-relay:code:grok-bot"]);
  assert.deepEqual(w.relays().map((row) => [row.status, row.relayed_to]), [["sent", "hermes"]]);
});

test("a second run sends nothing more", { skip }, () => {
  const w = world();
  w.real.seen("grok-bot", NOW - DARK_AFTER_MS - 1000);
  w.save();
  w.tick(60_000);
  w.save();
  assert.equal(w.lines("hermes").length, 1);
  assert.equal(w.relays()[0].attempts, 1);
});

test("a failed send stays pending and the next run retries it", { skip }, () => {
  const w = world();
  w.real.seen("grok-bot", NOW - DARK_AFTER_MS - 1000);
  w.flag.fail = 1;
  w.save();
  assert.deepEqual(w.relays().map((row) => [row.status, row.attempts]), [["pending", 1]]);
  assert.equal(w.lines("hermes").length, 0);
  w.save();
  assert.deepEqual(w.relays().map((row) => [row.status, row.attempts]), [["sent", 2]]);
  assert.equal(w.lines("hermes").length, 1);
});

test("an interrupted send (line landed, status not updated) retries onto the same line", { skip }, () => {
  const w = world();
  w.real.seen("grok-bot", NOW - DARK_AFTER_MS - 1000);
  w.save();
  w.sql.exec("UPDATE ws_ask_relays SET status = 'pending'");
  w.save();
  assert.equal(w.lines("hermes").length, 1);
  assert.equal(w.relays()[0].status, "sent");
});

test("five failures mark the relay failed and it is not tried again", { skip }, () => {
  const w = world();
  w.real.seen("grok-bot", NOW - DARK_AFTER_MS - 1000);
  w.flag.fail = 99;
  for (let i = 0; i < MAX_ATTEMPTS + 2; i += 1) w.save();
  assert.deepEqual(w.relays().map((row) => [row.status, row.attempts]), [["failed", MAX_ATTEMPTS]]);
});

test("not dark, never checked in, no seat, no parent or self-parent send nothing", { skip }, () => {
  const live = world();
  live.real.seen("grok-bot", NOW - 60_000);
  live.save();
  assert.equal(live.relays().length, 0);
  const never = world();
  never.save();
  assert.equal(never.relays().length, 0);
  const noSeat = world({ seats: [] });
  noSeat.real.seen("grok-bot", NOW - DARK_AFTER_MS - 1000);
  noSeat.save();
  assert.equal(noSeat.relays().length, 0);
  const noParent = world({ seats: [{ id: "pos-9", kind: "bot", actor: "grok-bot", parent: null }] });
  noParent.real.seen("grok-bot", NOW - DARK_AFTER_MS - 1000);
  noParent.save();
  assert.equal(noParent.relays().length, 0);
  const self = world({ seats: [{ id: "pos-9", kind: "bot", actor: "grok-bot", parent: "pos-8" }, { id: "pos-8", kind: "bot", actor: "grok-bot", parent: null }] });
  self.real.seen("grok-bot", NOW - DARK_AFTER_MS - 1000);
  self.save();
  assert.equal(self.relays().length, 0);
});

test("LIFECYCLE_DARK_RELAY off sends nothing", { skip }, () => {
  const w = world({ enabled: false });
  w.real.seen("grok-bot", NOW - DARK_AFTER_MS - 1000);
  w.save();
  assert.equal(w.relays().length, 0);
  assert.equal(w.lines("hermes").length, 0);
});

test("the relay line is one sentence naming the original ask thread, and is never signed by its addressee", { skip }, () => {
  const w = world();
  w.real.seen("grok-bot", NOW - DARK_AFTER_MS - 1000);
  w.save();
  const row = w.sql.exec("SELECT * FROM ws_bot_asks WHERE bot = 'hermes' AND thread_key LIKE 'lifecycle-relay:%'").toArray()[0];
  const [shown] = w.watch.describe("hermes", [{ kind: "doc", note: SHEET, thread: row.thread_key }]);
  assert.match(shown.relay, /^grok-bot .*lifecycle:code .*\.$/);
  assert.equal((shown.relay.match(/\. /g) ?? []).length, 0);
  // The sender is Hermes (the seat's manager) here: the line must not arrive signed with Hermes's own name.
  assert.notEqual(row.sender, "hermes");
});
