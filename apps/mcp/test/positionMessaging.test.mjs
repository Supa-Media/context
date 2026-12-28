// SUPA-234 position messaging through `write mail` (`tools/notes/mailPosition.js`), with the workspace object's side
// (`workspaceStore/positionConversations.js`) run over SQLite and the mail watch reading what the tool wrote. Invented
// positions and bots only. The fixture replay against the same store is in `orgCoreAcceptance.test.mjs`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import mail from "../../../packages/shared/src/mail.cjs";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { botCheckAnswer } from "../src/orient/botCheck.js";
import { owedOf } from "../../../infra/bot-runner/src/work.mjs";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { conversationPath, conversationPositions, servePositionMail } from "../src/workspaceStore/positionConversations.js";
import { isWorking, obligations, WORKING_IDLE_MS } from "../src/workspaceStore/obligations.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";
import { seedChart, replaceChart } from "./orgSeats.mjs";
import { setTexInbox } from "../src/workspaceStore/texInbox.js";
import { stagePersonLine } from "../src/workspaceStore/personLines.js";
import { noCard } from "./cardRead.mjs";

const RULES = [{ prefix: "inbox", vis: "team" }, { prefix: "bots", vis: "team" }];
const card = (holder, handle) => `---\nholder: ${holder}\nkind: agent\nbot: ${handle}\nbelongs_to: "@ana"\nreach: webhook\n---\n\n# ${holder}\n`;
const seat = (id, actor, kind = "bot", aliases = [], parent = null) => ({ id, kind, actor, aliases, parent, areas: [], path: `organization/positions/${id}.md` });
const START = [{ ...seat("pos-1", "beacon", "bot", ["ops-lead"]), title: "Ops lead" }, { ...seat("pos-2", "atlas", "bot", ["cto"]), title: "CTO" }, seat("pos-10", "wren", "bot", ["design-lead"]), seat("pos-5", "u1", "human", ["founder"])];

function sqlite() {
  const db = new DatabaseSync(":memory:");
  return { exec: (q, ...args) => { const rows = db.prepare(q).all(...args); return { toArray: () => rows }; } };
}

async function world(start = START) {
  const SEATS = start.map((s) => ({ ...s }));
  const base = createMemoryStore();
  for (const [name, handle] of [["Beacon", "beacon"], ["Atlas", "atlas"], ["Wren", "wren"]]) await base.put(`bots/ana/${handle}/about.md`, card(name, handle));
  await base.put("bots/ana/beacon/mail/atlas.md", "# Mail with Beacon\n");
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "inbox", visibility: "team" }, { prefix: "bots", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceSlug: "team", workspaceKind: "shared", client: "Cursor · @ana", clientName: "Cursor", grantId: "grant-1", name: "@ana", role: "editor" };
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;

  // The workspace object: the published chart, the mail watch and position mail, over one SQLite.
  const sql = sqlite();
  const ledger = workspaceDecisionLedger(sql);
  let version = 1;
  assert.equal(seedChart(sql, { mailSeats: SEATS, links: [] }).ok, true);
  const bots = { cardOfMail: (name) => (["beacon", "atlas", "wren"].includes(name) ? { props: { belongs_to: "@ana" } } : null), mailOf: (v) => v };
  const ids = new Map();
  const texts = new Map();
  const idOf = (path) => (ids.has(path) ? ids.get(path) : (ids.set(path, "n" + (ids.size + 1)), ids.get(path)));
  const pathOf = (id) => [...ids].find(([, each]) => each === id)?.[0] ?? null;
  const rows = { byNoteId: (id) => (pathOf(id) ? { path: pathOf(id) } : null), byPath: (path) => (ids.has(path) ? { noteId: ids.get(path) } : null) };
  const inbox = botInbox(sql, { rows, directory: () => bots, orgCore: () => ({ hold: [] }) });
  const watch = botMailWatch(sql, {
    rows,
    objects: { get: (key) => ({ body: new TextEncoder().encode(texts.get(pathOf(key.slice(6, -3))) ?? "") }) },
    facts: { props: () => ({ props: [] }) },
    tell: () => {},
    defer: () => {},
    orgCore: () => ({ hold: [] }),
    routines: { inbox, bots, budget: () => null },
  });
  /** What the object would read after a save: every note's text, then the watch. */
  async function sync() {
    for (const { key } of (await base.list({})).objects) {
      if (!/^mail\/|\/mail\/|^inbox\/mail\//.test(key)) continue;
      const text = await (await base.get(key)).text();
      if (texts.get(key) === text) continue;
      texts.set(key, text);
      watch.noted(`notes/${idOf(key)}.md`, { created: false, changed: true });
    }
    watch.drain();
  }
  // As the gateway asks it: the reader's audience and account ride with every call (`store/objectBots.js`).
  store.objectBots = { position: async (action, fields) => servePositionMail(sql, bots, { action, audience: "member", userId: "u1", ...fields }, { sees: () => true, pathOf, routing: { hold: [] } }) };
  let bound = "beacon";
  store.objectReading = { client: { mail: { bound: async () => ({ served: true, bots: bound ? [{ bot: bound, name: bound }] : [] }) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: "ws-test", userId: "u1" };
  store.mailPositionChart = async (role) => {
    const positions = SEATS.map((s) => ({ ...s }));
    const deliverySeat = positions.find((p) => p.id === role || p.aliases.includes(role)) ?? null;
    return { version, authorityStale: false, chart: { positions }, deliverySeat };
  };
  const as = async (bot) => {
    bound = bot;
    // A store keeps the bound bots it asked for once per actor: a new actor is a new connection.
    store.actor = { ...store.actor, ...(bot === null ? { userId: "u1" } : {}) };
  };
  const text = async (key) => (await (await base.get(key))?.text()) ?? null;
  const reassign = (id, actor) => {
    const i = SEATS.findIndex((s) => s.id === id);
    SEATS[i] = { ...SEATS[i], actor };
    assert.equal(replaceChart(sql, version, { mailSeats: SEATS, links: [] }).ok, true);
    version += 1;
  };
  return { store, sync, as, text, sql, bots, pathOf, reassign, inbox };
}

const said = (result) => result.content.map((part) => part.text).join("\n");
const write = (store, path, mailArgs) => toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path, mail: { used: 1, ...mailArgs } });
const lines = async (text, path) => mail.parseMail((await text(path)) ?? "").events.filter((e) => e.kind === "mail");

test("conversation paths sort the two position numbers numerically and refuse anything else", () => {
  assert.equal(conversationPath("pos-10", "pos-2"), "inbox/mail/direct/pos-2--pos-10.md");
  assert.equal(conversationPath("pos-2", "pos-10"), "inbox/mail/direct/pos-2--pos-10.md");
  assert.equal(conversationPath("pos-2", "pos-2"), null);
  assert.equal(conversationPath("cto", "pos-2"), null);
  assert.deepEqual(conversationPositions("inbox/mail/direct/pos-2--pos-10.md"), ["pos-2", "pos-10"]);
  // Out of order, padded or nested: not a conversation note.
  for (const path of ["inbox/mail/direct/pos-10--pos-2.md", "inbox/mail/direct/pos-02--pos-10.md", "x/inbox/mail/direct/pos-1--pos-2.md", "inbox/mail/direct/pos-1--pos-1.md", "mail/direct/pos-1--pos-2.md"]) {
    assert.equal(conversationPositions(path), null, path);
  }
});

test("SUPA-225 through write mail: an ask by role, a reply with no reference settles nothing, a reply by reference settles only it", async () => {
  const { store, sync, as, text, sql, bots, pathOf, reassign } = await world();
  const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
  // Beacon (pos-1) asks the CTO by slug, naming no note: it lands in the pair's one conversation.
  await as("beacon");
  const asked = await write(store, "inbox/mail/direct", { to: "role:cto", kind: "ask", topic: "Pilot the revised inbox?", text: "Can we pilot it?" });
  assert.equal(asked.isError, undefined, said(asked));
  const second = await write(store, "inbox/mail/direct", { to: "role:pos-2", kind: "ask", topic: "Review wording", text: "Can you review it?" });
  assert.equal(second.isError, undefined, said(second));
  await sync();
  assert.equal((await lines(text, PAIR)).length, 2);
  assert.equal((await lines(text, PAIR))[0].to, "role:pos-2");
  // The new conversation names both positions by title, in front matter for the app and in its heading (Dev2, 2026-12-16).
  const made = await text(PAIR);
  assert.match(made, /^---\npositions:\n  pos-1: "Ops lead"\n  pos-2: "CTO"\n---\n# Mail between Ops lead and CTO\n/);
  const inbox = () => servePositionMail(sql, bots, { action: "inbox", by: "atlas", as: "pos-2" }, { sees: () => true, pathOf, routing: { hold: [] } });
  const [pilot, wording] = inbox().items;
  assert.match(pilot.ref, /^r_[a-z2-7]{20}$/);
  assert.equal(pilot.path, PAIR);

  // Atlas answers with a new topic and no reference (the SUPA-225 mistake): nothing settles, both refs are offered.
  await as("atlas");
  // The same topic is refused and pointed at its open thread (agent mail's own guard)...
  assert.match(said(await write(store, "inbox/mail/direct", { to: "role:ops-lead", topic: "Pilot the revised inbox?", text: "Yes, pilot it." })), /already open as t_/);
  const stray = await write(store, "inbox/mail/direct", { to: "role:ops-lead", topic: "Re: inbox pilot", text: "Yes, pilot it." });
  assert.equal(stray.isError, undefined, said(stray));
  assert.match(said(stray), /this line answers no ask/);
  assert.ok(said(stray).includes(pilot.ref) && said(stray).includes(wording.ref), said(stray));
  await sync();
  assert.equal(inbox().items.length, 2, "nothing was settled by subject");

  // By reference: the answer lands in the ask's own thread and settles exactly that ask.
  const answered = await write(store, "anything.md", { reply_to: pilot.ref, text: "Yes, pilot it." });
  assert.equal(answered.isError, undefined, said(answered));
  assert.match(said(answered), new RegExp(`answered ${pilot.ref} in ${PAIR} \\(thread ${pilot.thread}\\) as atlas for pos-2; it settles that ask only\\. Receipt (\\S+)`));
  const receipt = /Receipt (\S+)/.exec(said(answered))[1];
  const last = (await lines(text, PAIR)).at(-1);
  assert.equal(last.thread, pilot.thread);
  assert.equal(last.to, "role:pos-1", "the answer goes back to the asking position");
  await sync();
  assert.deepEqual(inbox().items.map((i) => i.ref), [wording.ref], "only the addressed ask cleared");

  // A retry returns the same receipt and writes nothing.
  const count = (await lines(text, PAIR)).length;
  const again = await write(store, "anything.md", { reply_to: pilot.ref, text: "Yes, pilot it." });
  assert.match(said(again), new RegExp(`Receipt ${receipt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(already sent`));
  assert.equal((await lines(text, PAIR)).length, count);

  // Another position cannot use the reference; a made-up one is stale. Neither names the hidden ask.
  await as("wren");
  const foreign = await write(store, "x.md", { reply_to: wording.ref, text: "x" });
  assert.equal(foreign.isError, true);
  assert.match(said(foreign), /stale or not yours/);
  assert.doesNotMatch(said(foreign), /Review wording|pos-2|pos-1--pos-2/);
  await as("atlas");
  assert.match(said(await write(store, "x.md", { reply_to: "r_aaaaaaaaaaaaaaaaaaaa", text: "x" })), /stale or not yours/);

  // The CTO changes hands: the former holder can do nothing at once; the new one answers the open ask.
  reassign("pos-2", "wren-two");
  assert.match(said(await write(store, "x.md", { reply_to: wording.ref, text: "x" })), /bind this connection|cannot act as|stale/);
  await as("wren");
  // Wren holds pos-10 only: still not its ask.
  assert.equal((await write(store, "x.md", { reply_to: wording.ref, text: "x" })).isError, true);
});

test("a conversation FYI owes nothing, and a legacy ask is answered in its original note", async () => {
  const { store, sync, as, text, sql, bots, pathOf } = await world();
  // An old role ask in a bot's own mail folder, from before conversations.
  await as("beacon");
  const legacy = await write(store, "bots/ana/beacon/mail/atlas.md", { to: "role:cto", kind: "ask", topic: "Old staging ask", text: "Staging?" });
  assert.equal(legacy.isError, undefined, said(legacy));
  // An FYI in the conversation: no ask, nothing owed.
  await as("wren");
  // The old folder name is still taken as the call's path, and lands in the inbox conversation (Dev2, 2026-12-16).
  const fyi = await write(store, "mail/direct", { to: "role:cto", topic: "Hello", text: "Hi" });
  assert.equal(fyi.isError, undefined, said(fyi));
  assert.ok(await text("inbox/mail/direct/pos-2--pos-10.md"));
  // A position with no title keeps its id.
  assert.match(await text("inbox/mail/direct/pos-2--pos-10.md"), /positions:\n  pos-2: "CTO"\n---\n# Mail between CTO and pos-10\n/);
  assert.equal(await text("mail/direct/pos-2--pos-10.md").catch(() => null), null);
  await sync();
  const inbox = () => servePositionMail(sql, bots, { action: "inbox", by: "atlas", as: "pos-2" }, { sees: () => true, pathOf, routing: { hold: [] } });
  assert.deepEqual(inbox().items.map((i) => i.path), ["bots/ana/beacon/mail/atlas.md"]);
  const [old] = inbox().items;
  await as("atlas");
  const answered = await write(store, "inbox/mail/direct", { reply_to: old.ref, text: "Done." });
  assert.equal(answered.isError, undefined, said(answered));
  const last = (await lines(text, "bots/ana/beacon/mail/atlas.md")).at(-1);
  assert.equal(last.thread, old.thread);
  assert.equal(last.text, "Done.");
  await sync();
  assert.deepEqual(inbox().items, []);
});

test("position mail needs a bound bot and a position it acts as", async () => {
  const { store, as } = await world();
  await as("stranger");
  const refused = await write(store, "inbox/mail/direct", { to: "role:cto", kind: "ask", topic: "x", text: "x" });
  assert.equal(refused.isError, true);
  assert.match(said(refused), /cannot act as/);
  await as("beacon");
  assert.match(said(await write(store, "inbox/mail/direct", { kind: "ask", topic: "x", text: "x" })), /pass to: "role:/);
  assert.match(said(await write(store, "inbox/mail/direct", { to: "role:nobody", kind: "ask", topic: "x", text: "x" })), /no position in the org chart/);
  assert.match(said(await write(store, "inbox/mail/direct", { to: "role:ops-lead", kind: "ask", topic: "x", text: "x" })), /two different numbered positions/);
});

test("an ack by reference marks the ask as being worked on and settles nothing; only its position can", async () => {
  const { store, sync, as, text, sql, bots, pathOf } = await world();
  const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
  await as("beacon");
  assert.equal((await write(store, "inbox/mail/direct", { to: "role:pos-2", kind: "ask", topic: "Ship the pilot", text: "Can you ship it?" })).isError, undefined);
  await sync();
  const inbox = () => servePositionMail(sql, bots, { action: "inbox", by: "atlas", as: "pos-2" }, { sees: () => true, pathOf, routing: { hold: [] } });
  const [ask] = inbox().items;
  const owed = obligations(sql);
  const row = () => sql.exec("SELECT * FROM ws_obligations WHERE position = 'pos-2' AND thread = ?", ask.thread).toArray()[0];
  // Another position cannot claim it.
  await as("wren");
  assert.match(said(await write(store, "x.md", { reply_to: ask.ref, kind: "ack", text: "On it" })), /stale or not yours/);
  await as("atlas");
  const picked = await write(store, "x.md", { reply_to: ask.ref, kind: "ack", text: "On it. PR opened: https://example.invalid/pr/1" });
  assert.equal(picked.isError, undefined, said(picked));
  assert.match(said(picked), new RegExp(`${ask.ref} in ${PAIR} \\(thread ${ask.thread}\\) is marked as being worked on by atlas for pos-2`));
  await sync();
  const last = (await lines(text, PAIR)).at(-1);
  assert.equal(last.thread, ask.thread);
  assert.equal(row().started_by, "atlas");
  assert.equal(isWorking(row(), Date.now()), true);
  assert.equal(inbox().items.length, 1, "the ack answers nothing");
  assert.deepEqual(owed.workload(Date.now()).positions.find((p) => p.position === "pos-2"), { position: "pos-2", open: 1, working: 1, waiting: 0 });
  // The answer by reference still settles it.
  assert.equal((await write(store, "x.md", { reply_to: ask.ref, text: "Shipped." })).isError, undefined);
  await sync();
  assert.equal(inbox().items.length, 0);
  assert.equal(owed.workload(Date.now()).positions.find((p) => p.position === "pos-2"), undefined);
});

// SUPA-309: on Dec 23, 2026 Urkel acked a person's role mail within a minute; the work list never said so, and the runner
// started three more runs for an ask that was not left unanswered, then gave up on it.
test("role mail its bot acked reads as accepted in the work list, so the runner does not owe it again", async () => {
  const { store, sync, as, inbox, text, sql } = await world();
  await as(null);
  const ask = await write(store, "inbox/mail/direct", { to: "role:cto", kind: "ask", topic: "Highlights", text: "Make them yellow" });
  assert.equal(ask.isError, undefined, said(ask));
  await sync();
  const check = async (bot, at, options = {}) => {
    const items = inbox.check(bot, () => true, at, true);
    const answer = await botCheckAnswer({ treeFacts: noCard, objectBots: { check: async () => ({ items, cursor: 0 }) } }, bot, null, 100, async () => [{ bot, name: bot }], { work: true, ...options });
    return JSON.parse(answer.content[0].text);
  };
  const owed = (page) => owedOf({ scope: null, view: { tasks: page.tasks.map((task) => ({ ...task, from: "@ana" })) } }).length;
  const before = await check("atlas");
  assert.equal(before.tasks[0].state, undefined);
  assert.equal(owed(before), 1, "read and not answered is owed");

  await as("atlas");
  const [{ ref }] = inbox.check("atlas", () => true, undefined, true);
  assert.equal((await write(store, "x.md", { reply_to: ref, kind: "ack", text: "On it" })).isError, undefined);
  await sync();
  // The runner's last read passes the snapshot it holds: it must not hear "unchanged".
  const after = await check("atlas", undefined, { workSnapshot: before.snapshot });
  assert.equal(after.unchanged, undefined);
  assert.equal(after.tasks[0].state, "accepted");
  assert.equal(after.tasks[0].disposition, "actionable", "an ack settles nothing: the work is still the bot's");
  assert.equal(after.tasks[0].version, before.tasks[0].version, "a helper's claim on the ask stays good");
  assert.equal(owed(after), 0);

  assert.equal(owed(await check("atlas", Date.now() + WORKING_IDLE_MS + 60_000)), 1, "an ack with nothing after it lapses");

  // A newer line from the person has not been acked.
  await as(null);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await write(store, "inbox/mail/direct/pos-2--pos-5.md", { to: "role:pos-2", reply_to: after.tasks[0].thread, text: "And folders?" })).isError, undefined);
  // As the gateway does for a line a person sends from their own connection (`personLines.js`).
  const mine = (await lines(text, "inbox/mail/direct/pos-2--pos-5.md")).at(-1);
  stagePersonLine(sql, { noteId: sql.exec("SELECT note_id FROM ws_position_mail").toArray()[0].note_id, sender: mine.from, at: mine.at, account: "u1" });
  await sync();
  const again = await check("atlas");
  assert.equal(again.tasks[0].state, undefined);
  assert.equal(owed(again), 1);
});

// Dev2, 2026-12-16 ("anything should be doable over MCP"): a person's own connection, bound as no bot, writes position
// mail as the position they hold, and only that one; a bot whose name reads like their account id is not them.
test("a person's own connection writes position mail as the position they hold", async () => {
  const { store, as, sync, text } = await world();
  await as(null);
  const sent = await write(store, "inbox/mail/direct", { to: "role:cto", kind: "ask", topic: "From the founder", text: "Can you look?" });
  assert.equal(sent.isError, undefined, said(sent));
  const path = "inbox/mail/direct/pos-2--pos-5.md";
  assert.equal((await lines(text, path)).at(-1).to, "role:pos-2");
  await sync();
  // Not as a position they don't hold.
  assert.match(said(await write(store, "inbox/mail/direct", { to: "role:cto", position: "pos-1", kind: "ask", topic: "x", text: "x" })), /cannot act as/);
});

test("the object takes a person's account only from the reader, and never lets a bot act as a person's position", () => {
  const sql = sqlite();
  assert.equal(seedChart(sql, { mailSeats: START, links: [] }).ok, true);
  const bots = { cardOfMail: () => null, mailOf: (v) => v };
  const ask = (fields) => servePositionMail(sql, bots, { action: "acts", as: "pos-5", audience: "member", ...fields }, { sees: () => true, pathOf: () => null, routing: { hold: [] } });
  assert.equal(ask({ by: "u1", userId: "u1", human: true }).position, "pos-5");
  // Naming someone else's account is refused, and so is a bot whose mail name is that account id.
  assert.equal(ask({ by: "u1", userId: "u2", human: true }).ok, false);
  assert.equal(ask({ by: "u1", userId: "u1", human: true, audience: "chat" }).ok, false);
  assert.equal(ask({ by: "u1", userId: "u1" }).ok, false);
  // And a person can't act as a bot's position by naming its bot.
  assert.equal(servePositionMail(sql, bots, { action: "acts", as: "pos-2", by: "atlas", userId: "atlas", human: true, audience: "member" }, { sees: () => true, pathOf: () => null, routing: { hold: [] } }).ok, false);
});

// Seyi, 2026-12-23: his 18:53Z and 18:55Z follow-up questions to Torvalds in "Team Output" were plain replies in the
// pos-1--pos-3 conversation. They woke Torvalds, but a plain reply in a conversation opened nothing, so no run saw them
// as owed and they went unanswered.
test("a person's plain follow-up in a position conversation is owed by the bot again", async () => {
  const { store, sync, as, text, sql, bots, pathOf } = await world();
  const PAIR = "inbox/mail/direct/pos-2--pos-5.md";
  const inbox = () => servePositionMail(sql, bots, { action: "inbox", by: "atlas", as: "pos-2" }, { sees: () => true, pathOf, routing: { hold: [] } });
  await as(null);
  const asked = await write(store, "inbox/mail/direct", { to: "role:cto", kind: "ask", topic: "Team output", text: "Why so slow?" });
  assert.equal(asked.isError, undefined, said(asked));
  await sync();
  const [ask] = inbox().items;
  assert.ok(ask, "the person's ask is owed");
  await as("atlas");
  const answered = await write(store, "inbox/mail/direct", { reply_to: ask.ref, text: "Here is the status." });
  assert.equal(answered.isError, undefined, said(answered));
  await sync();
  assert.equal(inbox().items.length, 0, "the bot's answer settles the ask");
  // The person follows up in the same thread without marking it an ask.
  await as(null);
  const followUp = await write(store, PAIR, { to: "role:cto", reply_to: ask.thread, text: "ok so what is the blocker?" });
  assert.equal(followUp.isError, undefined, said(followUp));
  // As the gateway does for a line a person sends from their own connection (`personLines.js`).
  const mine = (await lines(text, PAIR)).at(-1);
  const id = sql.exec("SELECT note_id FROM ws_position_mail WHERE thread = ?", ask.thread).toArray()[0].note_id;
  stagePersonLine(sql, { noteId: id, sender: mine.from, at: mine.at, account: "u1" });
  await sync();
  const last = (await lines(text, PAIR)).at(-1);
  assert.equal(inbox().items.length, 1, "the person's follow-up is owed by the bot again");
});

// Tex answers what a position it holds was sent from a check-in, whose client is named "Tex, checking in" (SUPA-367).
// Sabotage, confirmed: the check-in's line of `unjoinedName` in `mail.js` taken out -> signed "tex-checking-in", still owed.
test("a check-in answers an ask to Tex's position as tex, in its thread, and that settles it", async () => {
  const w = await world([...START.filter((s) => s.id !== "pos-10"), seat("pos-10", "tex", "bot", [], "pos-5")]);
  const woken = [];
  setTexInbox(w.sql, () => true, (account) => woken.push(account));
  const path = "inbox/mail/direct/pos-1--pos-10.md";
  const sent = await write(w.store, "inbox/mail/direct", { to: "role:pos-10", kind: "ask", topic: "Tent", text: "Which tent?" });
  assert.equal(sent.isError, undefined, said(sent));
  await w.sync();
  assert.deepEqual(woken, ["u1"]);
  const [ask] = await lines(w.text, path);
  await w.as(null);
  w.store.actor = { ...w.store.actor, client: "Tex, checking in", clientName: "Tex, checking in", clientId: "context_heartbeat" };
  const answered = await write(w.store, path, { text: "The blue one.", reply_to: ask.thread ?? ask.at, used: 0 });
  assert.equal(answered.isError, undefined, said(answered));
  await w.sync();
  const [, line] = await lines(w.text, path);
  assert.deepEqual([line.from, line.replyTo], ["tex", ask.at]);
  assert.equal(w.sql.exec("SELECT COUNT(*) AS n FROM ws_obligations WHERE receipt IS NULL").toArray()[0].n, 0);
  assert.deepEqual(woken, ["u1"], "its own answer wakes nobody");
});
