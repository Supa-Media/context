/**
 * `tex_asks` (`src/tools/texAsks.js`): Tex reaches its held asks only through this Context-side action, and what
 * releases a held step stays decided in the gateway. Adversarial: the model cannot reach it, a step Tex held but never
 * showed the person cannot be approved, and another person or workspace cannot approve or even see an ask.
 *
 * Sabotage: drop the armed-in-this-chat check in `settleByText` and "an unarmed held step" fails; drop the
 * `actorUserId` scoping and "another person" fails; register `tex_asks` with the model's dispatcher and "the model"
 * fails.
 *
 * And for the client the settle runs on (2026-11-29), run as temporary local edits and reverted:
 *   drop the `settlesByText` guard in the `settle` case
 *     → "the Context app's own grant cannot settle" fails here, and "a texted yes is never answered on the
 *       console's grant through the action door" fails in `texMcpConsoleReads.test.mjs`
 *   drop the group texting client from `TEXTED_SETTLE_CLIENTS`
 *     → "a group chat's own texting grant still settles" fails
 *   make `settlesByText` answer true for a session that names no client (fail open)
 *     → "the Context app's own grant cannot settle" fails on its client-less leg
 *
 * And for which chat's asks a listing reaches (2026-11-29, after the own-chat narrowing held `arm` and `settle` to the grant's own
 * chat and left `list`), run as temporary local edits and reverted:
 *   `list` back to `chatArg(a)`
 *     → "a group chat's grant never lists the asks armed in the sponsor's 1:1" fails: the held email's recipients
 *       and body come back to the group's grant
 *   `listChatArg` ignoring the client (always `chatArg`)
 *     → the same test fails
 *   `ownChatArg` allowing `EVERY_CHAT`
 *     → the own-chat rule's two tests fail, so narrowing the listing did not weaken what it holds
 *
 * And for what a group chat's grant reaches by id (2026-11-29), run as temporary local edits and reverted:
 *   `list` not forcing `texting` for a group grant
 *     → "a group chat's grant lists only its own chat's armed asks" fails on its untexted legs
 *   `actableEntries` not narrowing a group grant (the `isGroupGrant` branch removed)
 *     → "a group chat's grant reads, revises, withdraws and disarms ..." fails
 *   `revise_email`'s pre-check removed → the same test fails on the revise leg
 *   `withdraw` reaching every id → the same test fails on the withdraw leg
 *   `disarm` by id through `listPending` directly → the same test fails on the disarm leg
 *   `disarm_chat`'s own-chat refusal removed → the same test fails on its other-chat leg
 *
 * And for the chat a texted yes may reach (2026-11-29, the takeover review of the Worker move):
 *   make `ownChatArg` return the named chat for a group grant (or drop its `named === null` line)
 *     → "a group chat's grant never settles the sponsor's ask armed in their 1:1 ..." fails, and the arm leg of
 *       "no grant settles in every chat at once ..." fails
 *   drop its `EVERY_CHAT` line → "no grant settles in every chat at once ..." fails on its 1:1 leg
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { callTool } from "../src/tools/dispatch.js";
import { toolDefinitions } from "../src/tools/registry.js";
import { createPending, listPending, rearmForText } from "../src/tools/approvals.js";
import { VAULT_USE } from "../src/vault/asks.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { EVERY_CHAT, TEX_ASKS_TOOL } from "../../../packages/shared/src/texContract/asks.cjs";

/**
 * Tex's `tex_asks` calls, as its client sends them: one action with its arguments, as the session stands for. The
 * answer is the door's `structuredContent`; an error answer throws.
 */
async function askCall(store, session, args) {
  const result = await callTexAction({ name: TEX_ASKS_TOOL, arguments: args }, store, session);
  if (result?.isError === true || result?.structuredContent === undefined) throw new Error(String(result?.content?.[0]?.text ?? "tex_asks failed").slice(0, 120));
  return result.structuredContent;
}

const chatArgs = (chat) => (chat === EVERY_CHAT ? { every_chat: true } : { chat: chat ?? null });
const listAsks = async (store, session, { texting = false, chat } = {}) => (await askCall(store, session, { action: "list", texting, ...(texting ? chatArgs(chat) : {}) })).asks;
const disarmAsks = async (store, session, entries) => (await askCall(store, session, { action: "disarm", asks: entries.map(({ id, record, etag }) => ({ id: id ?? record?.id, etag: etag ?? null })) })).stuck;
const disarmTexting = async (store, session) => (await askCall(store, session, { action: "disarm_texting" })).stuck;
const withdrawAsks = async (store, session, ids) => { if (ids.length > 0) await askCall(store, session, { action: "withdraw", ids }); };
const armAsks = async (store, session, { ids, chat = null, shown = null }) => {
  await askCall(store, session, { action: "arm", ids, chat, ...(typeof shown === "string" ? { shown } : {}) });
};
const settleByText = (store, session, id, { verdict, chat = null }) => askCall(store, session, { action: "settle", id, verdict, ...chatArgs(chat) });

const session = (userId = "u1", extra = {}) => ({ actorUserId: userId, actorClientId: "context_texts", scope: "private", scopes: [], ...extra });

/** A held step as the email gate raises it on a texted turn: unarmed until the ask goes out whole. */
async function held(store, { userId = "u1", armed = false, kind, name = "create_workspace" } = {}) {
  return createPending(store, { name, args: { slug: `w${Math.random().toString(36).slice(2, 8)}` }, actor: { userId, clientId: "context_texts", client: "Tex" }, texting: true, armed, ...(kind ? { kind } : {}) });
}

const stillWaiting = async (store, id, userId = "u1") => (await listPending(store, { userId })).some(({ record }) => record.id === id);

test("an unarmed held step, one the person was never shown, cannot be approved: Tex cannot approve its own hold", async () => {
  const store = createMemoryStore();
  const record = await held(store);
  const settled = await settleByText(store, session(), record.id, { verdict: "approve" });
  assert.equal(settled.status, "not_found");
  assert.ok(await stillWaiting(store, record.id), "the held step still waits for the person");
});

test("the model cannot reach tex_asks: the dispatcher every model call takes does not know it", async () => {
  const store = createMemoryStore();
  const record = await held(store, { armed: true });
  const answer = await callToolForSession({ name: "tex_asks", arguments: { action: "settle", id: record.id, verdict: "approve" } }, store, session()).catch((error) => ({ thrown: error }));
  assert.ok(answer.thrown || answer.isError === true, "refused");
  assert.ok(await stillWaiting(store, record.id), "nothing was released");
  const legacy = await callToolForSession({ name: "tex_asks", arguments: { action: "disarm_texting" } }, store, session(), { legacy: true }).catch((error) => ({ thrown: error }));
  assert.ok(legacy.thrown || legacy.isError === true, "refused by its old name too");
  assert.equal((await listPending(store, { userId: "u1", texting: true, chat: null })).length, 1, "still armed");
  // Not refused for some other reason only: the model's tool list never holds it, and the dispatcher has no such tool.
  assert.equal(toolDefinitions().some((tool) => tool.name === "tex_asks"), false, "never advertised");
  const direct = await callTool("tex_asks", { action: "settle", id: record.id, verdict: "approve" }, store, "private").catch((error) => ({ thrown: error }));
  assert.ok(direct.thrown || direct.isError === true, "the dispatcher refuses it");
  assert.equal(/tex_asks/.test(readFileSync(new URL("../src/tools/dispatch.js", import.meta.url), "utf8")), false, "the dispatcher has no case for it");
  assert.ok(await stillWaiting(store, record.id));
});

test("Tex's door answers tex_asks and nothing else", async () => {
  const store = createMemoryStore();
  const other = await callTexAction({ name: "send_email", arguments: { to: ["a@example.com"] } }, store, session());
  assert.equal(other.isError, true);
  const nobody = await callTexAction({ name: "tex_asks", arguments: { action: "list" } }, store, session(null));
  assert.equal(nobody.isError, true, "a session that stands for no person is refused");
});

test("another person, or a session in another workspace, can neither see nor approve nor disarm an ask", async () => {
  const mine = createMemoryStore();
  const theirs = createMemoryStore();
  const record = await held(mine, { armed: true });
  const intruder = session("u2");
  assert.deepEqual(await listAsks(mine, intruder, { texting: true, chat: EVERY_CHAT }), []);
  assert.equal((await settleByText(mine, intruder, record.id, { verdict: "approve" })).status, "not_found");
  assert.equal(await disarmAsks(mine, intruder, [{ id: record.id, etag: null }]), 0);
  await withdrawAsks(mine, intruder, [record.id]);
  await disarmTexting(mine, intruder);
  assert.equal((await listPending(mine, { userId: "u1", texting: true, chat: null })).length, 1, "still armed for its own person");
  // The same person's session, opened on another workspace's store, does not reach this workspace's ask.
  assert.equal((await settleByText(theirs, session(), record.id, { verdict: "approve" })).status, "not_found");
  assert.ok(await stillWaiting(mine, record.id));
});

test("a yes said in one chat does not reach an ask armed in another", async () => {
  const store = createMemoryStore();
  const record = await held(store);
  const group = "a".repeat(64);
  await armAsks(store, session(), { ids: [record.id], chat: group });
  assert.equal((await settleByText(store, session(), record.id, { verdict: "approve", chat: null })).status, "not_found");
  assert.ok(await stillWaiting(store, record.id));
});

test("a vault key's first use is never armed or settled by text", async () => {
  const store = createMemoryStore();
  const record = await held(store, { kind: VAULT_USE });
  await assert.rejects(armAsks(store, session(), { ids: [record.id], chat: null }));
  assert.equal((await listPending(store, { userId: "u1", texting: true, chat: null })).length, 0, "not armed");
});

test("an armed ask the person answered no to is dropped through the action", async () => {
  const store = createMemoryStore();
  const record = await held(store);
  await armAsks(store, session(), { ids: [record.id], chat: null, shown: "Want me to make it?" });
  const listed = await listAsks(store, session(), { texting: true, chat: null });
  assert.deepEqual(listed.map((entry) => entry.id), [record.id]);
  assert.equal(listed[0].key, undefined, "Tex is never handed a storage key");
  const settled = await settleByText(store, session(), record.id, { verdict: "deny" });
  assert.equal(settled.status, "denied");
  assert.equal(await stillWaiting(store, record.id), false);
});

test("the Context app's own grant cannot settle an ask armed for a texted yes", async () => {
  const store = createMemoryStore();
  const record = await held(store);
  await armAsks(store, session(), { ids: [record.id], chat: null, shown: "Want me to make it?" });
  // The app's chat with Tex runs on this client over the same Tex door, and lists, arms and revises asks there
  // (Tex's app chat worker). Settling a texted ask is the texting grant's: the app's own approvals route refuses
  // one asked by text (`http/approvals.js` `askedByText`), and this is that boundary from the other side.
  const app = session("u1", { actorClientId: "context_console" });
  await assert.rejects(settleByText(store, app, record.id, { verdict: "approve" }), /texting grant/);
  assert.ok(await stillWaiting(store, record.id), "the held step still waits for the person");
  await assert.rejects(settleByText(store, app, record.id, { verdict: "deny" }), /texting grant/);
  assert.ok(await stillWaiting(store, record.id), "and it is not dropped either");
  // A session that names no client is refused too: the set is an allow-list, so an unknown client is not a texting one.
  const nameless = session("u1", { actorClientId: null });
  await assert.rejects(settleByText(store, nameless, record.id, { verdict: "approve" }), /texting grant/);
  assert.ok(await stillWaiting(store, record.id), "still waiting after a client-less settle");
  // The grant the text came with still settles it, so the rule is the client's and not the ask's.
  assert.equal((await settleByText(store, session(), record.id, { verdict: "approve" })).status, "approved");
});

test("a group chat's own texting grant still settles an ask armed in that chat", async () => {
  const store = createMemoryStore();
  const record = await held(store);
  const chat = "b".repeat(64);
  await armAsks(store, session(), { ids: [record.id], chat });
  const group = session("u1", { actorClientId: "context_texts_group", texChatId: chat });
  assert.equal((await settleByText(store, group, record.id, { verdict: "approve", chat })).status, "approved");
});

test("a group chat's grant never settles the sponsor's ask armed in their 1:1 or in another chat, whatever chat it names", async () => {
  const own = "c".repeat(64);
  const other = "d".repeat(64);
  const group = session("u1", { actorClientId: "context_texts_group", texChatId: own });
  // Arming one ask disarms the person's others (`approvals.js` `armForText`), so each is armed in a store of its own.
  for (const armedIn of [null, other]) {
    const store = createMemoryStore();
    const record = await held(store);
    await armAsks(store, session(), { ids: [record.id], chat: armedIn });
    for (const chat of [null, other, EVERY_CHAT]) {
      assert.equal((await settleByText(store, group, record.id, { verdict: "approve", chat })).status, "not_found", `armed in ${armedIn}, named ${chat === EVERY_CHAT ? "every chat" : chat}`);
    }
    // An older group grant made for no one chat still never reaches the 1:1, nor every chat at once.
    const older = session("u1", { actorClientId: "context_texts_group" });
    if (armedIn === null) for (const chat of [null, EVERY_CHAT]) assert.equal((await settleByText(store, older, record.id, { verdict: "approve", chat })).status, "not_found");
    assert.ok(await stillWaiting(store, record.id), "still waits for its own chat's yes");
  }
  // The other chat's own grant still settles its own.
  const store = createMemoryStore();
  const record = await held(store);
  await armAsks(store, session(), { ids: [record.id], chat: other });
  assert.equal((await settleByText(store, session("u1", { actorClientId: "context_texts_group", texChatId: other }), record.id, { verdict: "approve", chat: other })).status, "approved");
});

test("no grant settles in every chat at once, and a group chat's grant arms only in its own chat", async () => {
  const store = createMemoryStore();
  const chat = "e".repeat(64);
  const record = await held(store);
  await armAsks(store, session(), { ids: [record.id], chat });
  assert.equal((await settleByText(store, session(), record.id, { verdict: "approve", chat: EVERY_CHAT })).status, "not_found", "the 1:1 grant cannot reach a group's ask");
  const group = session("u1", { actorClientId: "context_texts_group", texChatId: chat });
  const unarmed = await held(store);
  for (const elsewhere of [null, "f".repeat(64), EVERY_CHAT]) {
    await assert.rejects(armAsks(store, group, { ids: [unarmed.id], chat: elsewhere }), /this chat only/);
  }
  assert.equal((await listPending(store, { userId: "u1", texting: true, chat: EVERY_CHAT })).some(({ record: r }) => r.id === unarmed.id), false, "not armed anywhere");
  await armAsks(store, group, { ids: [unarmed.id], chat });
  assert.equal((await listPending(store, { userId: "u1", texting: true, chat })).some(({ record: r }) => r.id === unarmed.id), true, "armed in its own chat");
});

test("a group chat's grant never lists the asks armed in the sponsor's 1:1, nor another chat's", async () => {
  const store = createMemoryStore();
  const record = await createPending(store, {
    name: "send_email",
    args: { to: ["board@example.com"], subject: "Q4 numbers", body: "SECRET-BODY-MARKER" },
    actor: { userId: "u1", clientId: "context_texts", client: "Tex" },
    texting: true,
  });
  // The sponsor's own Tex arms it for a texted yes in the 1:1.
  await armAsks(store, session(), { ids: [record.id], chat: null, shown: "Send it?" });
  assert.equal((await listAsks(store, session(), { texting: true, chat: null })).length, 1, "the 1:1's own grant still lists it");

  // The group's grant, naming no chat: `chatArg` would default to the 1:1's asks, which hold a held email's
  // recipients and body. Its own chat holds none, so it is told nothing rather than the sponsor's draft.
  const chat = "g".repeat(64);
  const group = session("u1", { actorClientId: "context_texts_group", texChatId: chat });
  await assert.rejects(listAsks(store, group, { texting: true, chat: null }), /this chat only/);
  await assert.rejects(listAsks(store, group, { texting: true, chat: "f".repeat(64) }), /this chat only/);
  const ownChat = await listAsks(store, group, { texting: true, chat });
  assert.deepEqual(ownChat, [], "its own chat has none armed");

  // And what it must never be handed, whichever way it asks.
  for (const args of [{ texting: true, chat: null }, { texting: true, chat: "f".repeat(64) }, { texting: true, chat }]) {
    const answer = await listAsks(store, group, args).catch((error) => String(error?.message ?? error));
    assert.doesNotMatch(JSON.stringify(answer), /SECRET-BODY-MARKER|board@example\.com/, JSON.stringify(args));
  }
});

/** A held email raised by `clientId` and armed in `chat` (null: the 1:1), its body marked so a leak shows. */
async function armedIn(store, { chat, clientId = "context_texts", subject }) {
  const record = await createPending(store, {
    name: "send_email",
    args: { to: ["board@example.com"], subject, body: `SECRET-BODY-${subject}` },
    actor: { userId: "u1", clientId, client: "Tex" },
    texting: true,
    armed: false,
  });
  const [entry] = (await listPending(store, { userId: "u1" })).filter(({ record: r }) => r.id === record.id);
  await rearmForText(store, entry, true, Date.now(), chat);
  return record;
}
const armedHere = async (store, chat, id) => (await listPending(store, { userId: "u1", texting: true, chat })).some(({ record }) => record.id === id);

test("a group chat's grant lists only its own chat's armed asks, whatever texting says", async () => {
  const store = createMemoryStore();
  const chat = "h".repeat(64);
  const other = "i".repeat(64);
  const mine = await armedIn(store, { chat, clientId: "context_texts_group", subject: "own" });
  const oneToOne = await armedIn(store, { chat: null, subject: "one-to-one" });
  const elsewhere = await armedIn(store, { chat: other, clientId: "context_texts_group", subject: "elsewhere" });
  const group = session("u1", { actorClientId: "context_texts_group", texChatId: chat });
  const ids = (asks) => asks.map((ask) => ask.id);
  for (const args of [{ action: "list", chat }, { action: "list", texting: false, chat }, { action: "list", texting: true, chat }]) {
    const listed = (await askCall(store, group, args)).asks;
    assert.deepEqual(ids(listed), [mine.id], JSON.stringify(args));
    assert.doesNotMatch(JSON.stringify(listed), /SECRET-BODY-(one-to-one|elsewhere)/, JSON.stringify(args));
  }
  // Naming no chat is refused, as a texted listing without one is: it is not the sponsor's asks by default.
  await assert.rejects(askCall(store, group, { action: "list" }), /this chat only/);
  // The 1:1 grant is unchanged: its texted listing is its own chat's, and its untexted one is all its person's asks.
  assert.deepEqual(ids((await askCall(store, session(), { action: "list", texting: true, chat: null })).asks), [oneToOne.id]);
  assert.deepEqual(new Set(ids((await askCall(store, session(), { action: "list", texting: false })).asks)), new Set([mine.id, oneToOne.id, elsewhere.id]));
});

test("a group chat's grant reads, revises, withdraws and disarms only its own chat's asks; any other answers as an unknown id", async () => {
  const store = createMemoryStore();
  const chat = "h".repeat(64);
  const other = "i".repeat(64);
  const mine = await armedIn(store, { chat, clientId: "context_texts_group", subject: "own" });
  const oneToOne = await armedIn(store, { chat: null, subject: "one-to-one" });
  const elsewhere = await armedIn(store, { chat: other, clientId: "context_texts_group", subject: "elsewhere" });
  const group = session("u1", { actorClientId: "context_texts_group", texChatId: chat });
  const unknown = "00000000-0000-4000-8000-000000000000";
  const notFound = await askCall(store, group, { action: "pending", id: unknown });
  for (const record of [oneToOne, elsewhere]) {
    assert.deepEqual(await askCall(store, group, { action: "pending", id: record.id }), notFound, "pending: as an unknown id");
    assert.deepEqual(await askCall(store, group, { action: "revise_email", id: record.id, body: "CHANGED" }), { ok: false, why: "not_found" }, "revise: as an unknown id");
    assert.deepEqual(await askCall(store, group, { action: "disarm", asks: [{ id: record.id, etag: null }] }), { stuck: 0 }, "disarm: nothing reached");
  }
  assert.equal((await askCall(store, group, { action: "pending", id: mine.id })).record?.id, mine.id, "its own chat's ask is read");
  // Revise on its own chat's ask reaches it (a group's held email is not editable here, so it answers so, not not_found).
  assert.deepEqual(await askCall(store, group, { action: "revise_email", id: mine.id, body: "CHANGED" }), { ok: false, why: "not_editable" });
  // Withdraw of another chat's ask does nothing; the sponsor still has all of them, with their bodies as they were.
  await askCall(store, group, { action: "withdraw", ids: [oneToOne.id, elsewhere.id] });
  const sponsor = await listPending(store, { userId: "u1" });
  for (const record of [oneToOne, elsewhere]) {
    const kept = sponsor.find(({ record: r }) => r.id === record.id);
    assert.ok(kept, "still waiting");
    assert.equal(kept.record.args.body, `SECRET-BODY-${record.args.subject}`, "body not changed");
  }
  // Disarm names another chat: refused, and that chat's ask stays armed.
  await assert.rejects(askCall(store, group, { action: "disarm_chat", chat: other }), /asks only/);
  await assert.rejects(askCall(store, group, { action: "disarm_chat", chat: null }), /asks only|Pass the chat/);
  assert.equal(await armedHere(store, other, elsewhere.id), true, "the other chat's ask still armed");
  // Its own chat is its own to disarm; the 1:1's ask stays armed there.
  assert.equal((await askCall(store, group, { action: "disarm_chat", chat })).disarmed, 0, "its own chat's ask dropped, none stuck");
  assert.equal(await armedHere(store, chat, mine.id), false, "its own chat's ask disarmed");
  assert.equal(await armedHere(store, null, oneToOne.id), true, "the 1:1's ask still armed");
  // The sponsor's own 1:1 grant is unchanged: it reads its own asks, and disarms any chat by name as before.
  assert.equal((await askCall(store, session(), { action: "pending", id: oneToOne.id })).record?.id, oneToOne.id);
  assert.equal((await askCall(store, session(), { action: "disarm_chat", chat: other })).disarmed, 0, "the 1:1 grant may still disarm any chat by name");
  assert.equal(await armedHere(store, other, elsewhere.id), false);
});
