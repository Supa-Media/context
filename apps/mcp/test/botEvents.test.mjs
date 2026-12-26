// The bots' mail history (`src/workspaceStore/botEvents.js`, written by `botInbox.js`) and the won't-reply close
// (`src/tools/notes/mailClose.js`, `ws.bots.close`), from projects/legible-messaging-state (Seyi, 2026-12-01: "a lot of
// times seats are silent because they arent getting mail properly ... giving agents the ability to mark things as wont
// reply"). And the one kind mapping (`src/mail/kinds.js`). Fake values only.
//
// Sabotage: drop `events.record` from `botInbox.js` `add` → "every line that reaches a bot is logged" fails; drop the
// `judge.sees(row)` check from `ws.bots.close` in `serve.js` → "a reader who can't see the note closes nothing" fails;
// drop `bot` from `mail/reads.js` → mailReads.test.mjs "a bound bot's login reads as the bot" fails; make `deliveredKind`
// return the kind unchanged → the kind tests fail.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { areaRoutinesWatch } from "../src/workspaceStore/areaRoutines.js";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { botEvents, BOT_EVENTS_KEPT_MS, lastActs, OWN_ACTS } from "../src/workspaceStore/botEvents.js";
import { deliveredKind } from "../src/mail/kinds.js";
import { mailFrom } from "../src/machines/jobRoutes.js";
import { toolCloseMail } from "../src/tools/notes/mailClose.js";
import { isMailFeedback, toolGiveFeedback } from "../src/tools/notes/mailFeedback.js";
import { botFeedback } from "../src/workspaceStore/botFeedback.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { durableSqlite } from "./durableSqlite.mjs";

/** The counts without `unreadSince`, which carries clock times; its own test checks it. */
const withoutSince = (rows) => rows.map(({ unreadSince, ...rest }) => rest);

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

const AREA = "areas/operations/Scorecard";
const KIM = `${AREA}/mail/kim.md`;
const TASK = "projects/launch/task.md";
const SECRET_WORDS = "The launch code is 4471";

function withMail(text, entry) {
  const { changes, error } = mail.appendMail(text, entry);
  assert.equal(error, undefined);
  let out = text;
  for (const change of changes) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return out;
}

/** Scorecard held by Grok Bot, with no webhook. */
function world() {
  let clock = Date.parse("2026-11-25T12:00:00.000Z");
  const notes = new Map();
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
  const { sql } = durableSqlite();
  const routines = areaRoutinesWatch(sql, { rows, objects, facts, findAreasRoot: () => "areas", tell: () => ({ ok: false, status: 0 }), defer: (work) => work(), now: () => clock });
  const mailWatch = botMailWatch(sql, { rows, objects, facts, routines, tell: () => {}, defer: () => {}, now: () => clock });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    routines.noted(`notes/${id}.md`, { changed: true });
    mailWatch.noted(`notes/${id}.md`, { changed: true });
    mailWatch.drain();
  };
  const events = () => routines.inbox.events.of("grok-bot").map(({ event, mailKind, by, where }) => ({ event, mailKind, ...(by ? { by } : {}), ...(where ? { where } : {}) }));
  return { routines, save, notes, props, events, at: (iso) => (clock = Date.parse(iso)) };
}

test("every line that reaches a bot is logged as asked, with its kind, and counted on its day", { skip }, () => {
  const w = world();
  w.save("k1", KIM, withMail("", { from: "@kim", text: SECRET_WORDS, at: "2026-11-25T12:00:00.000Z" }));
  w.at("2026-11-25T12:01:00.000Z");
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "@kim", text: "Can you score it?", mailKind: "ask", at: "2026-11-25T12:01:00.000Z" }));
  assert.deepEqual(w.events(), [
    { event: "asked", mailKind: "note" },
    { event: "asked", mailKind: "ask" },
  ]);
  assert.deepEqual(w.routines.inbox.events.days({ bot: "grok-bot" }), [{ bot: "grok-bot", day: "2026-11-25", asked: 2, asks: 1, directed: 0, read: 0, answered: 0, closed: 0 }]);
  // Never a message's words, in any event.
  assert.doesNotMatch(JSON.stringify(w.routines.inbox.events.of("grok-bot")), /launch code|\b4471\b|score it/);
});

test("each asked line keeps whom it went to, so a line to one named bot counts as an ask (Billy, 2026-12-01)", { skip }, () => {
  const w = world();
  w.save("k1", KIM, withMail("", { from: "@kim", to: "everyone", text: "FYI", at: "2026-11-25T12:00:00.000Z" }));
  w.at("2026-11-25T12:01:00.000Z");
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { kind: "joined", from: "grok-bot", at: "2026-11-25T12:00:30.000Z" }));
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "@kim", to: "grok-bot", text: "Can you score it?", at: "2026-11-25T12:01:00.000Z" }));
  const asked = w.routines.inbox.events.of("grok-bot").filter((each) => each.event === "asked");
  assert.deepEqual(asked.map(({ mailKind, addressed }) => ({ mailKind, addressed })), [
    { mailKind: "note", addressed: "everyone" },
    { mailKind: "note", addressed: "one" },
  ]);
  assert.equal(w.routines.inbox.events.days({ bot: "grok-bot" })[0].directed, 1);
});

test("a log made before addressed was kept gains the columns and keeps its rows", { skip }, () => {
  const { sql } = durableSqlite();
  sql.exec("CREATE TABLE ws_bot_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, bot TEXT NOT NULL, event TEXT NOT NULL, note_key TEXT NOT NULL, note TEXT NOT NULL, mail_kind TEXT, sender TEXT, by TEXT, where_to TEXT, reason TEXT, at INTEGER NOT NULL)");
  sql.exec("CREATE TABLE ws_bot_days (bot TEXT NOT NULL, day TEXT NOT NULL, asked INTEGER NOT NULL DEFAULT 0, asks INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0, closed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (bot, day))");
  sql.exec("INSERT INTO ws_bot_events (bot, event, note_key, note, mail_kind, at) VALUES ('grok-bot', 'asked', 'k', 'a.md', 'note', 1)");
  sql.exec("INSERT INTO ws_bot_days (bot, day, asked) VALUES ('grok-bot', '1970-01-01', 1)");
  const log = botEvents(sql, { now: () => 1000 });
  assert.equal(log.of("grok-bot")[0].addressed, null);
  log.record({ bot: "grok-bot", event: "asked", noteKey: "k", note: "a.md", mailKind: "note", addressed: "one", at: 2 });
  assert.deepEqual(log.days({ bot: "grok-bot" })[0], { bot: "grok-bot", day: "1970-01-01", asked: 2, asks: 0, directed: 1, read: 0, answered: 0, closed: 0 });
  assert.equal(log.record({ bot: "grok-bot", event: "asked", noteKey: "k", note: "a.md", addressed: "some" }), false);
});

test("an interrupt that reaches a bot is an ask in its queue and its log", { skip }, () => {
  const w = world();
  w.save("k1", KIM, withMail("", { from: "@kim", to: "grok-bot", text: "Stop and read this.", mailKind: "interrupt", at: "2026-11-25T12:00:00.000Z" }));
  assert.equal(w.routines.inbox.check("Grok Bot")[0].ask, true);
  assert.deepEqual(w.events(), [{ event: "asked", mailKind: "ask" }]);
});

test("the bot's read is logged once per arrival, and its answer is logged as answered", { skip }, () => {
  const w = world();
  w.save("k1", KIM, withMail("", { from: "@kim", to: "grok-bot", text: "Hi", at: "2026-11-25T12:00:00.000Z" }));
  w.at("2026-11-25T12:02:00.000Z");
  w.routines.inbox.read("Grok Bot", { noteId: "k1", note: KIM });
  w.routines.inbox.read("Grok Bot", { noteId: "k1", note: KIM });
  // Someone else's read of the note is not the bot's.
  w.routines.inbox.read("muse", { noteId: "k1", note: KIM });
  w.at("2026-11-25T12:03:00.000Z");
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "@kim", to: "grok-bot", text: "Still there?", at: "2026-11-25T12:03:00.000Z", replyTo: "2026-11-25T12:00:00.000Z" }));
  w.at("2026-11-25T12:04:00.000Z");
  w.routines.inbox.read("Grok Bot", { noteId: "k1", note: KIM });
  w.at("2026-11-25T12:05:00.000Z");
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "grok-bot", text: "Yes.", used: 1, at: "2026-11-25T12:05:00.000Z", replyTo: "2026-11-25T12:00:00.000Z" }));
  // The two lines are sent to Grok Bot by name, so each row is owed and its ask flag is 1: its reads and answer log as
  // asks, as they always did for a line to one named bot (`botInbox.js` `add`). The asked lines keep the sender's tag.
  assert.deepEqual(w.events(), [
    { event: "asked", mailKind: "note" },
    { event: "read", mailKind: "ask" },
    { event: "asked", mailKind: "note" },
    { event: "read", mailKind: "ask" },
    { event: "answered", mailKind: "ask" },
  ]);
  assert.deepEqual(w.routines.inbox.check("Grok Bot"), []);
  // An answer with nothing waiting logs nothing.
  w.at("2026-11-25T12:06:00.000Z");
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "grok-bot", text: "And done.", used: 1, at: "2026-11-25T12:06:00.000Z" }));
  assert.equal(w.events().length, 5);
});

test("a won't-reply close empties the bot's queue, logs who and where, and closes nothing twice", { skip }, () => {
  const w = world();
  w.save("k1", KIM, withMail("", { from: "@kim", to: "grok-bot", text: "Thanks!", at: "2026-11-25T12:00:00.000Z" }));
  assert.deepEqual(w.routines.inbox.close("Grok Bot", { noteId: "k1", note: KIM }, { where: "projects/x/plan.md", reason: "no reply needed" }), { closed: 1 });
  assert.deepEqual(w.routines.inbox.check("Grok Bot"), []);
  assert.deepEqual(w.routines.inbox.close("Grok Bot", { noteId: "k1", note: KIM }), { closed: 0 });
  const closed = w.routines.inbox.events.of("grok-bot").filter((each) => each.event === "closed");
  assert.equal(closed.length, 1);
  assert.equal(closed[0].by, "bot");
  assert.equal(closed[0].where, "projects/x/plan.md");
  assert.equal(closed[0].reason, "no reply needed");
  // Another bot closes none of Grok Bot's items.
  w.save("k1", KIM, withMail(w.notes.get("k1").text, { from: "@kim", to: "grok-bot", text: "One more.", at: "2026-11-25T12:01:00.000Z" }));
  assert.deepEqual(w.routines.inbox.close("muse", { noteId: "k1", note: KIM }), { closed: 0 });
  assert.equal(w.routines.inbox.check("Grok Bot").length, 1);
});

test("an ask closed by the finished work it linked is logged as closed by work, naming that note", { skip }, () => {
  const w = world();
  w.save("t1", TASK, "---\nstatus: doing\n---\nShip it.\n");
  w.save("k1", KIM, withMail("", { from: "@kim", to: "grok-bot", text: `Please finish [[${TASK.replace(/\.md$/, "")}]]`, mailKind: "ask", at: "2026-11-25T12:00:00.000Z" }));
  assert.equal(w.routines.inbox.check("Grok Bot").length, 1);
  w.props.set(TASK, { status: "done" });
  w.at("2026-11-25T13:00:00.000Z");
  w.save("t1", TASK, "---\nstatus: done\n---\nShipped.\n");
  assert.deepEqual(w.routines.inbox.check("Grok Bot"), []);
  assert.deepEqual(w.events().pop(), { event: "closed", mailKind: "ask", by: "work", where: TASK });
});

test("the log refuses a malformed event and keeps the day's counts when old events go", { skip }, () => {
  const { sql } = durableSqlite();
  let clock = Date.parse("2025-01-01T00:00:00.000Z");
  const log = botEvents(sql, { now: () => clock });
  assert.equal(log.record({ bot: "grok-bot", event: "shouted", noteKey: "k", note: "a.md" }), false);
  assert.equal(log.record({ bot: "grok-bot", event: "closed", noteKey: "k", note: "a.md", by: "someone" }), false);
  assert.equal(log.record({ bot: "grok-bot", event: "asked", noteKey: "k", note: "a.md", mailKind: "note" }), true);
  clock += BOT_EVENTS_KEPT_MS + 1;
  // The 101st write after the first prunes; the first prunes too.
  for (let i = 0; i < 101; i++) log.record({ bot: "grok-bot", event: "asked", noteKey: "k", note: "a.md", mailKind: "note" });
  assert.equal(log.of("grok-bot").length, 101);
  assert.equal(log.days({ bot: "grok-bot", sinceDay: "2025-01-01" })[0].asked, 1);
});

test("an interrupt is an ask wherever it is handed on (mail/kinds.js)", () => {
  assert.equal(deliveredKind("interrupt"), "ask");
  assert.equal(deliveredKind("ask"), "ask");
  assert.equal(deliveredKind("note"), "note");
  assert.equal(deliveredKind(undefined), "note");
  assert.deepEqual(mailFrom({ from: "tex", kind: "interrupt" }), { from: "tex", kind: "ask" });
  assert.deepEqual(mailFrom({ from: "tex", kind: "ask" }), { from: "tex", kind: "ask" });
  assert.deepEqual(mailFrom({ from: "tex" }), { from: "tex", kind: "note" });
  assert.equal(mailFrom({ from: "tex", kind: "shout" }), null);
});

test("closing mail needs a connection bound as a bot", { skip }, async () => {
  const store = { actor: { userId: "u1", clientId: "c1", clientName: "Grok Bot" } };
  const refused = await toolCloseMail(store, null, null, null, { path: KIM, mail: { close: true } });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /bound as no bot/);
  const mixed = await toolCloseMail(store, null, null, null, { path: KIM, mail: { close: true, text: "ok" } });
  assert.match(mixed.content[0].text, /drop text/);
  const helper = await toolCloseMail({ actor: { helper: { name: "x" } } }, null, null, null, { path: KIM, mail: { close: true } });
  assert.match(helper.content[0].text, /helper/);
});

// ---- through the real object ----

const CARD = "---\nholder: Grok Bot\nkind: agent\nbot: grok\nbelongs_to: \"@ada\"\n---\n";
const OWNED = "---\nowner: Grok Bot\n---\n";
const OBJECT_RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "areas/secret", visibility: "private" }], notes: [] };

async function objectWorld() {
  const { sql, transact } = durableSqlite();
  const waits = [];
  const state = {
    id: { toString: () => "object-bot-events" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => waits.push(promise),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" });
  const store = object.ready();
  store.rows.pinWorkspace("ws_fake");
  store.rows.put(["areas", "areas/bots", "areas/bots/grok-bot", "areas/ops", "areas/ops/mail", "areas/secret", "areas/secret/mail"].map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
  let n = 0;
  for (const [path, body] of [
    ["areas/bots/grok-bot/about.md", CARD],
    ["areas/ops/about.md", OWNED],
    ["areas/secret/about.md", OWNED],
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
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.allSettled(waits.splice(0));
    }
  };
  const create = async (path, id, tier) => {
    const { changes } = mail.appendMail("", { from: "@ada", to: "grok-bot", text: SECRET_WORDS, at: new Date().toISOString() });
    const body = changes.reduce((out, change) => out.slice(0, change.from) + change.insert + out.slice(change.to), "");
    await call("ws.create", { workspaceId: "ws_fake", path, noteId: id, key: `notes/${id}.md`, text: body, tier, at: 5 });
    await settle();
  };
  return { store, sql, call, create };
}

const TEAM = { workspaceId: "ws_fake", scope: "team", groups: [], audience: "member" };
const OWNER = { workspaceId: "ws_fake", scope: "private", groups: [], audience: "member" };

test("through the object: a bound bot's read marks its mail read, and a close leaves its queue", { skip }, async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, status: 0 }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const w = await objectWorld();
    await w.create("areas/ops/mail/ada.md", "0199a000-0000-7000-8000-0000000000b1", "team");
    const events = () => w.store.areaRoutines.inbox.events.of("grok-bot").map((each) => each.event);
    assert.deepEqual(events(), ["asked"]);
    const inbox = async (who) => (await w.call("ws.bots.state", who)).inbox;
    assert.deepEqual(withoutSince(await inbox(TEAM)), [{ bot: "grok-bot", count: 1, asks: 1, unread: 1 }]);
    // A read whose client only calls itself Grok Bot marks nothing.
    await w.call("ws.mail.read", { ...TEAM, path: "areas/ops/mail/ada.md", reader: "ai:u1:c1", by: "ai", clientName: "Grok Bot" });
    assert.deepEqual(events(), ["asked"]);
    // The bound bot's read does.
    await w.call("ws.mail.read", { ...TEAM, path: "areas/ops/mail/ada.md", reader: "ai:u1:c1", by: "ai", clientName: "Grok Bot", bot: "grok-bot" });
    assert.deepEqual(events(), ["asked", "read"]);
    assert.deepEqual(await inbox(TEAM), [{ bot: "grok-bot", count: 1, asks: 1, unread: 0 }], "read, still unreplied");
    const closed = await w.call("ws.bots.close", { ...TEAM, bot: "grok-bot", path: "areas/ops/mail/ada.md", where: "https://github.example.test/pr/1" });
    assert.deepEqual(closed, { served: true, closed: 1, pinned: [] });
    assert.deepEqual(events(), ["asked", "read", "closed"]);
    const check = await w.call("ws.bots.check", { ...TEAM, bot: "Grok Bot" });
    assert.deepEqual(check.items, []);
    assert.doesNotMatch(JSON.stringify(w.store.areaRoutines.inbox.events.of("grok-bot")), /launch code|\b4471\b/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("through the object: a reader who can't see the note closes nothing, and learns nothing", { skip }, async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, status: 0 }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const w = await objectWorld();
    await w.create("areas/secret/mail/ada.md", "0199a000-0000-7000-8000-0000000000c1", "private");
    const waiting = await w.call("ws.bots.check", { ...OWNER, bot: "Grok Bot" });
    assert.equal(waiting.items.length, 1, JSON.stringify(waiting));
    const refused = await w.call("ws.bots.close", { ...TEAM, bot: "grok-bot", path: "areas/secret/mail/ada.md" });
    const missing = await w.call("ws.bots.close", { ...TEAM, bot: "grok-bot", path: "areas/secret/mail/nobody.md" });
    assert.deepEqual(refused, { served: true, closed: 0 });
    assert.deepEqual(refused, missing, "a hidden note answers as a missing one");
    assert.equal((await w.call("ws.bots.check", { ...OWNER, bot: "Grok Bot" })).items.length, 1);
    // A reader who can't see the note sees no count for it, unread or not.
    assert.deepEqual((await w.call("ws.bots.state", TEAM)).inbox, []);
    // Nor any scorecard for it; the card comes only when the app's bot page asks for it.
    assert.equal((await w.call("ws.bots.state", OWNER)).scorecards, undefined);
    assert.deepEqual((await w.call("ws.bots.state", { ...TEAM, scorecards: true })).scorecards, []);
    const [card] = (await w.call("ws.bots.state", { ...OWNER, scorecards: true })).scorecards;
    assert.equal(card.bot, "grok-bot");
    // The line is to Grok Bot by name, so it is a request the card counts (Billy's rule), not a note to everyone.
    assert.deepEqual({ requests: card.windows[0].requests, notes: card.windows[0].notes }, { requests: 1, notes: 0 });
    assert.doesNotMatch(JSON.stringify(card), /launch code|\b4471\b|areas\/secret/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---- peer kudos and critiques (`src/workspaceStore/botFeedback.js`, projects/bot-scorecard) ----
// Sabotage: drop the `judge.sees(row)` check from `ws.bots.feedback` → "evidence a giver can't read keeps nothing"
// fails; drop the day check in `botFeedback.give` → "one per bot a day" fails; return `feedback` from `state` without
// the flag → "only when asked" fails.

test("feedback keeps one kudos or critique per giver and bot a New York day, with a reason, never to itself", { skip }, () => {
  let clock = Date.parse("2026-12-01T15:00:00.000Z");
  const { sql } = durableSqlite();
  const kept = botFeedback(sql, { now: () => clock });
  const one = { giver: "speed", recipient: "grok-bot", kind: "kudos", reason: "Fixed the chart fast", evidence: "areas/ops/mail/speed.md" };
  assert.deepEqual(kept.give(one), { given: true, day: "2026-12-01" });
  assert.deepEqual(kept.give({ ...one, kind: "critique" }), { given: false, why: "already" }, "one item a pair a day, either kind");
  assert.deepEqual(kept.give({ ...one, giver: "grok-bot", recipient: "speed" }), { given: true, day: "2026-12-01" }, "each direction is its own");
  assert.deepEqual(kept.give({ ...one, recipient: "speed" }), { given: false, why: "self" });
  assert.deepEqual(kept.give({ ...one, recipient: "finance", reason: "  " }), { given: false, why: "invalid" });
  assert.deepEqual(kept.give({ ...one, recipient: "finance", kind: "stars" }), { given: false, why: "invalid" });
  // 03:00 UTC on Dec 2 is still Dec 1 in New York; 05:30 UTC is Dec 2.
  clock = Date.parse("2026-12-02T03:00:00.000Z");
  assert.equal(kept.give(one).why, "already");
  clock = Date.parse("2026-12-02T05:30:00.000Z");
  assert.deepEqual(kept.give({ ...one, kind: "critique", link: "https://ci.example.test/run/1" }), { given: true, day: "2026-12-02" });
  const all = kept.list();
  assert.deepEqual(all.map(({ giver, recipient, kind, day }) => `${giver}>${recipient} ${kind} ${day}`), ["speed>grok-bot critique 2026-12-02", "grok-bot>speed kudos 2026-12-01", "speed>grok-bot kudos 2026-12-01"]);
  assert.equal(all[0].link, "https://ci.example.test/run/1");
  assert.deepEqual(kept.list({ sees: (path) => path !== "areas/ops/mail/speed.md" }), []);
});

test("giving feedback needs a bound bot, its own name, a reason, and one kind", { skip }, async () => {
  const store = { actor: { userId: "u1", clientId: "c1", clientName: "Grok Bot" } };
  const unbound = await toolGiveFeedback(store, null, null, null, { path: KIM, mail: { kudos: "speed", reason: "Quick" } });
  assert.match(unbound.content[0].text, /bound as no bot/);
  assert.match((await toolGiveFeedback(store, null, null, null, { path: KIM, mail: { kudos: "speed" } })).content[0].text, /reason is required/);
  assert.match((await toolGiveFeedback(store, null, null, null, { path: KIM, mail: { kudos: "speed", critique: "speed", reason: "x" } })).content[0].text, /not both/);
  assert.match((await toolGiveFeedback(store, null, null, null, { path: KIM, mail: { kudos: "speed", reason: "x", text: "hi" } })).content[0].text, /drop text/);
  const helper = await toolGiveFeedback({ actor: { helper: { name: "x" } } }, null, null, null, { path: KIM, mail: { critique: "speed", reason: "Late" } });
  assert.match(helper.content[0].text, /helper/);
  assert.equal(isMailFeedback({ kudos: "speed" }), true);
  assert.equal(isMailFeedback({ close: true }), false);
});

test("through the object: feedback is kept against evidence the giver can read, and read back only when asked", { skip }, async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, status: 0 }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const w = await objectWorld();
    await w.create("areas/ops/mail/ada.md", "0199a000-0000-7000-8000-0000000000d1", "team");
    await w.create("areas/secret/mail/ada.md", "0199a000-0000-7000-8000-0000000000d2", "private");
    const give = async (who, over) => await w.call("ws.bots.feedback", { ...who, giver: "speed", to: "Grok Bot", kind: "kudos", reason: "Answered in minutes", path: "areas/ops/mail/ada.md", ...over });
    assert.deepEqual(await give(TEAM, { path: "areas/secret/mail/ada.md" }), { served: true, given: false, why: "invalid" }, "evidence a giver can't read keeps nothing");
    assert.deepEqual(await give(TEAM, { to: "nobody-here" }), { served: true, given: false, why: "no_bot" });
    const given = await give(TEAM);
    assert.equal(given.given, true, JSON.stringify(given));
    assert.deepEqual(await give(TEAM, { kind: "critique" }), { served: true, given: false, why: "already" });
    assert.equal((await w.call("ws.bots.state", OWNER)).feedback, undefined, "only when asked");
    const [kept] = (await w.call("ws.bots.state", { ...OWNER, feedback: true })).feedback;
    assert.deepEqual({ giver: kept.giver, recipient: kept.recipient, kind: kept.kind, evidence: kept.evidence }, { giver: "speed", recipient: "grok-bot", kind: "kudos", evidence: "areas/ops/mail/ada.md" });
    // Kept outside every note: no note's text holds it.
    for (const id of ["0199a000-0000-7000-8000-0000000000d1", "0199a000-0000-7000-8000-0000000000d2"]) {
      const text = new TextDecoder().decode((await w.store.objects.get(`notes/${id}.md`))?.body ?? new Uint8Array());
      assert.doesNotMatch(text, /Answered in minutes/);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

// Seyi, 2026-12-04: a close line in a thread, by the bot or anyone, drops what waited there, logged as `by: "thread"`.
test("a close closed by its thread is an event the log keeps (by: thread)", { skip }, () => {
  const { sql } = durableSqlite();
  const log = botEvents(sql, { now: () => 1000 });
  assert.equal(log.record({ bot: "grok-bot", event: "closed", noteKey: "k", note: "a.md", mailKind: "ask", by: "thread", at: 2 }), true);
  assert.equal(log.record({ bot: "grok-bot", event: "closed", noteKey: "k", note: "a.md", mailKind: "ask", by: "someone", at: 2 }), false);
  assert.deepEqual(log.of("grok-bot").map((each) => each.by), ["thread"]);
});

// Antigravity's CTO ruling (t_52bp, 2026-12-16): a lifecycle sheet is a file (`files/<id>.csv`), and its asks are keyed
// by the row's id, so a dead-letter owner's close there finds them. Sabotage: pass `noteId` (null for a .csv) instead
// of `sheetId` to `inbox.close` in serve.js `ws.bots.close` → "nothing waits", closed 0.
test("through the object: a dead-letter owner's close on a lifecycle .csv closes the dead letter there", { skip }, async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, status: 0 }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const w = await objectWorld();
    const sheetId = "0199a000-0000-7000-8000-0000000000d1";
    const path = "areas/ops/lifecycle.csv";
    w.store.rows.put([{ id: "row-sheet", noteId: sheetId, path, kind: "file", storageKey: `files/${sheetId}.csv`, etag: "e1", at: 3 }]);
    const at = Date.now() - 3 * 60 * 60 * 1000;
    w.sql.exec(
      "INSERT INTO ws_ask_states (bot, note_key, thread_key, note_id, note, kind, sender, sent_at, limit_at, escalated_at, dead_at, dead_owner, dead_reason) VALUES ('workhorse', ?, 'lifecycle:qa', ?, ?, 'doc', 'steve-jobs', ?, ?, ?, ?, 'grok-bot', 'unseen')",
      sheetId, sheetId, path, at, at, at, at,
    );
    const closed = await w.call("ws.bots.close", { ...TEAM, bot: "grok-bot", path });
    assert.equal(closed.closed, 1, JSON.stringify(closed));
    const row = w.sql.exec("SELECT dead_closed_at FROM ws_ask_states WHERE bot = 'workhorse'").toArray()[0];
    assert.notEqual(row.dead_closed_at, null);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a lifecycle dead letter closes only its named row", { skip }, async () => {
  const w = await objectWorld();
  const sheetId = "0199a000-0000-7000-8000-0000000000d2";
  const path = "areas/ops/lifecycle.csv";
  w.store.rows.put([{ id: "row-sheet", noteId: sheetId, path, kind: "file", storageKey: `files/${sheetId}.csv`, etag: "e1", at: 3 }]);
  const at = Date.now() - 10800000;
  for (const thread of ["lifecycle:qa", "lifecycle:ux"]) w.sql.exec(
    "INSERT INTO ws_ask_states (bot, note_key, thread_key, note_id, note, kind, sender, sent_at, limit_at, escalated_at, dead_at, dead_owner, dead_reason) VALUES ('workhorse', ?, ?, ?, ?, 'doc', 'steve-jobs', ?, ?, ?, ?, 'grok-bot', 'unseen')",
    sheetId, thread, sheetId, path, at, at, at, at,
  );
  const closed = await w.call("ws.bots.close", { ...TEAM, bot: "grok-bot", path, thread: "lifecycle:qa" });
  assert.equal(closed.closed, 1);
  const rows = w.sql.exec("SELECT thread_key, dead_closed_at FROM ws_ask_states ORDER BY thread_key").toArray();
  assert.notEqual(rows[0].dead_closed_at, null);
  assert.equal(rows[1].dead_closed_at, null);
  assert.equal((await w.call("ws.bots.close", { ...TEAM, bot: "grok-bot", path, thread: "invalid" })).closed, 0);
});

test("a bot's last own act is found at the end of the index, whatever else it holds", { skip }, () => {
  const { sql } = durableSqlite();
  const { record } = botEvents(sql, { now: () => 10_000 });
  const put = (bot, event, at) => assert.equal(record({ bot, event, noteKey: "n1", note: "notes/n1.md", at }), true);
  for (const at of [100, 300, 200]) put("forge", "read", at);
  put("forge", "answered", 250);
  put("forge", "asked", 900);
  put("anvil", "asked", 400);
  put("quill", "closed", 500);
  const walked = (until) => new Map(sql.exec(`SELECT bot, MAX(at) AS at FROM ws_bot_events WHERE at <= ? AND event IN (${OWN_ACTS.map((act) => `'${act}'`).join(", ")}) GROUP BY bot`, until).toArray().map((row) => [row.bot, row.at]));
  const bots = ["forge", "anvil", "quill", "nobody", "forge"];
  for (const until of [99, 100, 260, 300, 10_000]) assert.deepEqual([...lastActs(sql, bots, until)].sort(), [...walked(until)].sort(), `until ${until}`);
  assert.deepEqual([...lastActs(sql, bots)].sort(), [["forge", 300], ["quill", 500]]);
  assert.equal(lastActs(sql, []).size, 0);
  assert.equal(lastActs(durableSqlite().sql, bots).size, 0, "a workspace with no history yet");
});
