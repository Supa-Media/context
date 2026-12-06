/**
 * People and agents are never confused, and a bot's work is attributed to the bot at the source (Seyi, 2026-12-05,
 * on the live "5 agents active" list: "@nora Read 2 notes", "@nora Read 30 notes" and "@wren Wrote workhorse" were
 * bots on a person's grant, shown as that person; "I'm not an agent, I keep raising this, nobody tests it").
 *
 *  - Mail sent, joined, left or closed as a joined bot is that bot's in the agents-active log, on the note's caret, and
 *    in `activity.md` and the audit trail, though the note is in no bot's folder and the connection is several bots
 *    (`tools/notes/mail.js` hands the signed name over as `as`; `live/activityBot.js` puts it first).
 *  - An agent with no bot is still an agent: its row and its events carry `unbound`, never a bare person.
 *  - Only the console's own client is ever a person; an MCP connection is never counted in the people number, and a
 *    person's own console never in the agents number.
 *  - A connection bound as several bots that names none is told how to be shown as itself.
 *
 * ## Sabotage record
 *
 *   `activityBot` ignoring `as`                              → "mail sent as a joined bot is that bot…", "the
 *                                                               agents-active log names the bot…", "a joined bot's
 *                                                               activity without a mailbox…" (its caret with `as`)
 *   `noteAgentActivity` dropping `hint.as` from `seen`       → "the agents-active log names the bot the mail was…"
 *   `mailNoteAt` no longer passing `as` to `toolWriteNote`   → "mail sent as a joined bot is that bot…" (caret, audit)
 *   `recordActivity` dropping `unbound`                      → "an agent with no bot is marked unbound…"
 *   `activityForCaller` listing person events as agents      → "a person is never an agent…"
 *   `heartbeatPerson` accepting any client                   → "an MCP connection is never a person"
 *   `unboundHint` returning null for several bots            → "a connection bound as several bots that names none…"
 *   `IDENTITY_HINT_SKIPPED` emptied (hint back on fetch)     → "fetch skips the identity hint and its lookups…"
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { toolMailNote } from "../src/tools/notes/mail.js";
import { noteAgentActivity } from "../src/tools/session.js";
import { recordAgentActivity } from "../src/live/agentActivity.js";
import { activityForCaller, recordActivity, recordPersonActivity } from "../src/agentActivity.js";
import { writerActor } from "../src/live/activityBot.js";
import { activityHintOf } from "../src/live/activityHint.js";
import { withWaitingLine } from "../src/mail/waiting.js";
import { boundBotsOf } from "../src/mail/boundBot.js";
import { withIdentityHint } from "../src/live/identityHint.js";
import { heartbeatPerson } from "../src/live/activityHeartbeat.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const RULES = [{ prefix: "areas", vis: "team" }, { prefix: "bots", vis: "team" }];
// Nora's one Cursor connection, bound here as both Workhorse and Finance (the live case).
const BOTS = [{ bot: "workhorse", name: "Workhorse" }, { bot: "finance", name: "Finance · Books and taxes" }];
const NOTE = "areas/operations/Finance/mail/workhorse.md";

// Each world is a grant of its own: the identity hint keeps what it read a minute per grant (`live/activityBot.js`).
let grants = 0;

async function world(bots = BOTS) {
  const base = createMemoryStore();
  await base.put(NOTE, "# Mail between Workhorse and Finance\n");
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "bots", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", client: "Cursor · @nora", clientName: "Cursor", clientId: "cursor", grantId: `grant-${++grants}`, userId: "u1", role: "editor", name: "@nora" };
  const served = store.treeFacts;
  store.treeFacts = async (request) =>
    request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request);
  store.treeEntries = async () => (await base.list({})).objects;
  store.objectReading = { client: { mail: { bound: async () => ({ served: true, bots }) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: "ws-test", userId: "u1" };
  store.botHooks = async () => ({ bot: null });
  // The note's caret and the agents-active log, as their rooms are told.
  const posted = [];
  store.presenceRooms = { idFromName: (name) => name, get: () => ({ fetch: async (url, init) => posted.push([new URL(url).pathname, JSON.parse(init.body)]) }) };
  const deferred = [];
  const audits = async () => {
    const listed = await base.list({ prefix: ".context/audit/" });
    return Promise.all(listed.objects.map(async ({ key }) => JSON.parse(await (await base.get(key)).text())));
  };
  return { store, base, posted, deferred, audits };
}

const said = (result) => result.content.map((part) => part.text).join("\n");

test("mail sent as a joined bot is that bot on the caret, in the audit trail and in activity.md, never the person", async () => {
  const { store, posted, audits, base } = await world();
  const result = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), {
    path: NOTE,
    mail: { as: "workhorse", topic: "Q4", text: "Finance, the Q4 numbers please.", kind: "ask", used: 1 },
  });
  assert.equal(result.isError, undefined, said(result));
  assert.match(said(result), /as workhorse/);
  assert.equal(activityHintOf(result)?.as, "workhorse", "the answer hands the signed name to the activity log");
  const caret = posted.find(([path]) => path === "/external" || path === "/committed");
  assert.ok(caret, "the note's room was told");
  assert.equal(caret[1].actor.name, "Workhorse", "the caret is the bot that sent it");
  const audit = (await audits()).find((entry) => Array.isArray(entry.paths) && entry.paths.includes(NOTE));
  assert.equal(audit?.actor_bot, "Workhorse");
  assert.equal(audit?.actor_bot_id, "workhorse");
  const activity = (await (await base.get("activity.md"))?.text()) ?? "";
  assert.match(activity, /Workhorse/, "activity.md names the bot");
  assert.doesNotMatch(activity, /@nora revised/, "and never the person whose grant carried it");
});

test("the agents-active log names the bot the mail was signed as, through the call's own hint", async () => {
  const { store, posted, deferred } = await world();
  store.defer = (work) => deferred.push(work);
  const result = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), {
    path: NOTE,
    mail: { as: "finance", topic: "Q4", text: "Here they are.", used: 1 },
  });
  assert.equal(result.isError, undefined, said(result));
  posted.length = 0;
  noteAgentActivity(store, "write_note", { path: NOTE, mail: { as: "finance" } }, result);
  await Promise.all(deferred);
  const logged = posted.find(([path]) => path === "/activity");
  assert.ok(logged, "the call was logged");
  assert.equal(logged[1].actor.name, "Finance");
  assert.equal(logged[1].actor.bot, "finance");
  assert.equal(logged[1].actor.unbound, undefined);
});

test("a joined bot's activity without a mailbox, in no bot's folder, is unbound, never the person", async () => {
  const { store, posted, deferred } = await world();
  store.defer = (work) => deferred.push(work);
  recordAgentActivity(store, [{ kind: "read", path: "areas/operations/plan.md" }]);
  await Promise.all(deferred);
  const actor = posted.find(([path]) => path === "/activity")[1].actor;
  assert.equal(actor.bot, undefined, "no guess between two bots");
  assert.equal(actor.unbound, true, "an agent all the same, marked unbound");
  assert.equal((await writerActor(store, { path: "areas/operations/plan.md" })).unbound, true, "and so is its caret");
  assert.equal((await writerActor(store, { path: NOTE, as: "workhorse" })).name, "Workhorse");
});

test("a bot's mail close is that bot's activity", async () => {
  const { store } = await world();
  store.objectBots = { close: async () => ({ closed: 1 }) };
  const result = await toolMailNote(store, "team", RULES, new PrivacyOverrides(), { path: NOTE, mail: { close: true, as: "finance" } });
  assert.equal(result.isError, undefined, said(result));
  assert.equal(activityHintOf(result)?.as, "finance");
});

test("an agent with no bot is marked unbound in the agents list and the map's events", () => {
  const log = [];
  const now = 1_000_000;
  assert.ok(recordActivity(log, { entries: [{ kind: "read", path: "todo.md" }], actor: { id: "0123456789abcdef", name: "@nora" } }, now));
  assert.ok(recordActivity(log, { entries: [{ kind: "edit", path: "a.md" }], actor: { id: "fedcba9876543210", name: "Workhorse", bot: "workhorse" } }, now));
  const answer = activityForCaller(log, now, () => true);
  const byName = Object.fromEntries(answer.agents.map((agent) => [agent.name, agent]));
  assert.equal(byName["@nora"].unbound, true);
  assert.equal(byName.Workhorse.unbound, undefined);
  const event = answer.events.find((one) => one.actor.name === "@nora");
  assert.equal(event.actor.kind, "agent");
  assert.equal(event.actor.unbound, true);
});

test("a person is never an agent: their own console's moves are events, never agent rows or marks", () => {
  const log = [];
  const now = 1_000_000;
  assert.ok(recordPersonActivity(log, { key: "0123456789abcdef", name: "@nora" }, { kind: "create", path: "todo.md" }, now));
  assert.ok(recordActivity(log, { entries: [{ kind: "edit", path: "a.md" }], actor: { id: "fedcba9876543210", name: "Workhorse", bot: "workhorse" } }, now));
  const answer = activityForCaller(log, now, () => true);
  assert.deepEqual(answer.agents.map((agent) => agent.name), ["Workhorse"], "one agent, and the person is not it");
  assert.deepEqual(answer.marks.map((mark) => mark.path), ["a.md"]);
  const person = answer.events.find((one) => one.actor.name === "@nora");
  assert.equal(person.actor.kind, "person");
  assert.equal(person.actor.unbound, undefined, "a person is never marked as an unbound agent");
});

test("an MCP connection is never a person, and the console is never an agent", async () => {
  const session = { actorClientId: "cursor", actorUserId: "u1", scope: "team", name: "@nora" };
  assert.equal(await heartbeatPerson(session, {}, { rules: [], overrides: new PrivacyOverrides() }, new URLSearchParams()), null);
  const { store, posted, deferred } = await world();
  store.defer = (work) => deferred.push(work);
  store.actor = { ...store.actor, clientId: "context_console" };
  recordAgentActivity(store, [{ kind: "read", path: "todo.md" }]);
  await Promise.all(deferred);
  assert.equal(posted.length, 0, "the console's own reads are never an agent");
});

test("a connection bound as several bots that names none is told how to be shown as itself", async () => {
  const { store } = await world();
  const read = { content: [{ type: "text", text: "path: areas/operations/plan.md\n\nbody" }] };
  const told = await withIdentityHint(read, "read_note", { path: "areas/operations/plan.md" }, store);
  assert.match(said(told), /identity: .*several bots .*"workhorse", "finance".*@nora \(unbound\)/);
  assert.match(said(told), /pass your mailbox/i);
  assert.match(said(told), /manage area \{ bind_bot: "<mail name>" \}/);
  assert.doesNotMatch(said(told), /grant-\d|token/i, "no grant id or secret is printed");

  const withMailbox = await withIdentityHint(read, "read_note", { path: "areas/operations/plan.md", mailbox: "mb1" }, store);
  assert.equal(said(withMailbox), said(read), "a call that passed its mailbox is not nagged");
  const inFolder = await withIdentityHint(read, "read_note", { path: "bots/finance/plan.md" }, store);
  assert.equal(said(inFolder), said(read), "a call the folder names is its bot already");

  const one = await world([{ bot: "workhorse", name: "Workhorse" }]);
  assert.equal(said(await withIdentityHint(read, "read_note", { path: "todo.md" }, one.store)), said(read), "one bot is that bot");

  const plain = await world([]);
  assert.equal(said(await withIdentityHint(read, "read_note", { path: "todo.md" }, plain.store)), said(read), "a person with no bots here is not told");
  await plain.base.put("bots/nora/finance/about.md", "---\nkind: agent\nholder: Finance\nbelongs_to: \"@nora\"\n---\n\n# Finance\n");
  // Kept a few minutes per grant, so a person who just made a bot is told on a fresh grant here.
  plain.store.actor = { ...plain.store.actor, grantId: `grant-${++grants}` };
  assert.match(said(await withIdentityHint(read, "read_note", { path: "todo.md" }, plain.store)), /bound as no bot.*@nora \(unbound\)/);
});

test("the identity hint asks the object nothing afresh on a grant's next call (fetch's speed, 2026-12-06)", async () => {
  const { store } = await world();
  const asked = { bound: 0, facts: 0 };
  const bound = store.objectReading.client.mail.bound;
  store.objectReading.client.mail.bound = async (fields) => (asked.bound++, bound(fields));
  const facts = store.treeFacts;
  store.treeFacts = async (request) => (asked.facts++, facts(request));
  const read = { content: [{ type: "text", text: "path: areas/operations/plan.md\n\nbody" }] };
  const first = await withIdentityHint(read, "read_note", { path: "areas/operations/plan.md" }, store);
  assert.match(said(first), /several bots/);
  assert.ok(asked.bound >= 1 && asked.facts >= 1, "the first call reads the bound bots and the bot cards");
  const before = { ...asked };
  // A new request on the same grant: a new actor object, as each request has.
  store.actor = { ...store.actor };
  const again = await withIdentityHint(read, "read_note", { path: "areas/operations/other.md" }, store);
  assert.equal(said(again).replace("other", "plan"), said(first), "the same hint");
  assert.deepEqual(asked, before, "the next call on that grant reads neither the bound bots nor the bot cards again");
  const inFolder = await withIdentityHint(read, "read_note", { path: "bots/finance/plan.md" }, store);
  assert.equal(said(inFolder), said(read), "a kept answer still follows the note's path");
});

test("fetch skips the identity hint and its lookups; writes and moves keep it (fetch's speed test, 2026-12-06)", async () => {
  const { store } = await world();
  const asked = { bound: 0, facts: 0 };
  const bound = store.objectReading.client.mail.bound;
  store.objectReading.client.mail.bound = async (fields) => (asked.bound++, bound(fields));
  const facts = store.treeFacts;
  store.treeFacts = async (request) => (asked.facts++, facts(request));
  const answer = { content: [{ type: "text", text: "path: areas/operations/plan.md\n\nbody" }] };
  const fetched = await withIdentityHint(answer, "fetch", { id: "areas/operations/plan.md" }, store);
  assert.equal(said(fetched), said(answer), "a fetch carries no identity line");
  assert.deepEqual(asked, { bound: 0, facts: 0 }, "a fetch reads neither the bound bots nor the bot cards");

  const wrote = await withIdentityHint(answer, "write_note", { path: "areas/operations/plan.md" }, store);
  assert.match(said(wrote), /identity: .*several bots/, "a write still carries the hint");
  assert.ok(asked.bound >= 1 && asked.facts >= 1, "a write still reads the bound bots and the bot cards");
  store.actor = { ...store.actor, grantId: `grant-${++grants}` };
  assert.match(said(await withIdentityHint(answer, "move_note", { path: "areas/operations/plan.md" }, store)), /several bots/, "a move still carries it");
});

test("the waiting count asks for the grant's bound bots once a minute, not on every answer (fetch's speed, 2026-12-06)", async () => {
  const { store } = await world([{ bot: "workhorse", name: "Workhorse" }]);
  let bound = 0;
  const ask = store.objectReading.client.mail.bound;
  store.objectReading.client.mail.bound = async (fields) => (bound++, ask(fields));
  store.objectMail = { waiting: async () => ({ count: 1, unread: 0 }) };
  const read = { content: [{ type: "text", text: "body" }] };
  assert.match(said(await withWaitingLine(read, "read_note", {}, store)), /mail: 1 waiting for workhorse/);
  // The next request on the same grant: a new actor object, as each request has.
  store.actor = { ...store.actor };
  assert.match(said(await withWaitingLine(read, "read_note", {}, store)), /mail: 1 waiting for workhorse/);
  assert.equal(bound, 1, "the second answer on that grant did not ask the object for its bound bots again");
  // Who a line is signed as still asks afresh.
  store.actor = { ...store.actor };
  await boundBotsOf(store);
  assert.equal(bound, 2, "boundBotsOf, which signs mail, is never served from the kept copy");
});
