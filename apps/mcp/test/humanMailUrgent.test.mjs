// SUPA-267 (projects/bot-direct-chat/brief.md): every line a person who can mail a bot sends it is urgent, with no
// toggle; a person's wakes are bounded (one a minute per person and bot, 30 a day per bot); bots keep today's rules;
// a check-in bot ranks it first without being woken; CONTEXT_OWNER_MAIL_URGENT=off restores today's behaviour.
// Fake names and ids only.
import test from "node:test";
import assert from "node:assert/strict";
import mail from "../../../packages/shared/src/mail.cjs";
import { HUMAN_WAKES_PER_DAY, activateUrgency, humanWake, markUrgent, stageUrgency } from "../src/workspaceStore/mailUrgency.js";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { personSend, stageMailWake } from "../src/tools/notes/urgentMail.js";
import { viaRunner } from "../src/botRunner/deliver.js";
import { URGENT_EXTRA_RUNS, urgentExempt } from "../src/botRunner/gate.js";
import { askOfBody, runAct } from "../src/botRunner/appRoute.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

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

function withMail(text, entry) {
  const { changes } = mail.appendMail(text, entry);
  let out = text;
  for (const change of changes) out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  return out;
}

function world({ sql = durableSql(), unified = () => true, clock }) {
  const notes = new Map();
  const told = [];
  const watch = botMailWatch(sql, {
    unified,
    now: () => clock.now,
    rows: { byNoteId: (id) => (notes.has(id) ? { path: notes.get(id).path } : null) },
    objects: { get: (key) => {
      const id = /^notes\/(.+)\.md$/.exec(key)?.[1];
      return notes.has(id) ? { body: new TextEncoder().encode(notes.get(id).text) } : null;
    } },
    facts: { props: ({ paths }) => ({ served: true, props: paths.filter((p) => p === "areas/finance/about.md").map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: { owner: "Finance" } }) })) }) },
    tell: (message) => told.push(message),
    defer: () => {},
  });
  const save = (id, path, text) => {
    notes.set(id, { path, text });
    watch.noted(`notes/${id}.md`, { created: false, changed: true });
    watch.drain();
  };
  return { told, save, sql };
}

const path = "areas/finance/mail/nora.md";

/** One person line, staged as the gateway would (`write mail` or the app's chat ticket) and then saved. */
function personLine(w, clock, text, { mailKind = "note", sender = "@nora", stage = true } = {}) {
  const at = new Date(clock.now).toISOString();
  if (stage) assert.equal(stageUrgency(w.sql, { path, sender, to: "finance", at, human: true }, clock.now).ok, true);
  w.body = withMail(w.body ?? "", { from: sender, to: "finance", text, mailKind, at });
  w.save("n1", path, w.body);
  return w.told.at(-1);
}

test("a person's plain line to a bot is urgent, wakes it, carries the person flag and ranks first", { skip }, () => {
  const clock = { now: Date.now() };
  const w = world({ clock });
  const told = personLine(w, clock, "[topic: Hi] Are you there?");
  assert.equal(told.urgent, true);
  assert.equal(told.human, true);
  const items = [{ kind: "mail", note: path, thread: told.thread }];
  assert.deepEqual(markUrgent(w.sql, "finance", items, clock.now), [{ ...items[0], urgency: "urgent" }]);
});

test("an unstaged line (a client that skipped the ticket) is never urgent", { skip }, () => {
  const clock = { now: Date.now() };
  const w = world({ clock });
  const told = personLine(w, clock, "[topic: Hi] plain", { stage: false });
  assert.equal(told.urgent, undefined);
  assert.equal(told.hold, undefined);
});

test("wakes coalesce to one a minute per person and bot (check 7)", { skip }, () => {
  const clock = { now: Date.now() };
  const w = world({ clock });
  assert.equal(personLine(w, clock, "[topic: A] one").urgent, true);
  clock.now += 10_000;
  const second = personLine(w, clock, "[topic: B] two");
  assert.equal(second.urgent, undefined);
  assert.equal(second.hold, "coalesced");
  // Still first in the work list: coalescing bounds the wake, not the ranking.
  assert.deepEqual(markUrgent(w.sql, "finance", [{ kind: "mail", note: path, thread: second.thread }], clock.now)[0].urgency, "urgent");
  clock.now += 60_001;
  assert.equal(personLine(w, clock, "[topic: C] three").urgent, true);
});

test("10 messages over 20 minutes wake at most once a minute (check 7)", { skip }, () => {
  const sql = durableSql();
  const start = Date.now();
  const outcomes = [];
  for (let i = 0; i < 10; i++) outcomes.push([start + i * 120_000, humanWake(sql, "@nora", "finance", start + i * 120_000)]);
  for (let i = 0; i < 10; i++) outcomes.push([start + i * 120_000 + 5_000, humanWake(sql, "@nora", "finance", start + i * 120_000 + 5_000)]);
  const wakes = outcomes.filter(([, kind]) => kind === "wake").map(([at]) => at).sort((a, b) => a - b);
  assert.equal(wakes.length, 10);
  for (let i = 1; i < wakes.length; i++) assert.ok(wakes[i] - wakes[i - 1] >= 60_000);
});

test("a person's wakes past the day's 30 still wake, once a minute, but none may pass the spend limit (checks 8 and 10)", { skip }, () => {
  const sql = durableSql();
  const now = Date.now();
  for (let i = 0; i < HUMAN_WAKES_PER_DAY; i++) assert.equal(humanWake(sql, `@p${i}`, "finance", now + i), "wake");
  assert.equal(humanWake(sql, "@late", "finance", now + 100), "limited");
  assert.equal(humanWake(sql, "@late", "finance", now + 5_000), "coalesced", "still one a minute");
  assert.equal(humanWake(sql, "@late", "finance", now + 61_000), "limited");
  assert.equal(humanWake(sql, "@late", "ledger", now + 100), "wake", "another bot has its own bound");
  assert.equal(humanWake(sql, "@late", "finance", now + 24 * 3_600_000 + 1), "wake", "the bound rolls after a day, and limited wakes never used it up");
});

test("the owner's 31st message of the day starts a run now, without the flag that passes the spend limit", { skip }, () => {
  const clock = { now: Date.now() };
  const w = world({ clock });
  for (let i = 0; i < HUMAN_WAKES_PER_DAY; i++) humanWake(w.sql, `@p${i}`, "finance", clock.now);
  const told = personLine(w, clock, "[topic: A] are you there?");
  assert.equal(told.urgent, true);
  assert.equal(told.hold, undefined);
  assert.equal(told.human, undefined);
});

test("a check-in bot is not woken, but the line still ranks first there (check 9)", { skip }, () => {
  const clock = { now: Date.now() };
  const w = world({ clock, unified: () => false });
  const told = personLine(w, clock, "[topic: Hi] hello");
  assert.equal(told.urgent, true, "its webhook call says the line is urgent");
  assert.equal(told.typed, undefined, "and never that the person typed it, which only the app's own line is");
  assert.equal(told.hold, undefined);
  assert.equal(markUrgent(w.sql, "finance", [{ kind: "mail", note: path, thread: told.thread }], clock.now)[0].urgency, "urgent");
});

test("a bot's own plain note is never made urgent by a staged row", { skip }, () => {
  const sql = durableSql();
  const now = Date.now();
  const at = new Date(now).toISOString();
  assert.equal(stageUrgency(sql, { path, sender: "ledger", to: "finance", at, reason: "close" }, now).ok, true);
  assert.equal(activateUrgency(sql, path, { from: "ledger", to: "finance", at, thread: "t_abcd", mailKind: "note" }, "finance", now), null);
});

test("a person's line to a position is urgent for the bot it reaches, once, and nobody else's is", { skip }, () => {
  const sql = durableSql();
  const now = Date.now();
  const at = new Date(now).toISOString();
  const direct = "inbox/mail/direct/pos-1--pos-2.md";
  const line = { from: "@nora", to: "role:pos-2", at, thread: "t_abcd", mailKind: "note" };
  assert.equal(activateUrgency(sql, direct, line, "atlas", now), null, "nothing was staged");
  assert.equal(stageUrgency(sql, { path: direct, sender: "@nora", to: "role:pos-2", at, human: true, typed: true }, now).ok, true);
  assert.equal(activateUrgency(sql, direct, { ...line, from: "birch" }, "atlas", now), null, "another writer's line takes nothing from it");
  assert.deepEqual(activateUrgency(sql, direct, line, "atlas", now), { human: true, typed: true, wake: "wake" });
  assert.equal(activateUrgency(sql, direct, line, "atlas", now), null, "a line is activated once");
  const item = { kind: "mail", note: direct, thread: "t_abcd" };
  assert.equal(markUrgent(sql, "atlas", [item], now)[0].urgency, "urgent");
  assert.equal(markUrgent(sql, "birch", [item], now)[0].urgency, undefined);
  // A bot's own escalation is never spread to a position's holder.
  assert.equal(stageUrgency(sql, { path: direct, sender: "birch", to: "role:pos-2", at, reason: "now" }, now).ok, true);
  assert.equal(activateUrgency(sql, direct, { ...line, from: "birch", mailKind: "ask" }, "atlas", now), null);
});

// ── The gateway: who is a person (rules 2 to 4) ──

const personStore = (extra = {}) => ({ env: {}, actor: { userId: "u1", clientId: "codex", grantId: "g1" }, ...extra });

test("only a person's own connection counts; bound bots, helpers, jobs, Tex and the flag off do not (checks 4, 5, 12)", () => {
  const none = { bots: [], helper: null, speakingBot: null };
  assert.equal(personSend(personStore(), none), true);
  assert.equal(personSend(personStore(), { ...none, bots: [{ bot: "grok-bot" }] }), false, "a delegate bot keeps today's rules");
  assert.equal(personSend(personStore(), { ...none, speakingBot: { bot: "grok-bot" } }), false);
  assert.equal(personSend(personStore(), { ...none, helper: { bot: "lead" } }), false);
  assert.equal(personSend(personStore({ mailTurn: { job: "j1" } }), none), false);
  assert.equal(personSend(personStore({ mailTurn: { role: "tex" } }), none), false);
  assert.equal(personSend(personStore({ actor: { clientId: "codex" } }), none), false, "no account, no person");
  assert.equal(personSend(personStore({ env: { CONTEXT_OWNER_MAIL_URGENT: "off" } }), none), false);
});

test("a person's send stages a human row whatever urgency the request claims (checks 2 and 3)", async () => {
  const staged = [];
  const store = { actor: { grantId: "g1" }, objectMail: { urgent: async (p, fields) => (staged.push({ p, ...fields }), { ok: true }) } };
  const entry = { from: "codex", to: "finance", mailKind: "note" };
  const at = new Date().toISOString();
  for (const request of [{}, { urgent: false }, { priority: "normal" }, { urgent: false, sender: "@other", human: false }]) {
    assert.deepEqual(await stageMailWake(store, { path, at, entry, request, events: [], speakingBot: null, person: true }), { staged: true });
  }
  assert.deepEqual(staged.map(({ sender, to, human }) => [sender, to, human]), Array(4).fill(["codex", "finance", true]));
  // A silent line, or one to everyone, stages nothing.
  assert.deepEqual(await stageMailWake(store, { path, at, entry: { ...entry, mailKind: "ack" }, request: {}, events: [], speakingBot: null, person: true }), {});
  assert.deepEqual(await stageMailWake(store, { path, at, entry: { ...entry, to: "everyone" }, request: {}, events: [], speakingBot: null, person: true }), {});
  assert.equal(staged.length, 4);
});

test("a person's send that can't be staged still goes, and says so", async () => {
  const store = { actor: {}, objectMail: { urgent: async () => ({ ok: false, reason: "Urgency requires a direct assignment." }) } };
  const answer = await stageMailWake(store, { path, at: new Date().toISOString(), entry: { from: "@nora", to: "finance", mailKind: "ask" }, request: {}, events: [], speakingBot: null, person: true });
  assert.match(answer.warning, /normal mail/);
});

test("known case (check 11): a bot's urgent:true is either staged or tells its refusal reason", async () => {
  const store = { actor: { grantId: "g1" }, objectMail: { urgent: async () => ({ ok: false, reason: "Daily urgent escalation limit reached." }) } };
  const base = { path, at: new Date().toISOString(), events: [] };
  const bound = { bot: "ledger" };
  const refusedReason = await stageMailWake(store, { ...base, entry: { from: "ledger", to: "finance", mailKind: "ask" }, request: { urgent: true, reason: "close" }, speakingBot: bound });
  assert.match(refusedReason.warning, /Urgent wake skipped.*limit/);
  const notBound = await stageMailWake(store, { ...base, entry: { from: "ledger", to: "finance", mailKind: "ask" }, request: { urgent: true, reason: "close" }, speakingBot: null });
  assert.match(notBound.warning, /Only a bound bot/);
  const noReason = await stageMailWake(store, { ...base, entry: { from: "ledger", to: "finance", mailKind: "ask" }, request: { urgent: true }, speakingBot: bound });
  assert.match(noReason.warning, /reason/);
});

// ── Delivery to the runner and the daily cap (rule 6, decision 1) ──

function runnerCall(message) {
  const sent = [];
  const env = { CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "on", BOT_RUNNER: { fetch: async (_url, init) => { sent.push(JSON.parse(init.body)); return Response.json({ ok: true }); } } };
  const card = { path: "bots/nora/finance/about.md", props: { runs_on: "cloudflare", belongs_to: "@nora", holder: "Finance", batch_minutes: "15" } };
  return { sent, run: () => viaRunner(env, "w1", { bot: "finance", note: path, from: "@nora", ...message }, () => card, "team") };
}

test("the runner gets a person's waking line as urgent with the person flag; a held one starts nothing of its own", async () => {
  for (const [message, urgent, human, batch] of [
    [{ urgent: true, human: true, version: "v1" }, true, "1", 15],
    [{ hold: "coalesced", version: "v2" }, false, undefined, 1],
    [{ urgent: true, version: "v3" }, true, undefined, 15],
  ]) {
    const { sent, run } = runnerCall(message);
    assert.deepEqual(await run(), { ok: true, status: 200 });
    assert.equal(sent[0].urgent, urgent);
    assert.equal(sent[0].item.human, human);
    assert.equal(sent[0].item.urgency, urgent ? "urgent" : undefined);
    assert.equal(sent[0].batchMinutes, batch);
  }
});

test("the gate lets a person's urgent run past the cap 30 times a day, no more, and nothing else (decision 1)", () => {
  assert.equal(URGENT_EXTRA_RUNS, 30);
  assert.equal(urgentExempt({ urgentHuman: true, urgentExtra: 0 }), true);
  assert.equal(urgentExempt({ urgentHuman: true, urgentExtra: 29 }), true);
  assert.equal(urgentExempt({ urgentHuman: true, urgentExtra: 30 }), false);
  assert.equal(urgentExempt({ urgentHuman: true }), false);
  assert.equal(urgentExempt({ urgentHuman: "true", urgentExtra: 0 }), false);
  assert.equal(urgentExempt({ urgentExtra: 0 }), false);
  assert.equal(urgentExempt({ urgentHuman: true, urgentExtra: -1 }), false);
});

// ── The app chat's ticket (`botRunner/appRoute.js` op "chat", check 1 and check 4) ──

async function chatFixture({ name = "@lee", clientId = "context_console", scopes = ["context:read", "context:write"], env = {} } = {}) {
  const base = createMemoryStore();
  await base.put("bots/nora/ledger/about.md", '---\nholder: Ledger\nkind: agent\nbot: grok\nbelongs_to: "@nora"\nmail_name: ledger\nruns_on: self-hosted\n---\n');
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [] },
    async setAccess(change) { return { ok: true, version: (change.expectedVersion ?? 1) + 1 }; },
  });
  store.actor = { workspaceId: "w1", workspaceKind: "shared", role: "member", name, userId: "u-lee", clientId, grantId: "g1", client: "Context" };
  store.treeEntries = async () => (await base.list({})).objects;
  const staged = [];
  store.objectMail = { urgent: async (path, fields) => (staged.push({ path, ...fields }), { ok: true }) };
  const session = { workspaceId: "w1", workspaceSlug: "team", actorUserId: "u-lee", actorClientId: clientId, grantId: "g1", scopes };
  return { run: (ask) => runAct(ask, store, session, env, { consoleDoor: true }), staged };
}

test("a person who isn't the bot's owner gets a chat ticket for their own thread with it", async () => {
  assert.deepEqual(askOfBody({ op: "chat", bot: "ledger" }), { op: "chat", bot: "ledger" });
  assert.equal(askOfBody({ op: "chat", bot: "ledger", sender: "@nora" }), null, "no sender, path or flag is taken from the app");
  const { run, staged } = await chatFixture();
  const [body, status] = await run({ op: "chat", bot: "ledger" });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.path, "bots/nora/ledger/mail/lee.md");
  assert.equal(body.sender, "@lee");
  assert.deepEqual(staged, [{ path: "bots/nora/ledger/mail/lee.md", sender: "@lee", to: "ledger", at: body.at, human: true, typed: true }]);
});

test("the chat ticket is refused to an agent's connection, a read-only grant, an unknown bot and with the flag off", async () => {
  for (const [options, bot] of [[{ clientId: "codex" }, "ledger"], [{ scopes: ["context:read"] }, "ledger"], [{}, "nobody"], [{ env: { CONTEXT_OWNER_MAIL_URGENT: "off" } }, "ledger"]]) {
    const { run, staged } = await chatFixture(options);
    const [, status] = await run({ op: "chat", bot });
    assert.notEqual(status, 200);
    assert.deepEqual(staged, []);
  }
});

test("SUPA-325: an ask, or an answer to the bot's own ask, is awaited; other bot mail is not", { skip }, () => {
  const clock = { now: Date.now() };
  const w = world({ clock });
  const line = (from, to, mailKind, replyTo) => {
    clock.now += 1000;
    w.body = withMail(w.body ?? "", { from, to, text: replyTo ? "words" : "[topic: Hi] words", mailKind, at: new Date(clock.now).toISOString(), ...(replyTo ? { replyTo } : {}) });
    w.told.length = 0;
    w.save("n1", path, w.body);
    return w.told.find((message) => message.bot === "finance");
  };
  const asked = line("birch", "finance", "ask");
  assert.equal(asked.awaited, true);
  assert.equal(asked.urgent, undefined, "sooner, never urgent");
  assert.equal(line("birch", "finance", "note", new Date(clock.now).toISOString()).awaited, undefined, "a further note on birch's own ask");
  assert.equal(line("birch", "finance", "note").awaited, undefined);
  line("finance", "birch", "ask");
  assert.equal(line("birch", "finance", "note", new Date(clock.now).toISOString()).awaited, true);
});

test("SUPA-325: awaited mail starts a coordinator's run now, and only a coordinator's", async () => {
  const sent = [];
  const env = { CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "on", BOT_RUNNER: { fetch: async (_url, init) => (sent.push(JSON.parse(init.body)), Response.json({ ok: true })) } };
  const card = (extra) => ({ path: "bots/nora/ledger/about.md", props: { harness: "claude-code", billing: "api", runs_on: "cloudflare", holder: "Ledger", belongs_to: "@nora", ...extra } });
  const send = async (message, extra = { coordinator: "on" }) => {
    await viaRunner(env, "ws_1", { bot: "ledger", note: "n.md", from: "birch", ...message }, () => card(extra), "supa");
    return sent.at(-1);
  };
  const now = await send({ awaited: true });
  assert.equal(now.soon, true);
  assert.equal(now.urgent, false);
  assert.equal("awaited" in now.item, false);
  assert.equal("soon" in await send({}), false);
  assert.equal("soon" in await send({ awaited: true }, {}), false);
  assert.equal("soon" in await send({ awaited: true, from: "@nora", hold: "coalesced" }), false);
});
