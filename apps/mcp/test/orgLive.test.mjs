/**
 * The live office's read (`src/workspaceStore/orgLive.js`, `src/http/orgLiveRoute.js`): positions with what each owes,
 * bot status from check-ins (online, idle, paused, offline, never), and mail between positions, at the reader's
 * clearance. Ids, handles, counts and times only.
 *
 * ## Sabotage record
 *
 * Reading only `ws_obligations` (`orgOwed.js`) fails "an ask that came through a bot's own mail". Dropping its `NOT IN`
 * fails that one and "an ask already answered". Dropping the `readable` check on obligations fails "a note the reader cannot open is not counted". Dropping the
 * idle rule's `owed` term fails "a bot with mail waiting is online, not idle". Dropping the `principal` skip on role
 * mail fails "role mail kept for one person is left out". Dropping the workspace check in the route fails "another
 * workspace's id is refused before any object is asked".
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";

import { botEvents } from "../src/workspaceStore/botEvents.js";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { obligationLog } from "../src/workspaceStore/obligationLog.js";
import { CLOSED_KEPT_MS } from "../src/workspaceStore/orgOwed.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { preparePositions } from "../src/workspaceStore/positionMail.js";
import { IDLE_AFTER_MS, MAIL_WINDOW_MS, MAX_REPLAY_MS, orgLive, orgReplay, serveOrgLive } from "../src/workspaceStore/orgLive.js";
import { checksOf, forget, logCheck } from "../src/workspaceStore/botCheckLog.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { ORG_LIVE_PATH, handleOrgLive } from "../src/http/orgLiveRoute.js";
import { APP_ROUTES } from "../src/http/appRoutes.js";
import { seedChart } from "./orgSeats.mjs";

function sqlite() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(q, ...args) {
      const result = db.prepare(q).all(...args);
      return { toArray: () => result };
    },
  };
}

// Invented positions, bots and people only.
const NOW = Date.UTC(2026, 11, 16, 15, 0, 0);
const MIN = 60_000;
const seat = (id, kind, actor, parent = null, extra = {}) => ({ id, kind, actor, parent, areas: ["ops"], path: `organization/positions/${id}.md`, ...extra });
const SEATS = [
  seat("pos-1", "human", "user-chief", null, { title: "Chief" }),
  seat("pos-2", "bot", "planner", "pos-1", { title: "Planner", aliases: ["planner-seat"] }),
  seat("pos-3", "bot", "builder", "pos-1"),
  seat("pos-4", "bot", "sleeper", "pos-1"),
  seat("pos-5", "bot", "resting", "pos-1"),
  seat("pos-6", "human", null, "pos-1"),
];
const card = (name, props = {}) => ({ path: `bots/${name}/about.md`, folder: `bots/${name}`, slug: name, ownerFolder: null, props: { bot: name, ...props } });
const CARDS = [card("planner"), card("builder"), card("sleeper"), card("resting", { paused: "true" }), card("hidden")];
const PATHS = { "note-open": "areas/ops/mail/planner.md", "note-secret": "private/secret.md", "note-b": "areas/ops/mail/builder.md" };
const sees = (path) => !path.startsWith("private/") && path !== "bots/hidden/about.md";

function world() {
  const sql = sqlite();
  assert.equal(seedChart(sql, { mailSeats: SEATS, links: [] }).ok, true);
  const owed = obligations(sql);
  const events = botEvents(sql, { now: () => NOW });
  preparePositions(sql);
  const checks = [
    { bot: "planner", at: NOW - 5 * MIN },
    { bot: "builder", at: NOW - 5 * MIN },
    { bot: "sleeper", at: NOW - 5 * MIN },
    { bot: "resting", at: NOW - 5 * MIN },
  ];
  let counts = [];
  const inbox = { checks: () => checks, counts: () => counts };
  return { sql, owed, events, inbox, setCounts: (next) => (counts = next) };
}

const read = (w, more = {}) => orgLive(w.sql, { sees, pathOf: (id) => PATHS[id] ?? null, cards: () => CARDS, inbox: w.inbox, now: NOW, ...more });

test("each position carries its holder and what it owes, in notes the reader may open", () => {
  const w = world();
  w.owed.open({ source: "mail", noteId: "note-open", thread: "t1", position: "pos-2", owedBy: "planner", at: NOW - 60 * MIN, due: NOW - MIN });
  w.owed.open({ source: "mail", noteId: "note-open", thread: "t2", position: "planner-seat", owedBy: "planner", at: NOW - 30 * MIN });
  w.owed.open({ source: "review", noteId: "note-b", thread: "r1", owedBy: "pos-1", at: NOW - 10 * MIN });
  const live = read(w);
  const byId = Object.fromEntries(live.positions.map((p) => [p.id, p]));
  assert.deepEqual(byId["pos-2"].obligations, { open: 2, working: 0, waiting: 2, blocked: 0, overdue: 1, closed7d: 0, oldestAt: NOW - 60 * MIN });
  assert.deepEqual(byId["pos-1"].obligations, { open: 1, working: 0, waiting: 1, blocked: 0, overdue: 0, closed7d: 0, oldestAt: NOW - 10 * MIN });
  assert.deepEqual(byId["pos-2"].holder, { handle: "planner", kind: "bot", status: "online" });
  assert.deepEqual(byId["pos-1"].holder, { handle: "user-chief", kind: "human" });
  assert.equal(byId["pos-6"].holder, null);
  assert.equal(byId["pos-1"].title, "Chief");
  assert.equal(byId["pos-3"].title, null);
  assert.equal(byId["pos-2"].parent, "pos-1");
  assert.equal(live.at, NOW);
});

test("a note the reader cannot open is not counted", () => {
  const w = world();
  w.owed.open({ source: "mail", noteId: "note-secret", thread: "t1", position: "pos-3", owedBy: "builder", at: NOW - MIN });
  const live = read(w);
  assert.deepEqual(live.positions.find((p) => p.id === "pos-3").obligations, { open: 0, working: 0, waiting: 0, blocked: 0, overdue: 0, closed7d: 0, oldestAt: null });
  // And it does not keep its handler from reading idle.
  assert.equal(live.bots.find((b) => b.handle === "builder").status, "idle");
});

test("a cleared obligation is not open", () => {
  const w = world();
  w.owed.open({ source: "mail", noteId: "note-open", thread: "t1", position: "pos-2", owedBy: "planner", at: NOW - 10 * MIN });
  w.owed.receipt({ source: "mail", noteId: "note-open", thread: "t1", by: "planner", kind: "reply", at: NOW - 5 * MIN });
  assert.equal(read(w).positions.find((p) => p.id === "pos-2").obligations.open, 0);
  assert.equal(read(w).positions.find((p) => p.id === "pos-2").obligations.closed7d, 1);
});

test("an ask that came through a bot's own mail or a project counts, once, for the position its bot holds", () => {
  const w = world();
  const log = obligationLog(w.sql);
  // Held in both places under one id, and only in the log.
  const both = w.owed.open({ source: "mail", noteId: "note-open", thread: "t1", position: "pos-2", owedBy: "planner", at: NOW - 60 * MIN });
  assert.equal(log.isOpen(both), true);
  log.opened({ id: "direct", kind: "mail", bot: "planner", noteId: "note-open", at: NOW - 90 * MIN });
  log.opened({ id: "project", kind: "project_assignee", bot: "builder", path: "projects/garden/about.md", at: NOW - 40 * MIN });
  log.opened({ id: "secret", kind: "mail", bot: "builder", noteId: "note-secret", at: NOW - 40 * MIN });
  log.opened({ id: "stranger", kind: "mail", bot: "nobody-here", noteId: "note-open", at: NOW - 40 * MIN });
  const owes = (id, more = {}) => read(w, more).positions.find((p) => p.id === id).obligations;
  assert.deepEqual(owes("pos-2"), { open: 2, working: 0, waiting: 2, blocked: 0, overdue: 0, closed7d: 0, oldestAt: NOW - 90 * MIN });
  assert.equal(owes("pos-3").open, 1, "the project counts, the note this reader may not read does not");
  assert.equal(read(w).bots.find((b) => b.handle === "builder").status, "online", "a bot with an ask open is not idle");

  log.fulfilled({ id: "direct", at: NOW - 5 * MIN });
  w.owed.receipt({ source: "mail", noteId: "note-open", thread: "t1", by: "planner", kind: "reply", at: NOW - 5 * MIN });
  assert.equal(owes("pos-2").open, 0);
  assert.equal(owes("pos-2").closed7d, 0, "the week's count is kept a while, so a refresh does not read the week again");
  assert.equal(owes("pos-2", { now: NOW + CLOSED_KEPT_MS }).closed7d, 2, "each answered ask once, though the log and the receipt both have one");
});

test("an ask already answered is not open because the log missed it", () => {
  const w = world();
  const id = w.owed.open({ source: "mail", noteId: "note-open", thread: "t1", position: "pos-2", owedBy: "planner", at: NOW - 60 * MIN });
  w.owed.receipt({ source: "mail", noteId: "note-open", thread: "t1", by: "planner", kind: "reply", at: NOW - 5 * MIN });
  w.sql.exec("INSERT INTO ws_obligation_open (obligation_id, obligation_kind, bot, opened_at, note_id) VALUES (?, 'role_mail', 'planner', ?, 'note-open')", id, NOW - 60 * MIN);
  assert.equal(read(w).positions.find((p) => p.id === "pos-2").obligations.open, 0);
});

test("closed7d counts only last week's clears in notes the reader may open", () => {
  const w = world();
  w.owed.open({ source: "mail", noteId: "note-open", thread: "old", position: "pos-2", owedBy: "planner", at: NOW - 9 * 24 * 60 * MIN });
  w.owed.receipt({ source: "mail", noteId: "note-open", thread: "old", by: "planner", kind: "reply", at: NOW - 8 * 24 * 60 * MIN });
  w.owed.open({ source: "mail", noteId: "note-secret", thread: "s", position: "pos-2", owedBy: "planner", at: NOW - 20 * MIN });
  w.owed.receipt({ source: "mail", noteId: "note-secret", thread: "s", by: "planner", kind: "reply", at: NOW - 10 * MIN });
  assert.equal(read(w).positions.find((p) => p.id === "pos-2").obligations.closed7d, 0);
});

test("bot status: idle, online, paused, offline and never, from check-ins and activity", () => {
  const w = world();
  // planner did something of its own recently: online. builder was quiet over 30 minutes and owes nothing: idle.
  w.events.record({ bot: "planner", event: "answered", noteKey: "note-open", note: PATHS["note-open"], at: NOW - 5 * MIN });
  w.events.record({ bot: "builder", event: "answered", noteKey: "note-b", note: PATHS["note-b"], at: NOW - IDLE_AFTER_MS - MIN });
  const old = world();
  const checks = old.inbox.checks().map((c) => (c.bot === "sleeper" ? { ...c, at: NOW - 3 * 15 * MIN - MIN } : c));
  w.inbox.checks = () => checks;
  const live = read(w);
  const status = Object.fromEntries(live.bots.map((b) => [b.handle, b.status]));
  assert.equal(status.planner, "online");
  assert.equal(status.builder, "idle");
  assert.equal(status.sleeper, "offline");
  assert.equal(status.resting, "paused");
  assert.equal("hidden" in status, false, "a card the reader cannot open is left out");
  const planner = live.bots.find((b) => b.handle === "planner");
  assert.deepEqual(planner, { handle: "planner", position: "pos-2", positions: ["pos-2"], status: "online", lastCheckAt: NOW - 5 * MIN, lastActivityAt: NOW - 5 * MIN, owed: 0 });
  w.inbox.checks = () => [];
  assert.equal(read(w).bots.find((b) => b.handle === "builder").status, "never");
});

test("a bot woken by webhook is not offline for a quiet hour, only for mail left unread", () => {
  const w = world();
  const cards = [...CARDS.filter((c) => c.slug !== "sleeper"), card("sleeper", { reach: "webhook", holder: "Sleeper Bot" })];
  const quiet = w.inbox.checks().map((c) => (c.bot === "sleeper" ? { ...c, at: NOW - 80 * MIN } : c));
  w.inbox.checks = () => quiet;
  const readWith = () => orgLive(w.sql, { sees, pathOf: (id) => PATHS[id] ?? null, cards: () => cards, inbox: w.inbox, now: NOW });
  const sleeper = readWith().bots.find((b) => b.handle === "sleeper");
  assert.notEqual(sleeper.status, "offline", "a webhook bot keeps no check-in cadence");
  assert.equal(sleeper.name, "Sleeper Bot");
  assert.equal(readWith().positions.find((p) => p.id === "pos-4").holder.name, "Sleeper Bot");
  w.setCounts([{ bot: "sleeper", count: 1, asks: 1, unread: 1, unreadSince: NOW - 2 * 60 * MIN }]);
  assert.equal(readWith().bots.find((b) => b.handle === "sleeper").status, "offline", "mail unread past its window is offline");
});

test("a bot holding two seats is one bot, and mail to it lands on its first seat", () => {
  const sql = sqlite();
  const seats = [...SEATS, seat("pos-7", "bot", "planner", "pos-1")];
  assert.equal(seedChart(sql, { mailSeats: seats, links: [] }).ok, true);
  botEvents(sql, { now: () => NOW }).record({ bot: "planner", event: "asked", noteKey: "note-open", note: PATHS["note-open"], mailKind: "ask", from: "builder", at: NOW - MIN });
  const live = orgLive(sql, { sees, pathOf: (id) => PATHS[id] ?? null, cards: () => CARDS, inbox: null, now: NOW });
  const planner = live.bots.find((b) => b.handle === "planner");
  assert.equal(planner.position, "pos-2");
  assert.deepEqual(planner.positions, ["pos-2", "pos-7"]);
  assert.deepEqual(live.mail, [{ from: "pos-3", to: "pos-2", at: NOW - MIN }]);
});

test("a bot with mail waiting is online, not idle", () => {
  const w = world();
  w.setCounts([{ bot: "builder", count: 2, asks: 2, unread: 0 }]);
  const builder = read(w).bots.find((b) => b.handle === "builder");
  assert.equal(builder.status, "online");
  assert.equal(builder.owed, 2);
});

test("a bot handling an open obligation is not idle", () => {
  const w = world();
  w.owed.open({ source: "mail", noteId: "note-b", thread: "t9", position: "pos-3", owedBy: "builder", at: NOW - 90 * MIN });
  assert.equal(read(w).bots.find((b) => b.handle === "builder").status, "online");
});

test("mail between positions in the last day, newest first, ids and times only", () => {
  const w = world();
  w.events.record({ bot: "builder", event: "asked", noteKey: "note-b", note: PATHS["note-b"], mailKind: "ask", from: "planner", at: NOW - 10 * MIN });
  w.events.record({ bot: "builder", event: "asked", noteKey: "note-secret", note: PATHS["note-secret"], mailKind: "ask", from: "planner", at: NOW - 9 * MIN });
  w.events.record({ bot: "builder", event: "asked", noteKey: "note-b", note: PATHS["note-b"], mailKind: "routine", at: NOW - 8 * MIN });
  w.events.record({ bot: "builder", event: "asked", noteKey: "note-b", note: PATHS["note-b"], mailKind: "ask", from: "planner", at: NOW - MAIL_WINDOW_MS - MIN });
  w.sql.exec("INSERT INTO ws_position_mail (position, note_id, thread, principal, sender, at, pending) VALUES (?, ?, ?, NULL, ?, ?, 1)", "pos-1", "note-open", "t1", "builder", NOW - 2 * MIN);
  const live = read(w);
  assert.deepEqual(live.mail, [
    { from: "pos-3", to: "pos-1", at: NOW - 2 * MIN },
    { from: "pos-2", to: "pos-3", at: NOW - 10 * MIN },
  ]);
  for (const line of live.mail) assert.deepEqual(Object.keys(line).sort(), ["at", "from", "to"]);
});

test("role mail kept for one person is left out", () => {
  const w = world();
  w.sql.exec("INSERT INTO ws_position_mail (position, note_id, thread, principal, sender, at, pending) VALUES (?, ?, ?, ?, ?, ?, 1)", "pos-1", "note-open", "t1", "@someone", "builder", NOW - 2 * MIN);
  assert.deepEqual(read(w).mail, []);
});

test("no chart and no tables answer empty, never throw", () => {
  const live = orgLive(sqlite(), { sees, pathOf: () => null, cards: () => [], now: NOW });
  assert.deepEqual(live, { at: NOW, chartVersion: null, positions: [], bots: [], mail: [] });
});

// The route.
const session = (over = {}) => ({ actorClientId: "context_console", workspaceId: "ws-a", role: "member", ...over });
const post = (body) => new Request(`https://mcp.example.com/@acme${ORG_LIVE_PATH}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const LIVE = { at: NOW, chartVersion: "v1", positions: [{ id: "pos-1" }], bots: [], mail: [], extra: "never sent" };
function store(live = LIVE) {
  const asked = [];
  return { asked, objectBots: { orgLive: async () => (asked.push(1), live) } };
}

test("the app reads the live office for its own workspace", async () => {
  const response = await handleOrgLive(post({ workspaceId: "ws-a" }), store(), session());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { served: true, at: NOW, chartVersion: "v1", spending: null, positions: [{ id: "pos-1" }], bots: [], mail: [] });
  assert.equal(APP_ROUTES.get(ORG_LIVE_PATH), handleOrgLive);
});

test("the live office carries today's bots spending when the object serves it", async () => {
  const response = await handleOrgLive(post({ workspaceId: "ws-a" }), store({ ...LIVE, spending: { totalUsd: 30, paidUsd: 10.89 } }), session());
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).spending, { totalUsd: 30, paidUsd: 10.89 });
});

test("another workspace's id is refused before any object is asked", async () => {
  const held = store();
  const response = await handleOrgLive(post({ workspaceId: "ws-b" }), held, session());
  assert.equal(response.status, 409);
  assert.equal(held.asked.length, 0);
});

test("an AI client is refused, and so are a GET and a bad body", async () => {
  assert.equal((await handleOrgLive(post({ workspaceId: "ws-a" }), store(), session({ actorClientId: "some-ai" }))).status, 403);
  assert.equal((await handleOrgLive(new Request(`https://mcp.example.com/@acme${ORG_LIVE_PATH}`), store(), session())).status, 405);
  assert.equal((await handleOrgLive(post({ workspaceId: "ws-a", more: 1 }), store(), session())).status, 400);
  assert.equal((await handleOrgLive(post("not json"), store(), session())).status, 400);
});

test("an object that does not serve it answers served false", async () => {
  const response = await handleOrgLive(post({ workspaceId: "ws-a" }), store(null), session());
  assert.deepEqual(await response.json(), { served: false });
});

// Replay.
const replay = (w, from, to) => orgReplay(w.sql, { sees, pathOf: (id) => PATHS[id] ?? null, cards: () => CARDS, from, to });

test("a replay gives the office at its start and every event after it, oldest first", () => {
  const w = world();
  const from = NOW - 120 * MIN;
  // Open before the window and cleared inside it; opened inside it; opened and cleared before it (not shown).
  w.owed.open({ source: "mail", noteId: "note-open", thread: "a", position: "pos-2", owedBy: "planner", at: from - 30 * MIN });
  w.owed.receipt({ source: "mail", noteId: "note-open", thread: "a", by: "planner", kind: "reply", at: from + 40 * MIN });
  w.owed.open({ source: "mail", noteId: "note-b", thread: "b", position: "pos-3", owedBy: "builder", at: from + 10 * MIN });
  w.owed.open({ source: "mail", noteId: "note-b", thread: "c", position: "pos-3", owedBy: "builder", at: from - 50 * MIN });
  w.owed.receipt({ source: "mail", noteId: "note-b", thread: "c", by: "builder", kind: "reply", at: from - 40 * MIN });
  w.owed.open({ source: "mail", noteId: "note-secret", thread: "s", position: "pos-3", owedBy: "builder", at: from + 5 * MIN });
  logCheck(w.sql, "planner", from - 5 * MIN);
  logCheck(w.sql, "planner", from + 15 * MIN);
  logCheck(w.sql, "hidden", from + 15 * MIN);
  w.events.record({ bot: "builder", event: "asked", noteKey: "note-b", note: PATHS["note-b"], mailKind: "ask", from: "planner", at: from + 10 * MIN });
  w.events.record({ bot: "builder", event: "answered", noteKey: "note-b", note: PATHS["note-b"], at: from + 20 * MIN });
  w.events.record({ bot: "builder", event: "asked", noteKey: "note-secret", note: PATHS["note-secret"], mailKind: "ask", from: "planner", at: from + 25 * MIN });
  const r = replay(w, from, NOW);
  const byId = Object.fromEntries(r.positions.map((p) => [p.id, p]));
  assert.deepEqual(byId["pos-2"].obligations, { open: 1, working: 0, waiting: 1, overdue: 0 });
  assert.deepEqual(byId["pos-3"].obligations, { open: 0, working: 0, waiting: 0, overdue: 0 });
  const planner = r.bots.find((b) => b.handle === "planner");
  assert.equal(planner.status, "online");
  assert.equal(planner.lastCheckAt, from - 5 * MIN);
  assert.equal(planner.offlineAfterMs, 45 * MIN);
  assert.equal(r.bots.find((b) => b.handle === "builder").status, "never");
  assert.deepEqual(r.events.map(({ kind, at }) => [kind, at - from]), [
    ["opened", 10 * MIN],
    ["mail", 10 * MIN],
    ["checkin", 15 * MIN],
    ["activity", 20 * MIN],
    ["cleared", 40 * MIN],
  ]);
  assert.deepEqual(r.events[1], { kind: "mail", at: from + 10 * MIN, from: "pos-2", to: "pos-3" });
  assert.equal(r.events[0].position, "pos-3");
  assert.equal(r.truncated, false);
});

test("a replay counts the asks the log alone holds, and one asked again each time it was open", () => {
  const w = world();
  const log = obligationLog(w.sql);
  const from = NOW - 120 * MIN;
  log.opened({ id: "again", kind: "mail", bot: "planner", noteId: "note-open", at: from - 30 * MIN });
  log.fulfilled({ id: "again", at: from + 20 * MIN });
  log.opened({ id: "again", kind: "mail", bot: "planner", noteId: "note-open", at: from + 60 * MIN });
  log.opened({ id: "after", kind: "mail", bot: "planner", noteId: "note-open", at: from - 10 * MIN });
  log.fulfilled({ id: "after", at: NOW - 2 * MIN });
  log.opened({ id: "secret", kind: "mail", bot: "planner", noteId: "note-secret", at: from - 10 * MIN });
  // A window that ended before the last of it: what was answered later is still open in it.
  const r = replay(w, from, from + 90 * MIN);
  assert.equal(r.positions.find((p) => p.id === "pos-2").obligations.open, 2);
  assert.deepEqual(r.events.map(({ kind, at, position }) => [kind, at - from, position]), [["cleared", 20 * MIN, "pos-2"], ["opened", 60 * MIN, "pos-2"]]);
  assert.equal(JSON.stringify(r).includes("again"), false, "an ask's own id names its debtor, so it is not sent");
});

test("a bot that checks in every minute does not fill the replay", () => {
  const w = world();
  const from = NOW - 120 * MIN;
  for (let i = 0; i < 100; i += 1) logCheck(w.sql, "planner", from + i * MIN);
  const checks = replay(w, from, NOW).events.filter((each) => each.kind === "checkin");
  assert.ok(checks.length > 5 && checks.length < 12, `${checks.length} kept`);
});

test("the check-in log keeps every check-in, and a check-in writes it", () => {
  const sql = sqlite();
  const inbox = botInbox(sql, { now: () => NOW });
  inbox.check("planner", () => true, NOW - 20 * MIN);
  inbox.check("planner", () => true, NOW - 5 * MIN);
  inbox.seen("builder", NOW - 3 * MIN);
  const [from, to] = [NOW - 60 * MIN, NOW];
  assert.deepEqual(checksOf(sql, "planner", from, to), [NOW - 20 * MIN, NOW - 5 * MIN]);
  assert.deepEqual(checksOf(sql, "planner", from, to, 16 * MIN), [NOW - 20 * MIN], "one soon after the last is passed over");
  assert.deepEqual(checksOf(sql, "builder", from, to), [NOW - 3 * MIN]);
});

test("a reader who may not open a note is not counted its clears, though another reader's count is kept", () => {
  const w = world();
  w.owed.open({ source: "mail", noteId: "note-open", thread: "t1", position: "pos-2", owedBy: "planner", at: NOW - 60 * MIN });
  w.owed.receipt({ source: "mail", noteId: "note-open", thread: "t1", by: "planner", kind: "reply", at: NOW - 5 * MIN });
  const closed = (more) => read(w, more).positions.find((p) => p.id === "pos-2").obligations.closed7d;
  assert.equal(closed({}), 1);
  assert.equal(closed({ sees: (path) => path !== PATHS["note-open"] }), 0);
});

test("the object answers a replay only for a window it can rebuild", () => {
  const w = world();
  const store = { sql: w.sql, rows: { home: () => "object", byNoteId: (id) => (PATHS[id] ? { path: PATHS[id] } : null) }, areaRoutines: { bots: { cards: () => CARDS }, inbox: w.inbox } };
  const judge = { sees: ({ path }) => sees(path) };
  const now = Date.now();
  assert.ok(serveOrgLive(store, { from: now - MIN, to: now }, judge).replay);
  assert.deepEqual(serveOrgLive(store, { from: now - MAX_REPLAY_MS - MIN, to: now }, judge), { served: true, error: "bad_window" });
  assert.deepEqual(serveOrgLive(store, { from: now - 40 * 24 * 60 * MIN, to: now - 40 * 24 * 60 * MIN + MIN }, judge), { served: true, error: "bad_window" });
  assert.deepEqual(serveOrgLive(store, { from: now, to: now - MIN }, judge), { served: true, error: "bad_window" });
  assert.equal(serveOrgLive(store, {}, judge).served, true);
  assert.deepEqual(serveOrgLive({ ...store, rows: { ...store.rows, home: () => "bucket" } }, {}, judge), { served: false });
});

test("the route passes a replay window through and refuses a bad one", async () => {
  const now = Date.now();
  const asked = [];
  const held = { objectBots: { orgLive: async (window) => (asked.push(window), { replay: { from: window.from, to: window.to, positions: [], bots: [], events: [{ kind: "mail", at: now, from: null, to: "pos-1" }], truncated: false, extra: 1 } }) } };
  const response = await handleOrgLive(post({ workspaceId: "ws-a", from: now - 60 * MIN, to: now }), held, session());
  assert.deepEqual(await response.json(), { served: true, replay: { from: now - 60 * MIN, to: now, chartVersion: null, positions: [], bots: [], events: [{ kind: "mail", at: now, from: null, to: "pos-1" }], truncated: false } });
  assert.deepEqual(asked, [{ from: now - 60 * MIN, to: now }]);
  assert.equal((await handleOrgLive(post({ workspaceId: "ws-a", from: now - 60 * MIN }), held, session())).status, 400);
  assert.equal((await handleOrgLive(post({ workspaceId: "ws-a", from: now - MAX_REPLAY_MS - MIN, to: now }), held, session())).status, 400);
  assert.equal(asked.length, 1);
});

test("an assistant seat names the people's seats it holds an acting power for; a lapsed or ungranted link names none", () => {
  const sql = sqlite();
  const links = [
    { from: "pos-2", to: "pos-1", powers: ["mail", "routine"], grantedBy: "pos-1" },
    { from: "pos-3", to: "pos-1", powers: ["admin"], grantedBy: "pos-1" },
    { from: "pos-4", to: "pos-1", powers: ["routine"], grantedBy: "pos-1", expiresAt: NOW - MIN },
    { from: "pos-5", to: "pos-1", powers: ["routine"], grantedBy: "pos-3" },
  ];
  assert.equal(seedChart(sql, { mailSeats: SEATS, links }).ok, true);
  const live = orgLive(sql, { sees, pathOf: (id) => PATHS[id] ?? null, cards: () => CARDS, inbox: null, now: NOW });
  const by = new Map(live.positions.map((p) => [p.id, p]));
  assert.deepEqual(by.get("pos-2").assists, ["pos-1"]);
  for (const id of ["pos-1", "pos-3", "pos-4", "pos-5", "pos-6"]) assert.equal(by.get(id).assists, undefined, id);
});

test("a position or an area the reader may not open is left out everywhere, live and in a replay", () => {
  const sql = sqlite();
  const seats = [
    seat("pos-1", "human", "user-chief", null, { title: "Chief", path: "private/chief/about.md" }),
    seat("pos-2", "bot", "planner", "pos-1", { title: "Planner", areas: ["ops", "secret"] }),
    seat("pos-3", "bot", "builder", "pos-2", { title: "Hidden builder", path: "private/builder/about.md" }),
  ];
  const links = [{ from: "pos-2", to: "pos-1", powers: ["mail", "routine"], grantedBy: "pos-1" }];
  assert.equal(seedChart(sql, { mailSeats: seats, links }).ok, true);
  const events = botEvents(sql, { now: () => NOW });
  events.record({ bot: "builder", event: "asked", noteKey: "note-open", note: PATHS["note-open"], mailKind: "ask", from: "planner", at: NOW - 5 * MIN });
  const mine = (path) => sees(path) && path !== "areas/secret/about.md";
  const ask = (reader) => ({ sees: reader, pathOf: (id) => PATHS[id] ?? null, cards: () => CARDS });
  const all = orgLive(sql, { ...ask(() => true), now: NOW });
  assert.deepEqual(all.positions.map((p) => [p.id, p.areas, p.parent]), [["pos-1", ["ops"], null], ["pos-2", ["ops", "secret"], "pos-1"], ["pos-3", ["ops"], "pos-2"]], "who may open everything sees everything");
  assert.deepEqual(all.positions[1].assists, ["pos-1"]);
  assert.deepEqual(all.mail, [{ from: "pos-2", to: "pos-3", at: NOW - 5 * MIN }]);
  for (const read of [orgLive(sql, { ...ask(mine), now: NOW }), orgReplay(sql, { ...ask(mine), from: NOW - 60 * MIN, to: NOW })]) {
    assert.deepEqual(read.positions.map((p) => [p.id, p.areas, p.parent, p.assists]), [["pos-2", ["ops"], null, undefined]]);
    assert.deepEqual(read.bots.find((b) => b.handle === "builder").positions, []);
    assert.equal(read.bots.find((b) => b.handle === "builder").position, null);
    const said = JSON.stringify(read);
    for (const word of ["Chief", "user-chief", "Hidden builder", "secret", "pos-1", "pos-3"]) assert.equal(said.includes(word), false, word);
  }
});

test("the check-in log forgets what is past its time, for a bot that is gone too, and reads no more than that", () => {
  const sql = sqlite();
  for (const bot of ["builder", "gone", "planner"]) for (const at of [100, 200, 300]) logCheck(sql, bot, at);
  let read = 0;
  forget({ exec: (query, ...binds) => {
    const plan = sql.exec(`EXPLAIN QUERY PLAN ${query}`, ...binds).toArray();
    assert.ok(plan.every(({ detail }) => !detail.startsWith("SCAN")), JSON.stringify(plan));
    read += 1;
    return sql.exec(query, ...binds);
  } }, 250);
  assert.equal(read, 7, "one look and one delete a bot, and a last look");
  for (const bot of ["builder", "gone", "planner"]) assert.deepEqual(checksOf(sql, bot, 0, 1000), [300]);
});
