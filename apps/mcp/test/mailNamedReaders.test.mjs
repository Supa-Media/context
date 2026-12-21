/**
 * Agent mail v2, piece B (changes 1 and 3 of `projects/agent-mail-v2/doc.md`, approved by the owner, 2026-12-05): every ask
 * names its reader, the sender is told who it reaches and who can't read it, one waiting count per mail name, and the
 * dry run for several-bot connections that name no bot.
 *
 * ## Sabotage record
 *
 * Counting a reply in a thread as an unnamed ask failed "a reply in a thread is never an unnamed ask". Judging a bot by
 * one fixed person instead of its card's owner failed "a bot in a personal workspace's own person's care reads it".
 * Dropping the `unnamed` column from the tally failed "the ledger tallies unnamed asks and unbound sends per sender".
 * Counting every bot's items in the waiting count failed "waiting counts one bot by its mail name".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import mail from "../../../packages/shared/src/mail.cjs";
import comments from "../../../packages/shared/src/comments.cjs";
import { NAMED_BOT_ENFORCED, NAMED_READER_ENFORCED, readersLine, threadPeople, unboundSendVerdict, unnamedAskVerdict } from "../src/tools/notes/mailReaders.js";
import { readersOf, waitingFor } from "../src/workspaceStore/mailReaders.js";
import { mailRefusals } from "../src/workspaceStore/mailRefusals.js";
import { filedLines } from "../src/orient/mailThreads.js";
import { WAITING_PREFETCH_FLAG, namedBotOf, prefetchBoundBots, waitingLine, withWaitingLine } from "../src/mail/waiting.js";
import { HOMES } from "../src/workspaceStore/api.js";
import { durableSqlite } from "./durableSqlite.mjs";

const { EVERYONE } = mail;
const T0 = Date.parse("2026-12-06T01:00:00.000Z");
const at = (minutes) => new Date(T0 + minutes * 60_000).toISOString();

function events(...entries) {
  let text = "# Mail\n";
  for (const entry of entries) {
    const outcome = mail.appendMail(text, { kind: "mail", app: "agent", ...entry });
    assert.ok(!outcome.error, outcome.error);
    text = comments.applyChanges(text, outcome.changes);
  }
  return mail.parseMail(text).events;
}

/* -------------------------------------------------------------------------- */
/* Change 1: an ask names its reader                                          */
/* -------------------------------------------------------------------------- */

test("the refusals ship as a dry run", () => {
  assert.equal(NAMED_READER_ENFORCED, false, "enforced only once the dry run reads zero scripted senders (doc.md change 1)");
  assert.equal(NAMED_BOT_ENFORCED, false, "rides change 1's dry run (doc.md change 3)");
});

test("a new ask to everyone is an unnamed ask: warned in the dry run, refused once enforced", () => {
  const warned = unnamedAskVerdict({ mailKind: "ask", to: EVERYONE, replyTo: null });
  assert.match(warned.warn, /^dry run: from Wed Dec 9 this ask names no reader/);
  const refused = unnamedAskVerdict({ mailKind: "ask", to: EVERYONE, replyTo: null }, true);
  assert.match(refused.error, /^refused: this ask names no reader/);
});

test("a reply in a thread is never an unnamed ask, and notes, acks and named asks are not either", () => {
  assert.equal(unnamedAskVerdict({ mailKind: "ask", to: EVERYONE, replyTo: "t_ab12" }, true), null);
  assert.equal(unnamedAskVerdict({ mailKind: "note", to: EVERYONE, replyTo: null }, true), null);
  assert.equal(unnamedAskVerdict({ mailKind: "ack", to: EVERYONE, replyTo: "t_ab12" }, true), null);
  assert.equal(unnamedAskVerdict({ mailKind: "ask", to: "workhorse", replyTo: null }, true), null);
});

test("a thread's people are its senders and named readers, without the sender and everyone", () => {
  const listed = events(
    { at: at(0), from: "steve-jobs", to: "bug-basher", mailKind: "ask", text: "[topic: Build B] Ship it?" },
    { at: at(1), from: "bug-basher", to: EVERYONE, text: "On it." },
    { at: at(2), from: "grok-bot", to: "workhorse", text: "[topic: Other] Unrelated" },
  );
  const root = listed[0].at;
  assert.deepEqual(threadPeople(listed, root, "bug-basher").sort(), ["steve-jobs"]);
  assert.deepEqual(threadPeople(listed, root, "grok-bot").sort(), ["bug-basher", "steve-jobs"]);
});

test("the sender is told who it reaches, when each last checked in, and who can't read the note", async () => {
  const now = T0;
  const readersOf = async (names) =>
    names.map((name) =>
      name === "workhorse"
        ? { name, kind: "bot", sees: true, lastCheck: now - 12 * 60_000 }
        : name === "billy"
          ? { name, kind: "bot", sees: false, lastCheck: now, owner: "@tess" }
          : { name, kind: "bot", sees: true, lastCheck: null },
    );
  assert.equal(await readersLine({ to: "workhorse", root: null, events: [], from: "bug-basher", readersOf, now }), "told: workhorse (last checked in 12 min ago)");
  assert.equal(
    await readersLine({ to: "billy", root: null, events: [], from: "bug-basher", readersOf, now }),
    "told: billy CAN'T READ this note (@tess, whose bot it is, can't open it), so it never sees this line. Nobody who can read this note is told",
  );
  assert.equal(await readersLine({ to: "urkel", root: null, events: [], from: "bug-basher", readersOf, now }), "told: urkel (has never checked in)");
  assert.match(await readersLine({ to: EVERYONE, root: null, events: [], from: "bug-basher", readersOf, now }), /^told: nobody by name/);
  const listed = events({ at: at(0), from: "workhorse", to: "bug-basher", mailKind: "ask", text: "[topic: A] Test A?" });
  assert.equal(await readersLine({ to: EVERYONE, root: listed[0].at, events: listed, from: "bug-basher", readersOf, now }), "told (this thread's people): workhorse (last checked in 12 min ago)");
  // Where the object can't say, the names alone, never a guess that they read it.
  assert.equal(await readersLine({ to: "workhorse", root: null, events: [], from: "bug-basher", readersOf: async () => null, now }), "told: workhorse");
});

/* -------------------------------------------------------------------------- */
/* The object's side: readers and waiting                                     */
/* -------------------------------------------------------------------------- */

function objectStore({ owners, members, counts = [], comments: commentItems = [] }) {
  const cards = new Map(Object.entries(owners).map(([mailName, owner]) => [mailName, { slug: mailName, props: { holder: mailName, belongs_to: owner } }]));
  return {
    areaRoutines: {
      bots: { cardOfMail: (name) => cards.get(name) ?? null },
      inbox: { lastCheck: (bot) => (bot === "workhorse" ? T0 : null), counts: () => counts },
    },
    // `handleSees` asks the pings who a handle is; this stub answers by handle, so `personSees` is not reached.
    commentPings: { userOf: () => null },
    handles: { get: () => null },
    members: { getMeta: () => null },
    __sees: members,
    commentInbox: commentItems,
  };
}

test("a bot whose owner can't open the note is told as can't read; one whose card is unknown is not judged", () => {
  const store = objectStore({ owners: { workhorse: "@nora" }, members: {} });
  const note = { row: { path: "areas/private/mail/steve.md" } };
  const [workhorse, stranger, person] = readersOf(store, note, ["workhorse", "cursor", "@tess"]).readers;
  // No account known for @nora here: null, never "can read".
  assert.equal(workhorse.kind, "bot");
  assert.equal(workhorse.sees, null);
  assert.equal(workhorse.lastCheck, T0);
  assert.equal(stranger.kind, "unknown");
  assert.equal(person.kind, "person");
  assert.equal(readersOf(store, null, ["workhorse"]).found, false, "a note the asker may not see says nothing");
});

test("a bot in a personal workspace's own person's care reads it; another person's bot can't", () => {
  const store = objectStore({ owners: { workhorse: "@nora", billy: "@tess" }, members: {} });
  store.members = { getMeta: (key) => (key === "identity" ? { kind: "personal", slug: "nora" } : null), home: () => "object" };
  // A personal workspace's own person opens every note in it (`commentReach.js` `handleSees`).
  const [workhorse, billy] = readersOf(store, { row: { path: "notes/x.md" } }, ["workhorse", "billy"]).readers;
  assert.equal(workhorse.sees, true);
  assert.notEqual(billy.sees, true, "another person's bot is never told it reads by default");
});

test("waiting counts one bot by its mail name, its comments included", () => {
  const store = objectStore({ owners: {}, members: {}, counts: [{ bot: "bug-basher", count: 3, asks: 2, unread: 1 }, { bot: "workhorse", count: 9, asks: 9, unread: 9 }] });
  assert.deepEqual(waitingFor(store, "bug-basher", () => true), { served: true, count: 3, unread: 1 });
  assert.deepEqual(waitingFor(store, "Bug Basher", () => true), { served: true, count: 3, unread: 1 }, "a bot's name reads as its mail name");
  assert.deepEqual(waitingFor(store, "urkel", () => true), { served: true, count: 0, unread: 0 });
});

/* -------------------------------------------------------------------------- */
/* Change 3: one count per mail name, and several bots that name none         */
/* -------------------------------------------------------------------------- */

const BOTS = [{ bot: "steve-jobs" }, { bot: "bug-basher" }];

test("a several-bot connection that names no bot is warned in the dry run, refused once enforced", () => {
  assert.match(unboundSendVerdict({ bots: BOTS, as: undefined, joinedAs: undefined }).warn, /^dry run: from Wed Dec 9 this connection is several bots \("steve-jobs", "bug-basher"\)/);
  assert.match(unboundSendVerdict({ bots: BOTS, as: undefined, joinedAs: undefined }, true).error, /^refused: /);
  assert.equal(unboundSendVerdict({ bots: BOTS, as: "bug-basher", joinedAs: undefined }, true), null, "as names it");
  assert.equal(unboundSendVerdict({ bots: BOTS, as: undefined, joinedAs: "bug-basher" }, true), null, "its mailbox names it");
  assert.equal(unboundSendVerdict({ bots: [BOTS[0]], as: undefined, joinedAs: undefined }, true), null, "one bot is itself");
  assert.equal(unboundSendVerdict({ bots: BOTS, helper: { mail: "x" }, as: undefined }, true), null, "a helper is always itself");
});

test("the waiting count is for the bot the call names, never a guess among several", async () => {
  const store = { mail: { get: async (id) => (id === "mb_1" ? { name: "bug-basher" } : null) } };
  assert.equal(await namedBotOf(BOTS, { mailbox: "mb_1" }, store), "bug-basher");
  assert.equal(await namedBotOf(BOTS, { mail: { as: "steve-jobs" } }, store), "steve-jobs");
  assert.equal(await namedBotOf(BOTS, { args: { as: "steve-jobs" } }, store), "steve-jobs");
  assert.equal(await namedBotOf(BOTS, {}, store), null);
  assert.equal(await namedBotOf([BOTS[1]], {}, store), "bug-basher");
  assert.equal(await namedBotOf([], {}, store), null);
  assert.equal(waitingLine("bug-basher", { count: 0, unread: 0 }), "mail: 0 waiting for bug-basher");
  assert.equal(waitingLine("bug-basher", { count: 3, unread: 1 }), 'mail: 3 waiting for bug-basher (1 unread). List them: orient { for: "bug-basher", check: true }');
  assert.equal(waitingLine("bug-basher", null), null);
});

test("every answer to a bound bot ends with its waiting count; a check and a several-bot call that names none do not", async () => {
  const asked = [];
  const store = {
    actor: { grantId: "g1", client: "Claude" },
    objectMail: { waiting: async (bot) => (asked.push(bot), { count: 2, unread: 2 }) },
  };
  const result = { content: [{ type: "text", text: "ok" }] };
  // `boundBotsOf` reads no object here, so the connection is bound as none: nothing is added.
  assert.equal(await withWaitingLine(result, "read_note", {}, store), result);
  assert.deepEqual(asked, []);
  assert.equal(await withWaitingLine({ isError: true, content: [] }, "read_note", {}, store).then((each) => each.isError), true);
  assert.equal(await withWaitingLine(result, "orient", { check: true }, store), result);
});

test("the bound-bot lookup starts beside the call and the waiting line after it reuses it, asking the object once", async () => {
  let bound = 0;
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const client = { mail: { bound: async () => (bound++, await held, { served: true, bots: [{ bot: "tex-worker", name: "Tex Worker" }] }) } };
  const store = {
    actor: { workspaceId: "ws-prefetch", grantId: "g-prefetch", client: "Claude" },
    objectReading: { client, home: HOMES.OBJECT, scope: "team", names: [], workspaceId: "ws-prefetch" },
    objectMail: { waiting: async () => ({ count: 1, unread: 0 }) },
  };
  prefetchBoundBots("fetch", {}, store);
  await new Promise((resolve) => setImmediate(resolve));
  // Asked while the call would still be running, before any answer exists.
  assert.equal(bound, 1);
  release();
  const lined = await withWaitingLine({ content: [{ type: "text", text: "ok" }] }, "fetch", {}, store);
  assert.match(lined.content.at(-1).text, /mail: 1 waiting for tex-worker/);
  assert.equal(bound, 1);
  // A check lists its items already and a helper carries no line: nothing is asked for them.
  const quiet = { ...store, actor: { ...store.actor, grantId: "g-quiet" } };
  prefetchBoundBots("orient", { check: true }, quiet);
  prefetchBoundBots("fetch", {}, { ...quiet, actor: { ...quiet.actor, helper: true } });
  // A call that may bind or unbind a bot reads the bindings after its own change, never before.
  prefetchBoundBots("manage", {}, quiet);
  prefetchBoundBots("write", {}, quiet);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(bound, 1);
});

/* -------------------------------------------------------------------------- */
/* The dry run's ledger                                                       */
/* -------------------------------------------------------------------------- */

test("the ledger tallies unnamed asks and unbound sends per sender, and the roster names them", async () => {
  const { sql } = durableSqlite();
  const ledger = mailRefusals(sql, { now: () => T0 });
  ledger.record("n1", { sender: "grok-bot", client: "c1", outcome: "filed", unnamed: true });
  ledger.record("n1", { sender: "grok-bot", client: "c1", outcome: "filed", unbound: true });
  ledger.record("n1", { sender: "grok-bot", client: "c1", outcome: "filed" });
  ledger.record("n2", { sender: "workhorse", client: "c2", outcome: "filed" });
  const rows = new Map(ledger.tally(T0 - 1).map((row) => [row.sender, row]));
  assert.deepEqual([rows.get("grok-bot").filed, rows.get("grok-bot").unnamed, rows.get("grok-bot").unbound], [3, 1, 1]);
  assert.deepEqual([rows.get("workhorse").unnamed, rows.get("workhorse").unbound], [0, 0]);
  const store = { objectMail: { tally: async () => [...rows.values()].map((row) => ({ ...row, path: `bots/x/mail/${row.sender}.md` })) } };
  const lines = await filedLines(store, null, { now: T0 });
  assert.ok(lines.includes("Named readers, last 7 days: 1 new ask named no reader, 1 send from a several-bot connection named no bot (launch would refuse both)."), lines.join("\n"));
  assert.ok(lines.some((line) => line.startsWith("- grok-bot (c1): 1 unnamed, 1 no bot named")));
  assert.ok(!lines.some((line) => line.startsWith("- workhorse")), "a sender at zero is not named");
});

test("a ledger kept before the dry run's columns gains them", () => {
  const { sql } = durableSqlite();
  sql.exec("CREATE TABLE ws_mail_filed (id INTEGER PRIMARY KEY AUTOINCREMENT, note TEXT NOT NULL, sender TEXT NOT NULL, client TEXT, outcome TEXT NOT NULL, retry TEXT, at INTEGER NOT NULL)");
  sql.exec("INSERT INTO ws_mail_filed (note, sender, client, outcome, retry, at) VALUES ('n1', 'grok-bot', NULL, 'filed', NULL, ?)", T0);
  const ledger = mailRefusals(sql, { now: () => T0 });
  assert.equal(ledger.record("n1", { sender: "grok-bot", outcome: "filed", unnamed: true }), true);
  const [row] = ledger.tally(T0 - 1);
  assert.deepEqual([row.filed, row.unnamed, row.unbound], [2, 1, 0]);
});

test("with the flag on, the waiting count is asked beside a read too, and a call that reads mail still counts after", async () => {
  const session = { flags: [WAITING_PREFETCH_FLAG] };
  let counted = 0;
  let unread = 0;
  const client = { mail: { bound: async () => ({ served: true, bots: [{ bot: "tex-worker", name: "Tex Worker" }] }) } };
  const store = {
    actor: { workspaceId: "ws-early", grantId: "g-early", client: "Claude" },
    objectReading: { client, home: HOMES.OBJECT, scope: "team", names: [], workspaceId: "ws-early" },
    objectMail: { waiting: async () => (counted++, { count: 3, unread }) },
  };
  const args = { id: "projects/plan.md" };
  prefetchBoundBots("fetch", args, store, session);
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  // Asked while the call would still be running.
  assert.equal(counted, 1);
  const lined = await withWaitingLine({ content: [{ type: "text", text: "ok" }] }, "fetch", args, store);
  assert.match(lined.content.at(-1).text, /mail: 3 waiting for tex-worker/);
  assert.equal(counted, 1, "the line takes the count its call started");
  // A fetch of a note's mail marks it read: its count is asked after it, so the line shows what the read left.
  const reading = { id: "projects/plan.md", args: { mail: true } };
  prefetchBoundBots("fetch", reading, store, session);
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(counted, 1);
  unread = 0;
  await withWaitingLine({ content: [{ type: "text", text: "ok" }] }, "fetch", reading, store);
  assert.equal(counted, 2);
  // With the flag off (its rollback), nothing is counted early.
  prefetchBoundBots("search", { query: "x" }, store, { flags: [] });
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(counted, 2);
});
