// A bot replying to a person in their position conversation (`inbox/mail/direct/pos-1--pos-9.md`), and who the thread
// then waits on (Seyi, 2026-12-23, thread t_iyr6 between the person and grok-bot). Made-up mail only.
//
// Before: `to: "@ana"` / `to: "ana"` was refused ("nobody joined this note's mail as"), `role:pos-1` was refused as
// "pos-1 is no role here" on a store with no chart reader, and a reply `kind: "ask"` to everyone left the thread
// "Waiting on Grok Bot", because grok-bot is never `role:pos-9` by name.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import mail from "../../../packages/shared/src/mail.cjs";
import threads from "../../../packages/shared/src/texShared/mailThreads.cjs";
import { conversationPair, conversationSides } from "../../../packages/shared/src/texShared/mailConversation.cjs";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { servePositionMail } from "../src/workspaceStore/positionConversations.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";
import { seedChart } from "./orgSeats.mjs";

const RULES = [{ prefix: "inbox", vis: "team" }, { prefix: "bots", vis: "team" }];
const card = (holder, handle) => `---\nholder: ${holder}\nkind: agent\nbot: ${handle}\nbelongs_to: "@ana"\nreach: webhook\n---\n\n# ${holder}\n`;
const seat = (id, actor, kind = "bot", aliases = []) => ({ id, kind, actor, aliases, parent: null, areas: [], path: `organization/positions/${id}.md` });
const SEATS = [seat("pos-1", "u1", "human", ["founder"]), seat("pos-9", "grok-bot", "bot", ["ea"]), seat("pos-2", "atlas", "bot", ["cto"])];
const PAIR = "inbox/mail/direct/pos-1--pos-9.md";

async function world({ chartReader = true } = {}) {
  const db = new DatabaseSync(":memory:");
  const sql = { exec: (q, ...a) => { const st = db.prepare(q); if (st.columns().length === 0) { st.run(...a); return { toArray: () => [] }; } return { toArray: () => st.all(...a) }; } };
  const base = createMemoryStore();
  await base.put("bots/ana/grok-bot/about.md", card("Grok Bot", "grok-bot"));
  await base.put("bots/ana/atlas/about.md", card("Atlas", "atlas"));
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "inbox", visibility: "team" }, { prefix: "bots", visibility: "team" }], notes: [] },
    async setAccess() { return { ok: true, version: 2 }; },
  });
  store.env = { CONTEXT_MAIL_ROWS: "on" };
  store.actor = { workspaceId: "ws-test", workspaceSlug: "team", workspaceKind: "shared", client: "Cursor · @ana", clientName: "Cursor", grantId: "grant-1", name: "@ana", role: "editor" };
  const served = store.treeFacts;
  store.treeFacts = async (r) => (r.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(r));
  store.treeEntries = async () => (await base.list({})).objects;
  
  workspaceDecisionLedger(sql);
  seedChart(sql, { mailSeats: SEATS, links: [] });
  const bots = { cardOfMail: () => null, mailOf: (v) => v };
  const rows = { byNoteId: () => null, byPath: () => null };
  const inbox = botInbox(sql, { rows, directory: () => bots, orgCore: () => ({ hold: [] }) });
  botMailWatch(sql, { rows, objects: { get: () => null }, facts: { props: () => ({ props: [] }) }, tell: () => {}, defer: () => {}, orgCore: () => ({ hold: [] }), routines: { inbox, bots, budget: () => null } });
  const ids = new Map();
  const pathOf = (id) => [...ids].find(([, e]) => e === id)?.[0] ?? null;
  let bound = "grok-bot";
  store.objectBots = { position: async (action, fields) => servePositionMail(sql, bots, { action, audience: "member", userId: bound === null ? "u1" : bound, ...fields }, { sees: () => true, pathOf, routing: { hold: [] } }) };
  store.objectReading = { client: { mail: { bound: async () => ({ served: true, bots: bound ? [{ bot: bound, name: bound }] : [] }) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: "ws-test", userId: "u1" };
  if (chartReader) store.mailPositionChart = async (role) => {
    const positions = SEATS.map((s) => ({ ...s }));
    return { version: 1, authorityStale: false, chart: { positions }, deliverySeat: positions.find((p) => p.id === role || p.aliases.includes(role)) ?? null };
  };
  // The person writes from the Context app, so their lines are signed `@ana`; a bot writes bound as itself.
  const as = (bot) => {
    bound = bot;
    store.actor = { ...store.actor, userId: bot === null ? "u1" : undefined, clientId: bot === null ? "context_console" : "cursor" };
  };
  const text = async () => (await (await base.get(PAIR))?.text()) ?? "";
  const events = async () => mail.parseMail(await text()).events;
  return { store, as, events };
}

const said = (result) => result.content.map((part) => part.text).join("\n");
const write = (store, path, m) => toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path, mail: { used: 1, ...m } });
const stateOf = (events, place = PAIR) => threads.threadsOf(events, Date.now(), place).map((t) => [t.state, t.waitingOn]);

/** @ana (pos-1) asks grok-bot (pos-9) in their conversation; answers the thread id. */
async function asked(w) {
  w.as(null);
  const sent = await write(w.store, "inbox/mail/direct", { to: "role:pos-9", kind: "ask", topic: "Browser copy", text: "Can you check?" });
  assert.equal(sent.isError, undefined, said(sent));
  const opener = (await w.events()).find((e) => e.kind === "mail");
  assert.equal(opener.from, "@ana");
  return opener.thread;
}

for (const chartReader of [true, false]) {
  test(`a bot addresses the person by their handle, with or without @, in their conversation (chart reader: ${chartReader})`, async () => {
    const w = await world({ chartReader });
    const thread = await asked(w);
    w.as("grok-bot");
    for (const to of ["@ana", "ana", "@Ana"]) {
      const reply = await write(w.store, PAIR, { to, kind: "ask", reply_to: thread, text: `Need your yes (${to})` });
      assert.equal(reply.isError, undefined, said(reply));
      const last = (await w.events()).filter((e) => e.kind === "mail").at(-1);
      assert.equal(last.to, "role:pos-1", to);
    }
    assert.deepEqual(stateOf(await w.events()), [["waiting", "role:pos-1"]]);
  });

  test(`a bot addresses the person's position with role:pos-1 (chart reader: ${chartReader})`, async () => {
    const w = await world({ chartReader });
    const thread = await asked(w);
    w.as("grok-bot");
    const reply = await write(w.store, PAIR, { to: "role:pos-1", kind: "ask", reply_to: thread, text: "Need your yes" });
    assert.equal(reply.isError, undefined, said(reply));
    assert.equal((await w.events()).filter((e) => e.kind === "mail").at(-1).to, "role:pos-1");
    assert.deepEqual(stateOf(await w.events()), [["waiting", "role:pos-1"]]);
  });
}

test("a bot's reply that is an ask and names nobody asks the other side, and the thread waits on the person", async () => {
  const w = await world();
  const thread = await asked(w);
  w.as("grok-bot");
  assert.deepEqual(stateOf(await w.events()), [["waiting", "role:pos-9"]]);
  const reply = await write(w.store, PAIR, { kind: "ask", reply_to: thread, text: "Which one first?" });
  assert.equal(reply.isError, undefined, said(reply));
  assert.equal((await w.events()).filter((e) => e.kind === "mail").at(-1).to, "role:pos-1");
  assert.deepEqual(stateOf(await w.events()), [["waiting", "role:pos-1"]]);
  assert.equal(mail.openAsk(await w.events(), PAIR)?.to, "role:pos-1");
});

test("a bot's plain reply to everyone answers the person's ask, so the thread no longer waits on the bot", async () => {
  const w = await world();
  const thread = await asked(w);
  w.as("grok-bot");
  const reply = await write(w.store, PAIR, { reply_to: thread, text: "Checked, all good." });
  assert.equal(reply.isError, undefined, said(reply));
  assert.deepEqual(stateOf(await w.events()), [["answered", null]]);
  assert.equal(mail.openAsk(await w.events(), PAIR), null);
});

test("a handle nobody in the conversation wrote as is still refused, and told the conversation's sides", async () => {
  const w = await world();
  const thread = await asked(w);
  w.as("grok-bot");
  const reply = await write(w.store, PAIR, { to: "@nobody", reply_to: thread, text: "hi" });
  assert.equal(reply.isError, true);
  assert.match(said(reply), /nobody joined this note's mail as "@nobody".*In this conversation the other side is "role:pos-1" or "role:pos-9"/);
});

// The lines of t_iyr6 as they were written on 2026-12-23: the bot's replies went to everyone.
const line = (at, from, to, kind, re) => `- ${at} ${from} (x) to ${to}${kind ? ` [${kind}]` : ""}${re ? ` [re ${re}]` : ""}: hi`;
const O = "2026-12-23T03:25:32.585Z";
const noteOf = (lines) => mail.parseMail("```mail\n" + lines.join("\n") + "\n```\n").events;
const NOW = Date.parse("2026-12-23T11:10:00Z");

test("lines already written: the bot's ask to everyone in the thread waits on the person's side", () => {
  const events = noteOf([
    line(O, "@ana", "role:pos-9", "ask"),
    line("2026-12-23T09:34:51.436Z", "grok-bot", "everyone", null, O),
    line("2026-12-23T10:05:41.406Z", "grok-bot", "everyone", "ask", O),
  ]);
  assert.deepEqual(threads.threadsOf(events, NOW, PAIR).map((t) => [t.state, t.waitingOn]), [["waiting", "role:pos-1"]]);
  assert.deepEqual(threads.threadsOf(events, NOW, "pos-1--pos-9").map((t) => [t.state, t.waitingOn]), [["waiting", "role:pos-1"]]);
  assert.equal(mail.openAsk(events, PAIR)?.to, "role:pos-1");
  // Without the note's place, read as before.
  assert.deepEqual(threads.threadsOf(events, NOW).map((t) => [t.state, t.waitingOn]), [["waiting", "role:pos-9"]]);
});

test("lines already written: the bot's plain reply to everyone answers, and the person's next line waits on the bot again", () => {
  const answered = noteOf([line(O, "@ana", "role:pos-9", "ask"), line("2026-12-23T09:34:51.436Z", "grok-bot", "everyone", null, O)]);
  assert.deepEqual(threads.threadsOf(answered, NOW, PAIR).map((t) => [t.state, t.waitingOn]), [["answered", null]]);
  const again = noteOf([
    line(O, "@ana", "role:pos-9", "ask"),
    line("2026-12-23T10:05:41.406Z", "grok-bot", "everyone", "ask", O),
    line("2026-12-23T11:00:48.509Z", "@ana", "role:pos-9", null, O),
  ]);
  assert.deepEqual(threads.threadsOf(again, NOW, PAIR).map((t) => [t.state, t.waitingOn]), [["waiting", "role:pos-9"]]);
});

test("outside a position conversation nothing changes", () => {
  const events = noteOf([line(O, "billy", "workhorse", "ask"), line("2026-12-23T09:34:51.436Z", "workhorse", "everyone", "ask", O)]);
  assert.deepEqual(threads.threadsOf(events, NOW, "areas/ops/mail/billy.md").map((t) => [t.state, t.waitingOn]), [["answered", null]]);
  assert.deepEqual(mail.openAsk(events, "areas/ops/mail/billy.md"), mail.openAsk(events));
});

test("a conversation's sides are read from its lines", () => {
  assert.deepEqual(conversationPair(PAIR), ["pos-1", "pos-9"]);
  assert.equal(conversationPair("inbox/mail/direct/bot-a--bot-b.md"), null);
  const sides = conversationSides(noteOf([line(O, "@ana", "role:pos-9", "ask")]), PAIR);
  assert.equal(sides.personSide("@ana"), "role:pos-1");
  assert.equal(sides.otherSideOf("grok-bot"), "role:pos-1");
  assert.equal(sides.same("grok-bot", "role:pos-9"), true);
});

// Seyi, 2026-12-23, t_iih2 in pos-1--pos-26: a bot's status update addressed to him, with no ask tag, showed as
// waiting on him, and so did its plain follow-up replies addressed to him. "can we fix that behavior".
const T1 = "2026-12-23T09:00:00.000Z";
const T2 = "2026-12-23T09:10:00.000Z";
const T3 = "2026-12-23T09:20:00.000Z";
const states = (lines, place = PAIR) => threads.threadsOf(noteOf(lines), NOW, place).map((t) => [t.kind, t.state, t.waitingOn]);

test("a bot's plain update that opens a thread to the person is a note, not an ask on them", () => {
  assert.deepEqual(states([line(O, "@ana", "role:pos-9", "ask"), line(T1, "grok-bot", "role:pos-1", null)]), [
    ["ask", "waiting", "role:pos-9"],
    ["note", "open", null],
  ]);
});

test("a bot's plain reply addressed to the person does not put the thread back on them, and answers when it waited on the bot", () => {
  // The bot opened a plain update to the person, the person asked why it waits on them, the bot answered to the person.
  assert.deepEqual(states([
    line(O, "@ana", "role:pos-9", "ask"),
    line(T1, "grok-bot", "role:pos-1", null),
    line(T2, "@ana", "role:pos-9", null, T1),
    line(T3, "grok-bot", "role:pos-1", null, T1),
  ])[1], ["note", "answered", null]);
  // A plain follow-up to the person after the bot's own ask to them leaves that ask waiting on them.
  assert.deepEqual(states([
    line(O, "@ana", "role:pos-9", "ask"),
    line(T1, "grok-bot", "role:pos-1", "ask"),
    line(T2, "grok-bot", "role:pos-1", null, T1),
  ])[1], ["ask", "waiting", "role:pos-1"]);
  // The bot's ask back, addressed to the person, still waits on them.
  assert.deepEqual(states([
    line(O, "@ana", "role:pos-9", "ask"),
    line(T1, "grok-bot", "role:pos-1", "ask", O),
  ])[0], ["ask", "waiting", "role:pos-1"]);
});

test("a person's plain line to the bot still waits on the bot, and between two bots a named plain line still waits", () => {
  assert.deepEqual(states([line(O, "@ana", "role:pos-9", null), line(T1, "@ana", "role:pos-9", null, O)])[0], ["ask", "waiting", "role:pos-9"]);
  const bots = "inbox/mail/direct/pos-2--pos-9.md";
  assert.deepEqual(states([line(O, "atlas", "role:pos-9", null)], bots)[0], ["ask", "waiting", "role:pos-9"]);
});
