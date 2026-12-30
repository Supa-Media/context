// Handover of open asks (`src/workspaceStore/botHandover.js`; agent mail v2 change 8, approved 2026-12-05 7:10 PM
// ET): a bot offline past its checks, or replaced in its seat, hands its open asks to its same-owner backup or new
// holder, with the history kept and the sender told. Never across principals, never for a paused bot. Fake names only
// (Tally, Quill, Sable, @ana, @ben).
//
// Sabotage: remove the owner-equality guard in `botHandover.js` `targetOk` → "a replaced seat ... never to another
// owner's bot" fails (the backup path is also refused by `backupOf`, so it passes on that alone); drop the paused skip
// in `sweep` → "a paused bot's asks stay with it when its seat is replaced too" fails. The offline case of a paused bot
// passes without the skip, because `presenceOf` reads a paused card as paused, not offline.
// Drop `handoverLines` from either full answer in `orient/botCheck.js`, or from `orient { for }` in `orient/tool.js` →
// that path's "is told in the full orient" case fails.
import test from "node:test";
import assert from "node:assert/strict";
import botFolders from "../../../packages/shared/src/botFolders.cjs";
import botPresence from "../../../packages/shared/src/botPresence.cjs";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { botHandover } from "../src/workspaceStore/botHandover.js";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { toolOrient } from "../src/orient/tool.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { serveBotCheck } from "../src/workspaceStore/serveBotCheck.js";
import { noCard } from "./cardRead.mjs";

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

const T = Date.parse("2026-12-06T12:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const ASK = "areas/product/mail/ben.md";

/** Cards as `botFolders.botCardsOf` reads them: `[path, props]` pairs under `bots/<owner>/<bot>/about.md`. */
const cardsOf = (entries) => botFolders.botCardsOf(entries.map(([path, props]) => ({ path, props })), "bots");
const TALLY = ["bots/ana/tally/about.md", { bot: "tally", holder: "Tally", belongs_to: "@ana", checks_every: "15", backup: "Quill" }];
const QUILL = ["bots/ana/quill/about.md", { bot: "quill", holder: "Quill", belongs_to: "@ana", checks_every: "15" }];
const SABLE = ["bots/ben/sable/about.md", { bot: "sable", holder: "Sable", belongs_to: "@ben", checks_every: "15" }];

/** The bot reads the workspace object keeps: the cards it has, by mail name and by holder. */
function botsOf(cards) {
  return {
    cards: () => cards,
    cardOfMail: (mail) => botFolders.cardByMailName(cards, mail),
    mailOf: (holder) => botFolders.mailNameFor(cards, holder),
  };
}

/** `facts.props` for the area notes a test names: `{path: properties}`. */
function factsOf(areas) {
  return {
    props: ({ paths }) => ({
      props: paths.filter((path) => path in areas).map((path) => ({ path, props: JSON.stringify({ properties: areas[path] }) })),
    }),
  };
}

function harness({ cards, areas = {}, tell = () => {} }) {
  const sql = durableSql();
  const inbox = botInbox(sql, { now: () => T });
  const handover = botHandover(sql, { inbox, bots: botsOf(cards), facts: factsOf(areas), tell, now: () => T });
  return { inbox, handover, cards };
}

const ask = (inbox, bot, extra = {}) => inbox.add({ bot, note: ASK, kind: "mail", area: "areas/product", from: "ben", at: T - 4 * HOUR, ask: true, addressed: "one", thread: "t_1", ...extra });

test("an offline bot's open ask moves to its same-owner backup, the sender hears once, and the backup is woken", { skip }, () => {
  const told = [];
  const h = harness({ cards: cardsOf([TALLY, QUILL]), tell: (message) => told.push(message) });
  h.inbox.check("tally", undefined, T - 3 * HOUR);
  h.inbox.check("quill", undefined, T - MIN);
  ask(h.inbox, "tally");

  assert.deepEqual(h.handover.sweep(T), { handed: 1 });
  assert.equal(h.inbox.check("tally").length, 0, "the offline bot no longer holds the ask");
  const [item] = h.inbox.check("quill");
  assert.equal(item.note, ASK);
  assert.equal(item.handedFrom, "tally");
  assert.equal(item.handedWhy, "offline");
  assert.deepEqual(told, [{ bot: "quill", area: "areas/product", note: ASK, from: "ben", thread: "t_1" }]);

  const notes = h.handover.noticesFor("@ben", () => true);
  assert.equal(notes.length, 1);
  assert.deepEqual({ from: notes[0].from, to: notes[0].to, why: notes[0].why, thread: notes[0].thread }, { from: "tally", to: "quill", why: "offline", thread: "t_1" });
  assert.deepEqual(h.handover.noticesFor("@ben", () => true), [], "the sender is told once");
});

test("a message to an offline bot's group stays with it: its backup is not in that group", { skip }, () => {
  const h = harness({ cards: cardsOf([TALLY, QUILL]) });
  h.inbox.check("tally", undefined, T - 3 * HOUR);
  h.inbox.check("quill", undefined, T - MIN);
  ask(h.inbox, "tally", { note: "inbox/mail/groups/regatta.md", ask: false, addressed: "group" });
  assert.deepEqual(h.handover.sweep(T), { handed: 0 });
  assert.equal(h.inbox.check("quill").length, 0);
  assert.equal(h.inbox.check("tally").length, 1);
});

test("a backup of another owner is refused, and no ask moves to it", { skip }, () => {
  const tallyOther = ["bots/ana/tally/about.md", { ...TALLY[1], backup: "Sable" }];
  const cards = cardsOf([tallyOther, SABLE]);
  const refused = botPresence.backupOf(cards, cards[0]);
  assert.equal(refused.card, undefined, "backupOf never returns another person's bot");
  assert.ok(refused.refused);

  const h = harness({ cards });
  h.inbox.check("tally", undefined, T - 3 * HOUR);
  h.inbox.check("sable", undefined, T - MIN);
  ask(h.inbox, "tally");
  assert.deepEqual(h.handover.sweep(T), { handed: 0 });
  assert.equal(h.inbox.check("tally").length, 1);
  assert.equal(h.inbox.check("sable").length, 0);
});

test("a paused bot never hands over, however long it has been silent", { skip }, () => {
  const paused = ["bots/ana/tally/about.md", { ...TALLY[1], paused: true }];
  const h = harness({ cards: cardsOf([paused, QUILL]) });
  h.inbox.check("tally", undefined, T - 3 * 24 * HOUR);
  h.inbox.check("quill", undefined, T - MIN);
  ask(h.inbox, "tally");
  assert.deepEqual(h.handover.sweep(T), { handed: 0 });
  assert.equal(h.inbox.check("tally").length, 1);
});

test("a replaced seat's open asks go to its new holder with why replaced, and never to another owner's bot", { skip }, () => {
  const sameOwner = harness({ cards: cardsOf([TALLY, QUILL]), areas: { "areas/product/about.md": { owner: "Quill" } } });
  sameOwner.inbox.check("tally", undefined, T - MIN);
  ask(sameOwner.inbox, "tally", { seat: "areas/product" });
  assert.deepEqual(sameOwner.handover.sweep(T), { handed: 1 });
  const [moved] = sameOwner.inbox.check("quill");
  assert.equal(moved.handedWhy, "replaced");
  assert.equal(sameOwner.handover.noticesFor("@ben", () => true)[0].why, "replaced");

  const otherOwner = harness({ cards: cardsOf([TALLY, SABLE]), areas: { "areas/product/about.md": { owner: "Sable" } } });
  otherOwner.inbox.check("tally", undefined, T - MIN);
  ask(otherOwner.inbox, "tally", { seat: "areas/product" });
  assert.deepEqual(otherOwner.handover.sweep(T), { handed: 0 });
  assert.equal(otherOwner.inbox.check("tally").length, 1, "the ask stays with its bot");
  assert.equal(otherOwner.inbox.check("sable").length, 0);
});

test("an online bot keeps its asks, and an offline one whose backup is itself offline keeps them too", { skip }, () => {
  const online = harness({ cards: cardsOf([TALLY, QUILL]) });
  online.inbox.check("tally", undefined, T - MIN);
  online.inbox.check("quill", undefined, T - MIN);
  ask(online.inbox, "tally");
  assert.deepEqual(online.handover.sweep(T), { handed: 0 });

  const backupAway = harness({ cards: cardsOf([TALLY, QUILL]) });
  backupAway.inbox.check("tally", undefined, T - 3 * HOUR);
  backupAway.inbox.check("quill", undefined, T - 3 * HOUR);
  ask(backupAway.inbox, "tally");
  assert.deepEqual(backupAway.handover.sweep(T), { handed: 0 });
  assert.equal(backupAway.inbox.check("tally").length, 1);
});

test("an ask the backup already holds for the same note and thread leaves the offline bot, with no duplicate", { skip }, () => {
  const h = harness({ cards: cardsOf([TALLY, QUILL]) });
  h.inbox.check("tally", undefined, T - 3 * HOUR);
  h.inbox.check("quill", undefined, T - MIN);
  ask(h.inbox, "tally");
  ask(h.inbox, "quill");
  assert.equal(h.handover.sweep(T).handed, 1);
  assert.equal(h.inbox.check("tally").length, 0);
  assert.equal(h.inbox.check("quill").length, 1, "one ask, not two");
});

test("noticesFor hands only the notes the reader may see, and each notice once", { skip }, () => {
  const other = "areas/operations/mail/ben.md";
  const h = harness({ cards: cardsOf([TALLY, QUILL]) });
  h.inbox.check("tally", undefined, T - 3 * HOUR);
  h.inbox.check("quill", undefined, T - MIN);
  ask(h.inbox, "tally");
  h.inbox.add({ bot: "tally", note: other, kind: "mail", area: "areas/operations", from: "ben", at: T - 4 * HOUR, ask: true, addressed: "one", thread: "t_2" });
  assert.equal(h.handover.sweep(T).handed, 2);

  const seen = h.handover.noticesFor("@ben", (path) => path === ASK);
  assert.deepEqual(seen.map((notice) => notice.note), [ASK]);
  const rest = h.handover.noticesFor("@ben", () => true);
  assert.deepEqual(rest.map((notice) => notice.note), [other], "the note not shown is still owed, and the shown one is not repeated");
  assert.deepEqual(h.handover.noticesFor("@ben", () => true), []);
});

test("a check says what was handed over and why, and counts it as new", { skip }, async () => {
  const store = {
    treeFacts: noCard,
    objectBots: {
      check: async () => ({
        items: [{ kind: "mail", note: ASK, area: "areas/product", from: "ben", at: T - 4 * HOUR, ask: true, thread: "t_1", handedFrom: "tally", handedWhy: "offline" }],
        previousAt: T - MIN,
        handovers: [{ note: ASK, thread: "t_1", from: "tally", to: "quill", why: "offline", at: T - HOUR }],
      }),
    },
  };
  const answer = (await botCheckAnswer(store, "quill", null, T, async () => [{ bot: "quill", name: "Quill" }])).content[0].text;
  assert.match(answer, /^2 new for quill:/);
  assert.match(answer, /your ask in areas\/product\/mail\/ben\.md \(thread t_1\) passed from tally to quill: tally is offline past its checks/);
  assert.match(answer, /handed over from tally, offline past its checks; read the thread's history first: fetch \{ id: "areas\/product\/mail\/ben\.md", args: \{ mail: true \} \}/);
});

test("a check with only a handover notice is not nothing new", { skip }, async () => {
  const store = {
    treeFacts: noCard,
    objectBots: { check: async () => ({ items: [], previousAt: T - MIN, handovers: [{ note: ASK, thread: null, from: "tally", to: "quill", why: "replaced", at: T - HOUR }] }) },
  };
  const answer = (await botCheckAnswer(store, "quill", null, T, async () => [{ bot: "quill", name: "Quill" }])).content[0].text;
  assert.match(answer, /^1 new for quill:/);
  assert.match(answer, /passed from tally to quill: tally was replaced in its seat/);
  assert.doesNotMatch(answer, /Nothing new/);
});

test("a paused bot's asks stay with it when its seat is replaced too: the skip is not only presence", { skip }, () => {
  // `presenceOf` reads a paused card as paused, not offline, so only the sweep's own skip holds the replaced path.
  const paused = ["bots/ana/tally/about.md", { ...TALLY[1], paused: true }];
  const h = harness({ cards: cardsOf([paused, QUILL]), areas: { "areas/product/about.md": { owner: "Quill" } } });
  h.inbox.check("tally", undefined, T - MIN);
  h.inbox.check("quill", undefined, T - MIN);
  ask(h.inbox, "tally", { seat: "areas/product" });
  assert.deepEqual(h.handover.sweep(T), { handed: 0 });
  assert.equal(h.inbox.check("tally").length, 1);
  assert.equal(h.inbox.check("quill").length, 0);
});

// ---- A notice is marked told when it is read, so the full orient that answers in place of a check-in must carry it ----

/**
 * Sable asked Tally, whose seat is now Quill's, so Sable is owed one notice. Sable's connection orients through the real
 * check-in, `lastCheck` ms ago (null: never), with a chart that seats it, republished `published` ms ago.
 */
function senderWorld({ lastCheck, published = 24 * HOUR }) {
  const now = Date.now();
  const cards = cardsOf([TALLY, QUILL, SABLE]);
  const sql = durableSql();
  const inbox = botInbox(sql, { now: () => Date.now() });
  const bots = botsOf(cards);
  const handover = botHandover(sql, { inbox, bots, facts: factsOf({ "areas/product/about.md": { owner: "Quill" } }), now: () => Date.now() });
  inbox.check("tally", undefined, now - MIN);
  if (lastCheck !== null) inbox.check("sable", undefined, now - lastCheck);
  ask(inbox, "tally", { from: "sable", at: now - HOUR, seat: "areas/product" });
  const object = { sql, areaRoutines: { bots, inbox, handover } };
  const seats = [{ id: "pos-1", kind: "bot", actor: "sable", parent: null, areas: [], path: "organization/positions/scout/about.md", aliases: ["scout"], title: "Scout", since: now - 48 * HOUR }];
  const client = {
    botsState: async () => null,
    botsCheck: async (fields) => await serveBotCheck(object, fields, () => true),
    botsTold: async ({ bot, ids }) => handover.told(bot, ids),
    mail: { bound: async () => ({ served: true, bots: [{ bot: "sable", name: "Sable" }] }) },
    readDecision: async () => ({ ok: true, decision: { version: 1, record: { mailSeats: seats, links: [], publishedBy: { at: now - published } } } }),
  };
  const reading = { client, home: "object", scope: "team", names: [], workspaceId: "ws-test", userId: "u1" };
  const store = {
    treeEntries: async () => [],
    treeFacts: noCard,
    objectBots: objectFirstBots(reading),
    objectReading: reading,
    actor: { workspaceId: "ws-test", workspaceKind: "shared", grantId: "grant-1", role: "editor", name: "@ben" },
  };
  return async (options) => (await toolOrient(store, "team", [], new PrivacyOverrides(), options)).content.map((part) => part.text).join("\n");
}

const NOTICE = /your ask in areas\/product\/mail\/ben\.md \(thread t_1\) passed from tally to quill: tally was replaced in its seat/g;
const times = (out) => (out.match(NOTICE) ?? []).length;
const CHECK = { for: "Sable", check: true };

test("an ordinary check-in tells a handover once", { skip }, async () => {
  const orient = senderWorld({ lastCheck: MIN });
  const first = await orient(CHECK);
  assert.match(first, /^1 new for Sable:/);
  assert.equal(times(first), 1);
  assert.equal(times(await orient(CHECK)), 0);
});

for (const [when, world, options] of [
  ["a first check-in", { lastCheck: null }, CHECK],
  ["a check-in after a long gap", { lastCheck: 7 * HOUR }, CHECK],
  ["a check-in after the chart was republished", { lastCheck: HOUR, published: MIN }, CHECK],
  ["orient { for } without check", { lastCheck: HOUR }, { for: "Sable" }],
  ["orient { about: \"for <bot>\" }", { lastCheck: HOUR }, { about: "for Sable" }],
]) {
  test(`a handover is told in the full orient, once: ${when}`, { skip }, async () => {
    const orient = senderWorld(world);
    const first = await orient(options);
    assert.doesNotMatch(first, /new for Sable:|Nothing new/, "the full orient, not the short check-in");
    assert.equal(times(first), 1, "the notice is in the answer that used it up");
    assert.equal(times(await orient(CHECK)), 0, "and is not told again");
  });
}
