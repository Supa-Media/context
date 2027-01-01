// A bot's inbox and its check-ins (`src/workspaceStore/botInbox.js`, `orient { for, check: true }`): a bot with no
// webhook polls with one cheap call that says "nothing new" in a line, or lists only what waits, never its words
// (decided by the owner, 2026-11-27: "the MCP can just return whether it has anything new in its inbox or not, that way
// the loops don't burn a lot of tokens"). Fake values only.
//
// Sabotage: drop `inbox.clear(...)` from `botMail.js` → "the bot's own answer clears" fails; put `text` into an item
// in `botInbox.js` `check` → "never a message's words" fails.
import { appsOnHere } from "./helpers/areasOn.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import areaBots from "../../../packages/shared/src/areaBots.cjs";
import { areaRoutinesWatch } from "../src/workspaceStore/routinesWatch.js";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { toolOrient } from "../src/orient/tool.js";
import { callTool } from "../src/tools/dispatch.js";
import { botCheckAnswer, FULL_AFTER_MS, recordCheckIn } from "../src/orient/botCheck.js";
import { CHECK_ANSWER_LINE } from "../src/orient/botMailRules.js";
import { parsePrivacyManifest, PRE_PARSED_RULES, PRIVACY_KEY, PrivacyOverrides } from "../src/privacy/engine.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { botInbox, isOwedAsk } from "../src/workspaceStore/botInbox.js";
import { botEvents } from "../src/workspaceStore/botEvents.js";
import { botScorecards } from "../src/workspaceStore/botScorecard.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { noCard } from "./cardRead.mjs";

/** The counts without `unreadSince`, which carries clock times; its own test checks it. */
const withoutSince = (rows) => rows.map(({ unreadSince, ...rest }) => rest);

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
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
}

const all = (cursor) => cursor.toArray();

const AREA = "areas/operations/Scorecard";
const ROUTINE = `${AREA}/routines/daily/score-every-area.md`;
const KIM = `${AREA}/mail/kim.md`;
const OWN = `${AREA}/mail/grok-bot.md`;
const SECRET_WORDS = "The launch code is 4471";

function withMail(text, entry) {
  const { changes, error } = mail.appendMail(text, entry);
  assert.equal(error, undefined);
  let out = text;
  for (const change of changes) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return out;
}

/** Scorecard held by Grok Bot, with no webhook: `tell` reaches nothing, and the inbox keeps what was sent. */
function world() {
  let clock = Date.parse("2026-11-25T12:00:00.000Z");
  const notes = new Map([["r1", { path: ROUTINE, text: "---\nat: 9:00 am\n---\nScore every area.\n" }]]);
  const props = new Map([[`${AREA}/about.md`, { owner: "Grok Bot" }]]);
  const rows = {
    filesUnder: (prefix) => [...notes].filter(([, note]) => note.path.startsWith(prefix)).map(([noteId, note]) => ({ path: note.path, noteId })),
    byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null),
  };
  const objects = {
    get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    },
  };
  const facts = {
    props: ({ paths }) => ({ served: true, props: paths.filter((path) => props.has(path)).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: props.get(path) }) })) }),
  };
  const sql = durableSql();
  appsOnHere(sql);
  // No webhook: the control plane takes the call and wakes nobody.
  const routines = areaRoutinesWatch(sql, { rows, objects, facts, findAreasRoot: () => "areas", tell: () => ({ ok: false, status: 0 }), defer: (work) => work(), now: () => clock });
  const mailWatch = botMailWatch(sql, { rows, objects, facts, routines, tell: () => {}, defer: () => {}, now: () => clock });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    routines.noted(`notes/${id}.md`, { changed: true });
    mailWatch.noted(`notes/${id}.md`, { changed: true });
    mailWatch.drain();
  };
  return { routines, save, notes, sql, now: () => clock, at: (iso) => (clock = Date.parse(iso)) };
}

test("a routine and a mail line wait for the bot though no webhook took them", { skip }, () => {
  const w = world();
  w.routines.run();
  w.at("2026-11-25T14:00:05.000Z");
  w.routines.run();
  w.save("k1", KIM, withMail("", { from: "@kim", to: "grok-bot", text: SECRET_WORDS, at: "2026-11-25T14:01:00.000Z" }));
  const items = w.routines.inbox.check("Grok Bot");
  assert.deepEqual(
    items.map(({ kind, note, from }) => ({ kind, note, from })),
    [
      { kind: "mail", note: KIM, from: "@kim" },
      { kind: "routine", note: ROUTINE, from: "context" },
    ],
  );
  // Never a message's words, in any field.
  assert.doesNotMatch(JSON.stringify(items), /launch code|\b4471\b/);
  // A second line in the same thread is still one item, at its newest time.
  w.at("2026-11-25T14:02:00.000Z");
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "@kim", to: "grok-bot", text: "And another.", at: "2026-11-25T14:02:00.000Z", replyTo: "2026-11-25T14:01:00.000Z" }));
  const mails = w.routines.inbox.check("grok-bot").filter((item) => item.kind === "mail");
  assert.equal(mails.length, 1);
  assert.equal(mails[0].at, Date.parse("2026-11-25T14:02:00.000Z"));
  // A line that opens a new thread in that note is an ask of its own (agent mail v2 change 2).
  w.at("2026-11-25T14:03:00.000Z");
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "@kim", to: "grok-bot", text: "Something else.", at: "2026-11-25T14:03:00.000Z" }));
  const threads = w.routines.inbox.check("grok-bot").filter((item) => item.kind === "mail");
  assert.equal(threads.length, 2);
  assert.notEqual(threads[0].thread, threads[1].thread);
});

test("the bot's own answer clears what waited in that note, and its answer to a routine clears the routine", { skip }, () => {
  const w = world();
  w.routines.run();
  w.at("2026-11-25T14:00:05.000Z");
  w.routines.run();
  w.save("k1", KIM, withMail("", { from: "@kim", to: "grok-bot", text: "Anything new?", at: "2026-11-25T14:01:00.000Z" }));
  w.at("2026-11-25T14:05:00.000Z");
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "grok-bot", text: "Nothing yet.", at: "2026-11-25T14:05:00.000Z", replyTo: "2026-11-25T14:01:00.000Z" }));
  // A bot has one routine out at a time, so its next line in any of the area's mail notes answers it too
  // (`botWork.js` `recordMail`): Kim's mail, answered in its thread, and the routine are both cleared.
  assert.deepEqual(w.routines.inbox.check("Grok Bot"), []);
  // Kim writes again after the answer: new again.
  w.at("2026-11-25T14:10:00.000Z");
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "@kim", to: "grok-bot", text: "Thanks!", at: "2026-11-25T14:10:00.000Z" }));
  assert.equal(w.routines.inbox.check("Grok Bot").length, 1);
});

// Agent mail v2 change 2: every new line in a save is noticed, not just the newest (was botMail.js:155-156).
// Sabotage: in `botMail.js` `check`, notice only `fresh.slice(-1)` → both asserts below fail.
test("one save with lines in two threads keeps and clears each thread's ask", { skip }, () => {
  const w = world();
  const A = "2026-11-25T14:01:00.000Z";
  const B = "2026-11-25T14:02:00.000Z";
  w.at("2026-11-25T14:03:00.000Z");
  let text = withMail("", { from: "@kim", to: "grok-bot", mailKind: "ask", text: "First?", at: A });
  text = withMail(text, { from: "@kim", to: "grok-bot", mailKind: "ask", text: "Second?", at: B });
  w.save("k1", KIM, text);
  const asks = () => w.routines.inbox.check("grok-bot").filter((item) => item.kind === "mail");
  assert.equal(asks().length, 2);
  w.at("2026-11-25T14:06:00.000Z");
  text = withMail(text, { from: "grok-bot", text: "Answer one.", at: "2026-11-25T14:05:00.000Z", replyTo: A });
  text = withMail(text, { from: "grok-bot", text: "Answer two.", at: "2026-11-25T14:05:30.000Z", replyTo: B });
  w.save("k1", KIM, text);
  assert.deepEqual(asks(), []);
});

test("a bot's own line counts as it checking in, and never moves a later check-in back (Dev, 2026-11-27)", { skip }, () => {
  // Dev, 2026-11-27: "all the sudden it says muse is not connected?" — Muse answered mail from its own login and its
  // card still said "Not checking yet".
  const w = world();
  w.routines.run();
  w.save("k1", KIM, withMail("", { from: "@kim", to: "grok-bot", text: "Anything new?", at: "2026-11-25T12:01:00.000Z" }));
  assert.deepEqual(w.routines.inbox.checks(), [], "someone else's line is not the bot checking in");
  w.at("2026-11-25T12:05:00.000Z");
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "grok-bot", text: "Nothing yet.", at: "2026-11-25T12:05:00.000Z" }));
  assert.deepEqual(w.routines.inbox.checks(), [{ bot: "grok-bot", at: Date.parse("2026-11-25T12:05:00.000Z") }]);
  w.at("2026-11-25T12:20:00.000Z");
  w.routines.inbox.check("Grok Bot");
  w.routines.inbox.seen("Grok Bot", Date.parse("2026-11-25T12:10:00.000Z"));
  assert.deepEqual(w.routines.inbox.checks(), [{ bot: "grok-bot", at: Date.parse("2026-11-25T12:20:00.000Z") }]);
});

test("a bot's answer in the routine's own note clears that routine", { skip }, () => {
  const w = world();
  w.routines.run();
  w.at("2026-11-25T14:00:05.000Z");
  w.routines.run();
  w.at("2026-11-25T14:06:00.000Z");
  w.save("r1", ROUTINE, withMail(w.notes.get("r1").text, { from: "grok-bot", text: "Done.", at: "2026-11-25T14:06:00.000Z" }));
  assert.deepEqual(w.routines.inbox.check("Grok Bot"), []);
});

test("a check records its time, and items in notes the reader can't see are left out", { skip }, () => {
  const w = world();
  w.routines.run();
  w.save("k1", KIM, withMail("", { from: "@kim", to: "grok-bot", text: "Hi", at: "2026-11-25T12:00:00.000Z" }));
  w.at("2026-11-25T12:30:00.000Z");
  assert.deepEqual(w.routines.inbox.check("Grok Bot", (path) => path !== KIM), []);
  assert.deepEqual(w.routines.inbox.checks(), [{ bot: "grok-bot", at: Date.parse("2026-11-25T12:30:00.000Z") }]);
  const state = w.routines.state();
  assert.deepEqual(state.checks, [{ bot: "grok-bot", at: Date.parse("2026-11-25T12:30:00.000Z") }]);
  assert.deepEqual(withoutSince(state.inbox), [{ bot: "grok-bot", count: 1, asks: 1, unread: 1 }]);
  assert.deepEqual(w.routines.state((path) => path !== KIM).inbox, []);
  // A note gone from the tree takes its item with it.
  w.notes.delete("k1");
  assert.deepEqual(w.routines.inbox.check("Grok Bot"), []);
});

test("items older than two weeks go, a bot keeps at most fifty, and check-ins at most two hundred", { skip }, () => {
  const w = world();
  for (let n = 0; n < 55; n++) w.routines.inbox.add({ bot: "Grok Bot", noteId: null, note: `${AREA}/mail/p${n}.md`, kind: "mail", area: AREA, from: `@p${n}`, at: Date.parse("2026-11-25T11:00:00.000Z") + n, addressed: "one" });
  assert.equal(w.routines.inbox.check("Grok Bot").length, 50);
  w.at("2026-12-10T12:00:00.000Z");
  assert.equal(w.routines.inbox.check("Grok Bot").length, 0);
  // Check-ins under made-up names stay bounded too.
  for (let n = 0; n < 205; n++) w.routines.inbox.check(`bot ${n}`, () => true, Date.parse("2026-12-10T12:00:00.000Z") + n);
  assert.equal(w.routines.inbox.checks().length, 200);
});

test("mail to one bot by name waits as an ask; mail to everyone does not wait (Seyi, 2026-12-04)", { skip }, () => {
  const w = world();
  const at = Date.parse("2026-11-25T11:00:00.000Z");
  w.routines.inbox.add({ bot: "Grok Bot", noteId: null, note: `${AREA}/mail/one.md`, kind: "mail", area: AREA, from: "@kim", at, addressed: "one" });
  w.routines.inbox.add({ bot: "Grok Bot", noteId: null, note: `${AREA}/mail/all.md`, kind: "mail", area: AREA, from: "@kim", at: at + 1, addressed: "everyone" });
  const items = w.routines.inbox.check("Grok Bot");
  assert.deepEqual(items.map((item) => [item.note, item.ask]), [[`${AREA}/mail/one.md`, true]]);
  assert.deepEqual(withoutSince(w.routines.inbox.counts()), [{ bot: "grok-bot", count: 1, asks: 1, unread: 1 }]);
});

test("a note to everyone, an ack, another bot's close and a helper line add no waiting item", { skip }, () => {
  const w = world();
  w.save("e1", `${AREA}/mail/all.md`, withMail("", { from: "@kim", text: "Everyone: the numbers are in.", at: "2026-11-25T12:01:00.000Z" }));
  w.save("e2", `${AREA}/mail/ack.md`, withMail("", { from: "@kim", to: "grok-bot", mailKind: "ack", text: "Thanks.", at: "2026-11-25T12:02:00.000Z" }));
  w.save("e3", `${AREA}/mail/muse.md`, withMail("", { from: "muse", mailKind: "close", text: "Done, no need.", replyTo: "2026-11-25T11:00:00.000Z", at: "2026-11-25T12:03:00.000Z" }));
  w.save("e4", "bots/nora/grok-bot/helpers/2026-12-04-search.md", withMail("", { from: "@nora", to: "grok-bot", text: "Progress.", at: "2026-11-25T12:04:00.000Z" }));
  assert.deepEqual(w.routines.inbox.counts(), []);
  assert.deepEqual(w.routines.inbox.check("Grok Bot"), []);
  assert.deepEqual(w.routines.state().inbox, []);
  // Not kept at all, not just not counted: the queue holds only what is owed.
  assert.deepEqual(all(w.sql.exec("SELECT note_key FROM ws_bot_asks")), []);
});

test("a close line, by anyone, drops the ask waiting in its thread, and the log says so", { skip }, () => {
  const w = world();
  const asked = "2026-11-25T12:01:00.000Z";
  w.save("k1", KIM, withMail("", { from: "@kim", to: "grok-bot", mailKind: "ask", text: "Can you check the totals?", at: asked }));
  assert.equal(w.routines.inbox.check("Grok Bot").length, 1);
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "@kim", mailKind: "close", text: "Never mind, found it.", replyTo: asked, at: "2026-11-25T12:05:00.000Z" }));
  assert.deepEqual(w.routines.inbox.counts(), []);
  assert.deepEqual(w.routines.inbox.check("Grok Bot"), []);
  const closed = w.routines.inbox.events.of("grok-bot").filter((event) => event.event === "closed");
  assert.equal(closed.length, 1);
  assert.equal(closed[0].by, "thread");
  assert.equal(closed[0].note, KIM);
  assert.equal(closed[0].mailKind, "ask");
});

// Seyi, 2026-12-04: the console said 40 waiting for one real ask. Replayed through the real add path: 39 lines that are
// not asks, each in its own note, and one ask. Under the old rule every one of the 40 counted.
test("this morning's queue: 40 waiting under the old rule, 1 real ask, and the scorecard agrees", { skip }, () => {
  const w = world();
  const at = Date.parse("2026-12-04T09:00:00.000Z");
  const ask = `${AREA}/mail/ask.md`;
  for (let n = 0; n < 10; n++) w.routines.inbox.add({ bot: "Grok Bot", noteId: null, note: `${AREA}/mail/every-${n}.md`, kind: "mail", area: AREA, from: "@kim", at: at + n, addressed: "everyone" });
  for (let n = 0; n < 10; n++) w.routines.inbox.add({ bot: "Grok Bot", noteId: null, note: `${AREA}/mail/ack-${n}.md`, kind: "mail", area: AREA, from: "@kim", at: at + n, ask: false, addressed: "everyone" });
  // Other bots' close lines, fed through the save path: a close is never an ask.
  for (let n = 0; n < 10; n++) w.save(`c${n}`, `${AREA}/mail/close-${n}.md`, withMail("", { from: "muse", mailKind: "close", text: "Closed.", replyTo: "2026-12-04T08:00:00.000Z", at: new Date(at + n).toISOString() }));
  for (let n = 0; n < 9; n++) w.routines.inbox.add({ bot: "Grok Bot", noteId: null, note: `bots/nora/grok-bot/helpers/2026-12-04-x${n}.md`, kind: "mail", area: null, from: "@nora", at: at + n, addressed: "one" });
  w.routines.inbox.add({ bot: "Grok Bot", noteId: null, note: ask, kind: "mail", area: AREA, from: "@kim", at: at + 100, ask: true, addressed: "one", thread: "t_abcd" });
  assert.deepEqual(withoutSince(w.routines.inbox.counts()), [{ bot: "grok-bot", count: 1, asks: 1, unread: 1 }]);
  assert.deepEqual(w.routines.inbox.check("Grok Bot").map((item) => item.note), [ask]);
  const card = botScorecards(w.sql, { at: w.now() }).find((each) => each.bot === "grok-bot");
  assert.equal(card.open, 1);
  assert.equal(card.windows[0].waiting, 1);
  // Its close in the thread: the queue and the card agree that nothing is open.
  assert.deepEqual(w.routines.inbox.closeThread({ note: ask }, "t_abcd", at + 200), { closed: 1 });
  assert.deepEqual(w.routines.inbox.counts(), []);
  assert.deepEqual(w.routines.inbox.check("Grok Bot"), []);
  const after = botScorecards(w.sql, { at: w.now() }).find((each) => each.bot === "grok-bot");
  assert.equal(after.open, 0);
  assert.equal(after.windows[0].waiting, 0);
});

test("a helper's own line is never owed, even addressed to its bot by name", () => {
  assert.equal(isOwedAsk({ kind: "mail", note: "bots/nora/grok-bot/helpers/2026-12-04-x.md", addressed: "one", ask: 1 }), false);
  assert.equal(isOwedAsk({ kind: "mail", note: KIM, addressed: "one", ask: 1 }), true);
  assert.equal(isOwedAsk({ kind: "mail", note: KIM, addressed: "everyone", ask: 1 }), false);
  assert.equal(isOwedAsk({ kind: "mail", note: KIM, addressed: null, ask: 1 }), true, "a row kept before addressed falls back to its ask flag");
  assert.equal(isOwedAsk({ kind: "mail", note: KIM, addressed: null, ask: 0 }), false);
  assert.equal(isOwedAsk({ kind: "routine", note: ROUTINE }), true);
  assert.equal(isOwedAsk({ kind: "comment", note: KIM }), true);
  assert.equal(isOwedAsk(null), false);
});

// A queue kept before `addressed` (the column is missing): one time, each mail row takes whom its log says it was
// addressed to, and the rows that are not owed go.
test("a queue kept before addressed is migrated once: only what is owed is kept", () => {
  const T = Date.parse("2026-11-25T12:00:00.000Z");
  const sql = durableSql();
  sql.exec("CREATE TABLE ws_bot_inbox (bot TEXT NOT NULL, note_key TEXT NOT NULL, note_id TEXT, note TEXT NOT NULL, kind TEXT NOT NULL, area TEXT, sender TEXT, at INTEGER NOT NULL, ask INTEGER NOT NULL DEFAULT 0, read_at INTEGER, thread TEXT, PRIMARY KEY (bot, note_key))");
  const log = botEvents(sql, { now: () => T });
  const notes = { one: `${AREA}/mail/one.md`, all: `${AREA}/mail/all.md`, quiet: `${AREA}/mail/quiet.md`, legacyAsk: `${AREA}/mail/legacy.md` };
  log.record({ bot: "grok-bot", event: "asked", noteKey: `path:${notes.one}`, note: notes.one, mailKind: "note", addressed: "one", at: T - 3000 });
  log.record({ bot: "grok-bot", event: "asked", noteKey: `path:${notes.all}`, note: notes.all, mailKind: "note", addressed: "everyone", at: T - 3000 });
  for (const [note, ask] of [[notes.one, 0], [notes.all, 1], [notes.quiet, 0], [notes.legacyAsk, 1]]) {
    sql.exec("INSERT INTO ws_bot_inbox (bot, note_key, note_id, note, kind, area, sender, at, ask) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", "grok-bot", `path:${note}`, null, note, "mail", AREA, "@kim", T - 1000, ask);
  }
  const inbox = botInbox(sql, { now: () => T });
  assert.deepEqual(withoutSince(inbox.counts()), [{ bot: "grok-bot", count: 2, asks: 2, unread: 2 }]);
  assert.deepEqual(inbox.check("Grok Bot", () => true, T).map((item) => item.note).sort(), [notes.legacyAsk, notes.one].sort());
  const kept = all(sql.exec("SELECT note, legacy FROM ws_bot_asks ORDER BY note")).map((row) => [row.note, row.legacy]);
  assert.deepEqual(kept, [[notes.legacyAsk, 1], [notes.one, 1]]);
  // The old table is gone once its rows moved in (agent mail v2 change 2).
  assert.deepEqual(all(sql.exec("SELECT name FROM pragma_table_info('ws_bot_inbox')")), []);
  // Once: a second open changes nothing.
  botInbox(sql, { now: () => T });
  assert.equal(all(sql.exec("SELECT note FROM ws_bot_asks")).length, 2);
});

// Agent mail v2 change 2 (Seyi, 2026-12-05): asks are kept per bot, note and thread, and only a reply or close in an
// ask's own thread clears it. Today's open asks move in tagged legacy: still listed and counted, cleared as before.
//
// Sabotage: drop the thread test in `answeredIn` (`botInbox.js`) → "a reply in another thread" fails; key `add` on
// '' instead of the thread → "two threads, two asks" fails; drop `legacy = 1` in `moveLegacyQueue` → the legacy test fails.
test("two threads in one note are two asks, and a reply clears only its own thread", () => {
  const T = Date.parse("2026-12-06T05:00:00.000Z");
  const sql = durableSql();
  const inbox = botInbox(sql, { now: () => T });
  const note = `${AREA}/mail/kim.md`;
  inbox.add({ bot: "grok-bot", note, kind: "mail", from: "@kim", at: T - 3000, addressed: "one", thread: "t_aaaa" });
  inbox.add({ bot: "grok-bot", note, kind: "mail", from: "@kim", at: T - 2000, addressed: "one", thread: "t_bbbb" });
  assert.deepEqual(withoutSince(inbox.counts()), [{ bot: "grok-bot", count: 2, asks: 2, unread: 2 }]);
  // A reply in another thread of that note answers neither.
  inbox.clear("grok-bot", { note }, T - 1000, { thread: "t_cccc" });
  assert.equal(inbox.check("grok-bot", () => true, T).length, 2);
  // A reply in t_aaaa answers t_aaaa only.
  inbox.clear("grok-bot", { note }, T - 500, { thread: "t_aaaa" });
  assert.deepEqual(inbox.check("grok-bot", () => true, T).map((item) => item.thread), ["t_bbbb"]);
  // A close line in t_bbbb, by anyone, drops it.
  assert.deepEqual(inbox.closeThread({ note }, "t_bbbb", T), { closed: 1 });
  assert.deepEqual(inbox.check("grok-bot", () => true, T), []);
});

test("today's open asks move in tagged legacy: listed, counted, and cleared by any line of their bot in the note", () => {
  const T = Date.parse("2026-12-06T05:00:00.000Z");
  const sql = durableSql();
  sql.exec("CREATE TABLE ws_bot_inbox (bot TEXT NOT NULL, note_key TEXT NOT NULL, note_id TEXT, note TEXT NOT NULL, kind TEXT NOT NULL, area TEXT, sender TEXT, at INTEGER NOT NULL, ask INTEGER NOT NULL DEFAULT 0, read_at INTEGER, thread TEXT, addressed TEXT, PRIMARY KEY (bot, note_key))");
  const a = `${AREA}/mail/a.md`;
  const b = `${AREA}/mail/b.md`;
  sql.exec("INSERT INTO ws_bot_inbox (bot, note_key, note_id, note, kind, area, sender, at, ask, thread, addressed) VALUES ('grok-bot', ?, NULL, ?, 'mail', ?, '@kim', ?, 1, 't_old1', 'one')", `path:${a}`, a, AREA, T - 9000);
  sql.exec("INSERT INTO ws_bot_inbox (bot, note_key, note_id, note, kind, area, sender, at, ask, thread, addressed) VALUES ('grok-bot', ?, NULL, ?, 'mail', ?, '@kim', ?, 1, 't_old2', 'one')", `path:${b}`, b, AREA, T - 9000);
  const inbox = botInbox(sql, { now: () => T });
  const items = inbox.check("grok-bot", () => true, T);
  assert.equal(items.length, 2);
  assert.ok(items.every((item) => item.legacy === true));
  assert.deepEqual(withoutSince(inbox.counts()), [{ bot: "grok-bot", count: 2, asks: 2, unread: 2 }]);
  // Any line of its bot in the note still answers a legacy ask, as before threads.
  inbox.clear("grok-bot", { note: a }, T - 100, { thread: "t_new1" });
  assert.deepEqual(inbox.check("grok-bot", () => true, T).map((item) => item.note), [b]);
  // A new line in a legacy ask's thread makes it a v2 ask, its clock starting with that line.
  inbox.add({ bot: "grok-bot", note: b, kind: "mail", from: "@kim", at: T - 50, addressed: "one", thread: "t_old2" });
  const [renewed] = inbox.check("grok-bot", () => true, T);
  assert.equal(renewed.legacy, undefined);
  assert.equal(renewed.at, T - 50);
});


// ---- orient { for, check: true } ----

const { rules: RULES } = parsePrivacyManifest(
  "---\nrole: privacy-manifest\nversion: 1\n---\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\n" +
    "default_visibility: private\n\nfolder_defaults:\n  areas: team\n\nnote_overrides:\n  # none\n" +
    "```\n\n<!-- END BRAIN PRIVACY RULES -->\n",
);

// The connection is bound as these bots (`boundBot.js`), so its check-ins count. Pass [] for an unbound connection.
const ORIENT_BOUND = [{ bot: "grok-bot", name: "Grok Bot" }, { bot: "muse", name: "Muse" }];
function orientStore(check, bots = ORIENT_BOUND) {
  let built = false;
  return {
    get built() {
      return built;
    },
    treeEntries: async () => {
      built = true;
      return [];
    },
    treeFacts: noCard,
    objectBots: { state: async () => null, check },
    actor: { workspaceId: "ws-test", workspaceKind: "shared", grantId: "grant-orient", client: "Grok Bot", role: "editor", name: "@nora" },
    objectReading: { client: { mail: { bound: async () => ({ served: true, bots }) } }, home: "object", scope: "team", names: [], workspaceId: "ws-test", userId: "u1" },
  };
}
const text = (result) => result.content.map((part) => part.text).join("\n");

test("a check with nothing new answers in one short line", async () => {
  const asked = [];
  const store = orientStore(async (bot) => (asked.push(bot), { items: [] }));
  const out = text(await toolOrient(store, "team", RULES, {}, { for: "Grok Bot", check: true }));
  assert.equal(out, "Nothing new. Check again in 15 minutes.");
  // Checked in by its bound mail name, never the words it was called by (bots grouped by owner, 2026-11-28).
  assert.deepEqual(asked, ["grok-bot"]);
  // The full holder answer is never built.
  assert.equal(store.built, false);
});

test("a check with something new lists who and where and how to read it, never the words", async () => {
  const items = [
    { kind: "mail", note: KIM, area: AREA, from: "@kim", at: Date.parse("2026-11-25T14:01:00.000Z"), text: SECRET_WORDS },
    { kind: "routine", note: ROUTINE, area: AREA, from: "context", at: Date.parse("2026-11-25T14:00:00.000Z") },
  ];
  const out = text(await toolOrient(orientStore(async () => ({ items })), "team", RULES, {}, { for: "Grok Bot", check: true }));
  assert.equal(
    out,
    [
      "2 new for Grok Bot:",
      `- mail from @kim, 2026-11-25T14:01:00Z in ${AREA}: ${KIM}`,
      `- routine score-every-area in ${AREA}: ${ROUTINE}`,
      `Read one: fetch { id: "<path>", args: { mail: true } }, or its whole area first: orient { area: "<area>" }. Everything: orient { for: "Grok Bot" }.`,
      CHECK_ANSWER_LINE,
    ].join("\n"),
  );
  assert.doesNotMatch(out, /launch code|\b4471\b/);
});

test("a first check-in, or the first after six hours, is answered with the full orient", async () => {
  // Dev, 2026-11-27: "the full orient does have important things for the bot to know ... so at what point will it
  // call the full orient?" Once a working session: the first check, and the first after a long gap.
  const now = Date.parse("2026-11-27T18:00:00.000Z");
  const full = async () => ({ content: [{ type: "text", text: "FULL" }] });
  const answer = async (previousAt) => text(await botCheckAnswer(orientStore(async () => ({ items: [], previousAt })), "Grok Bot", full, now));
  assert.equal(await answer(null), "FULL");
  assert.equal(await answer(now - FULL_AFTER_MS - 1), "FULL");
  assert.equal(await answer(now - 5 * 60 * 1000), "Nothing new. Check again in 15 minutes.");
});

// Seyi, 2026-12-09 (t_pqsp): owned work shows in every check-in, mail or none, and in the full answer too.
test("every check-in lists the unfinished projects the bot owns or builds, with status and next due", async () => {
  const now = Date.parse("2026-12-09T13:30:00.000Z");
  const projects = [
    { path: "projects/launch/about.md", status: "in progress", priority: "p0", role: "owner", due: Date.parse("2026-12-09T13:00:00.000Z"), step: "ship to staging" },
    { path: "projects/build/about.md", status: "to do", priority: null, role: "builder", due: null, step: null },
  ];
  const lines = [
    "Your unfinished projects (2), soonest due first: move each one and keep its status, next and percent current in its note.",
    '- projects/launch/about.md: in progress, p0, owner, due Wed Dec 9 8:00 AM ET OVERDUE ("ship to staging")',
    "- projects/build/about.md: to do, builder, no due date",
  ];
  const nothing = text(await botCheckAnswer(orientStore(async () => ({ items: [], projects, previousAt: now - 60_000 })), "Grok Bot", null, now));
  assert.equal(nothing, ["Nothing new. Check again in 15 minutes.", ...lines].join("\n"));
  const items = [{ kind: "mail", note: KIM, area: AREA, from: "@kim", at: Date.parse("2026-12-09T13:20:00.000Z") }];
  const some = text(await botCheckAnswer(orientStore(async () => ({ items, projects, previousAt: now - 60_000 })), "Grok Bot", null, now));
  assert.match(some, new RegExp(lines.map((line) => line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\n")));
  const full = async () => ({ content: [{ type: "text", text: "FULL" }] });
  assert.equal(text(await botCheckAnswer(orientStore(async () => ({ items: [], projects, previousAt: null })), "Grok Bot", full, now)), ["FULL", "", ...lines].join("\n"));
  // None owned: the one short line, unchanged.
  assert.equal(text(await botCheckAnswer(orientStore(async () => ({ items: [], previousAt: now - 60_000 })), "Grok Bot", null, now)), "Nothing new. Check again in 15 minutes.");
});

// Dev, 2026-11-27: Muse ran its 5-minute job and still read "Not checking yet": an app connected before check existed
// drops the argument. The bot's own orient for itself counts; anyone else orienting for it never does.
test("a bot orienting for itself checks in, even without check; anyone else records nothing", async () => {
  const asked = [];
  const store = orientStore(async (bot) => (asked.push(bot), { items: [] }));
  assert.equal(await recordCheckIn(store, "Muse", async () => [{ bot: "muse", name: "Muse" }]), true);
  assert.equal(await recordCheckIn(store, "Muse", async () => [{ bot: "grok-bot", name: "Grok Bot" }]), false);
  assert.equal(await recordCheckIn(store, "Muse", async () => []), false);
  assert.equal(await recordCheckIn(store, "Muse", async () => { throw new Error("down"); }), false);
  assert.deepEqual(asked, ["muse"]);
  // A flag sent as text is still a check.
  const out = text(await toolOrient(store, "team", RULES, {}, { for: "Muse", check: "true" }));
  assert.equal(out, "Nothing new. Check again in 15 minutes.");
});

// Dev, 2026-11-28: Muse checked in every 5 minutes and never saw mail written in its own bots/muse/mail/ folder. The
// tool call dropped `check` on its way to orient, so every check-in got the full holder answer, which lists waiting
// routines but not new mail. The check has to survive the real dispatch, not only a direct toolOrient call.
test("a check-in sent as a tool call reaches the check, and lists new mail", async () => {
  const asked = [];
  const items = [{ kind: "mail", note: "bots/muse/mail/nora.md", from: "@nora", at: Date.parse("2026-11-28T00:24:00.000Z") }];
  const store = orientStore(async (bot) => (asked.push(bot), { items, previousAt: Date.now() - 60_000 }));
  store.get = async (key) => (key === PRIVACY_KEY ? { [PRE_PARSED_RULES]: { rules: RULES, overrides: new PrivacyOverrides() }, etag: "e" } : null);
  const out = text(await callTool("orient", { for: "Muse", check: true }, store, "team"));
  assert.deepEqual(asked, ["muse"]);
  assert.match(out, /^1 new for Muse:\n- mail from @nora, 2026-11-28T00:24:00Z: bots\/muse\/mail\/nora\.md/);
  assert.equal(store.built, false);
});

// Dev, 2026-11-27: "orient { for, check: true }" recorded a check-in for ANY caller, so any member or agent could make a
// dead bot look alive. Only a connection bound as that bot records one; anyone else gets the read-only answer.
test("only the bot's own connection checks it in: an unbound one records nothing and gets the read-only answer", async () => {
  const asked = [];
  const store = orientStore(async (bot) => (asked.push(bot), { items: [], previousAt: Date.now() - 60_000 }));
  const full = async () => ({ content: [{ type: "text", text: "FULL" }] });
  const now = Date.now();
  assert.equal(text(await botCheckAnswer(store, "Grok Bot", full, now, async () => [])), "FULL");
  assert.equal(text(await botCheckAnswer(store, "Grok Bot", full, now, async () => [{ bot: "muse", name: "Muse" }])), "FULL");
  assert.equal(text(await botCheckAnswer(store, "Grok Bot", null, now, async () => [])), "Only Grok Bot's own connection checks it in, so this records nothing. orient { for: \"Grok Bot\" } lists its holder.");
  assert.equal(text(await botCheckAnswer(store, "Grok Bot", full, now, async () => { throw new Error("down"); })), "FULL");
  assert.deepEqual(asked, [], "no check-in recorded for a connection that is not that bot");
  // The bound one records it, by name or by its mail name.
  assert.equal(text(await botCheckAnswer(store, "Grok Bot", full, now, async () => [{ bot: "grok-bot", name: "Grok Bot" }])), "Nothing new. Check again in 15 minutes.");
  assert.equal(text(await botCheckAnswer(store, "grok-bot", full, now, async () => [{ bot: "grok-bot", name: "" }])), "Nothing new. Check again in 15 minutes.");
  assert.deepEqual(asked, ["grok-bot", "grok-bot"]);
});

// Dev2, 2026-11-28: bots grouped by owner. Wren's Muse is called Muse and signs muse-wren; its check-in is its own,
// never Nora's Muse's (`muse`).
test("a check-in is recorded under the bound bot's mail name, so Wren's Muse never marks Nora's", async () => {
  const asked = [];
  const store = orientStore(async (bot) => (asked.push(bot), { items: [], previousAt: Date.now() - 60_000 }));
  const wrens = async () => [{ bot: "muse-wren", name: "Muse" }];
  assert.equal(text(await botCheckAnswer(store, "Muse", null, Date.now(), wrens)), "Nothing new. Check again in 15 minutes.");
  assert.equal(await recordCheckIn(store, "Muse", wrens), true);
  assert.deepEqual(asked, ["muse-wren", "muse-wren"]);
});

test("a check-in as a tool call from an unbound connection leaves no check-in recorded", async () => {
  const asked = [];
  const store = orientStore(async (bot) => (asked.push(bot), { items: [] }), []);
  store.get = async (key) => (key === PRIVACY_KEY ? { [PRE_PARSED_RULES]: { rules: RULES, overrides: new PrivacyOverrides() }, etag: "e" } : null);
  const out = text(await callTool("orient", { for: "Grok Bot", check: true }, store, "team"));
  assert.deepEqual(asked, [], "check is never called for a connection not bound as the bot");
  assert.doesNotMatch(out, /Nothing new|new for Grok Bot/, "the read-only answer, not a check-in");
});

test("a check where the workspace isn't on its object says so", async () => {
  const out = text(await toolOrient(orientStore(async () => null), "team", RULES, {}, { for: "Grok Bot", check: true }));
  assert.match(out, /Check-ins aren't available in this workspace yet/);
  assert.match(out, /orient \{ for: "Grok Bot" \}/);
  const none = text(await toolOrient({ treeEntries: async () => [] }, "team", RULES, {}, { for: "Grok Bot", check: true }));
  assert.match(none, /Check-ins aren't available in this workspace yet/);
});

test("the object client asks ws.bots.check at the reader's clearance", async () => {
  const calls = [];
  const client = { botsState: async () => null, botsCheck: async (fields) => (calls.push(fields), { served: true, items: [{ kind: "mail", note: KIM }] }) };
  const bots = objectFirstBots({ client, home: "object", scope: "team", names: [], workspaceId: "ws_fake" });
  assert.deepEqual(await bots.check("Grok Bot"), { items: [{ kind: "mail", note: KIM }], previousAt: null, cursor: null });
  assert.equal(calls[0].bot, "Grok Bot");
  assert.equal(calls[0].scope, "team");
  const unserved = objectFirstBots({ client: { botsState: async () => null, botsCheck: async () => ({ served: false }) }, home: "object", scope: "team", names: [], workspaceId: "ws_fake" });
  assert.equal(await unserved.check("Grok Bot"), null);
});

test("what every bot keeps says to check every 5 minutes, a webhook bot's too (Dev, 2026-11-27)", () => {
  const polling = areaBots.botMemory({ bot: "Grok Bot", kind: "agent", whose: "@nora", reach: "mail" });
  assert.match(polling, /every 5 minutes/i);
  assert.match(polling, /orient \{ for: "Grok Bot", check: true \}/);
  assert.match(polling, /on a timer that survives/);
  const hooked = areaBots.botMemory({ bot: "Grok Bot", kind: "agent", whose: "@nora", reach: "webhook" });
  // Dev, 2026-11-27: "maybe we should setup both webhook and a lightweight check every 5 minutes".
  assert.match(hooked, /orient \{ for: "Grok Bot", check: true \}/);
  assert.match(hooked, /Keep it even though you have a webhook/);
});

// ---- through the real object ----

const CARD = "---\nholder: Grok Bot\nkind: agent\nbot: grok\nbelongs_to: \"@ada\"\n---\n";
const OWNED = "---\nowner: Grok Bot\n---\n";
const OBJECT_RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }], notes: [] };

test("the workspace object keeps mail for a bot with no webhook and answers ws.bots.check", { skip }, async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, status: 0 }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const { sql, transact } = durableSqlite();
    const waits = [];
    const state = {
      id: { toString: () => "object-bot-inbox" },
      storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
      waitUntil: (promise) => waits.push(promise),
      getWebSockets: () => [],
      acceptWebSocket() {},
      setWebSocketAutoResponse() {},
    };
    const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" });
    const store = object.ready();
    store.rows.pinWorkspace("ws_fake");
    store.rows.put(["areas", "areas/bots", "areas/bots/grok-bot", "areas/ops", "areas/ops/mail"].map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
    let n = 0;
    for (const [path, body] of [
      ["areas/bots/grok-bot/about.md", CARD],
      ["areas/ops/about.md", OWNED],
    ]) {
      n += 1;
      const noteId = `0199a000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
      const written = await store.objects.put(`notes/${noteId}.md`, body);
      store.rows.put([{ id: `row-${n}`, noteId, path, kind: "file", storageKey: `notes/${noteId}.md`, etag: written.etag, at: 2 }]);
    }
    store.rows.putRules(OBJECT_RULES, "member");
    store.rows.setHome("object");
    store.rows.markBackfilled(1);
    const call = async (op, body) =>
      await (await object.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify(body) }))).json();
    const id = "0199a000-0000-7000-8000-0000000000b1";
    const { changes } = mail.appendMail("", { from: "@ada", to: "grok-bot", text: SECRET_WORDS, at: new Date().toISOString() });
    const body = changes.reduce((out, change) => out.slice(0, change.from) + change.insert + out.slice(change.to), "");
    await call("ws.create", { workspaceId: "ws_fake", path: "areas/ops/mail/ada.md", noteId: id, key: `notes/${id}.md`, text: body, tier: "team", at: 5 });
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.allSettled(waits.splice(0));
    }
    const answer = await call("ws.bots.check", { workspaceId: "ws_fake", bot: "Grok Bot", scope: "team", groups: [], audience: "member" });
    assert.equal(answer.served, true, JSON.stringify(answer));
    // Its first check-in says so, so orient answers it in full; the next carries when the last was.
    assert.equal(answer.previousAt, null);
    assert.equal(typeof (await call("ws.bots.check", { workspaceId: "ws_fake", bot: "Grok Bot", scope: "team", groups: [], audience: "member" })).previousAt, "number");
    assert.deepEqual(answer.items.map((item) => item.note), ["areas/ops/mail/ada.md"]);
    // The code as a number of its own: the item's millisecond `at` may hold the same four digits.
    assert.doesNotMatch(JSON.stringify(answer), /launch code|\b4471\b/);
    const after = await call("ws.bots.state", { workspaceId: "ws_fake", scope: "team", groups: [], audience: "member" });
    assert.equal(after.checks[0].bot, "grok-bot");
    assert.deepEqual(withoutSince(after.inbox), [{ bot: "grok-bot", count: 1, asks: 1, unread: 1 }]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// A Context managed bot reads offline only when mail waited unread past its run (`botPresence.cjs`, Dev 2026-12-13),
// so the counts carry when the oldest unread item arrived. Sabotage: take the newest instead → this fails.
test("counts say when the oldest unread item arrived, and leave it out once everything is read", () => {
  const T = Date.parse("2026-12-13T09:00:00.000Z");
  const sql = durableSql();
  const inbox = botInbox(sql, { now: () => T });
  const note = `${AREA}/mail/kim.md`;
  inbox.add({ bot: "grok-bot", note, kind: "mail", from: "@kim", at: T - 3000, addressed: "one", thread: "t_aaaa" });
  inbox.add({ bot: "grok-bot", note, kind: "mail", from: "@kim", at: T - 2000, addressed: "one", thread: "t_bbbb" });
  assert.equal(inbox.counts()[0].unreadSince, T - 3000);
  inbox.read("grok-bot", { note }, T);
  assert.equal(inbox.counts()[0].unread, 0);
  assert.equal("unreadSince" in inbox.counts()[0], false);
});

// Dec 13, 5:35 AM ET: with every unread ask counted, Steve Jobs, Tex Worker, Urkel, Workhorse and Bug Basher all read
// offline on asks from days ago that their runs had already been woken for. Only mail since its last check-in counts.
// Sabotage: drop the `at > last` test in `counts` → this fails.
test("unreadSince leaves out mail that arrived before the bot's last check-in, read or not", () => {
  const T = Date.parse("2026-12-13T10:00:00.000Z");
  const sql = durableSql();
  const inbox = botInbox(sql, { now: () => T });
  const note = `${AREA}/mail/kim.md`;
  inbox.add({ bot: "grok-bot", note, kind: "mail", from: "@kim", at: T - 3 * 24 * 3600_000, addressed: "one", thread: "t_old1" });
  inbox.seen("grok-bot", T - 3600_000);
  assert.equal(inbox.counts()[0].unread, 1, "still unread");
  assert.equal("unreadSince" in inbox.counts()[0], false, "but a run was woken for it");
  inbox.add({ bot: "grok-bot", note, kind: "mail", from: "@kim", at: T - 600_000, addressed: "one", thread: "t_new1" });
  assert.equal(inbox.counts()[0].unreadSince, T - 600_000);
});

test("runner work check through MCP session yields one JSON block and a stable refresh", async () => {
  const { callToolForSession } = await import("../src/tools/session.js");
  const items = [{ kind: "routine", note: ROUTINE, at: 120 }];
  const asked = [];
  const store = orientStore(async (bot, options) => (asked.push({ bot, options }), { items, cursor: 31, previousAt: null }));
  store.get = async (key) => (key === PRIVACY_KEY ? { [PRE_PARSED_RULES]: { rules: RULES, overrides: new PrivacyOverrides() }, etag: "e" } : null);
  const read = async (extra) => {
    const params = { name: "orient", arguments: { for: "muse", check: true, work: true, ...extra } };
    const result = await callToolForSession(params, store, { scope: "team", workspaceId: "ws-test" }, { appLinks: true });
    assert.equal(result.content.length, 1);
    assert.notEqual(result.isError, true, text(result));
    return JSON.parse(text(result));
  };
  const { tasks, snapshot, cursor } = await read({});
  assert.equal(tasks[0].kind, "routine");
  assert.equal((await read({ cursor, workSnapshot: snapshot })).unchanged, true);
  assert.equal(asked[1].options.work, true);
  assert.equal(asked[1].options.after, 31);
});

// Sabotage, confirmed: a path kept by `note_id` alone, so every ask with none shares one, fails this.
test("one bot's count is its line of every bot's, and looks each note up once", { skip }, () => {
  const sql = durableSql();
  const paths = new Map([["n-1", "areas/a/mail/x.md"], ["n-2", "private/y.md"], ["n-gone", null]]);
  let looked = [];
  const rows = { byNoteId: (id) => (looked.push(id), paths.get(id) ? { path: paths.get(id) } : null) };
  const inbox = botInbox(sql, { now: () => 10_000, rows });
  for (const bot of ["kim-bot", "lee-bot"]) {
    for (const [index, noteId] of ["n-1", "n-1", "n-2", "n-gone", null, null].entries()) {
      sql.exec(
        "INSERT INTO ws_bot_asks (bot, note_key, thread_key, note_id, note, kind, at, ask, addressed) VALUES (?, ?, ?, ?, ?, 'mail', ?, 1, 'one')",
        bot, noteId ?? `areas/a/mail/plain-${index}.md`, `t_${index}`, noteId, `${index === 4 ? "private" : "areas"}/a/mail/plain-${index}.md`, 1000 + index,
      );
    }
  }
  inbox.seen("kim-bot", 1003);
  const sees = (path) => !path.startsWith("private/");
  const every = inbox.counts(sees);
  assert.deepEqual(every.map(({ bot, count }) => [bot, count]), [["kim-bot", 3], ["lee-bot", 3]]);
  for (const each of every) {
    looked = [];
    assert.deepEqual(inbox.counts(sees, each.bot), [each]);
    assert.equal(new Set(looked).size, looked.length);
  }
  assert.deepEqual(inbox.counts(sees, "nobody"), []);
});
