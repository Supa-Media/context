/**
 * A group chat pays on the asker's own yes, in that chat, and on nobody else's (`src/vault/groupPay.js`, SUPA-390).
 * Driven through the real fill, ask, settle and app-approval code, with made-up people and a fake browser.
 *
 * Sabotage, each run as a temporary edit:
 *   `createPending` not keeping `askedIn` -> every "the asker's yes pays" fails.
 *   `notTheAsker` always null -> "somebody else's yes" fails.
 *   the `check` moved after the claim in `settlePending` -> "leaves the question open" fails.
 *   `chat` dropped from `yesFor` -> "a yes given in one chat" fails.
 *   `needsFlag` always false -> "with the flag off" fails.
 *   `noteArmed` handed the newest first -> "of two questions sent together" fails.
 * One yes per question (`payAsks`) is guarded by `answerOnce.test.mjs`.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { TEX_ASKS_TOOL } from "../../../packages/shared/src/texContract/asks.cjs";
import { actorFor } from "../src/context/identity.js";
import { handleApprovals } from "../src/http/approvals.js";
import { WORLD_BUCKETS, storeForBinding } from "../src/store/factory.js";
import { PENDING_PREFIX, listPending } from "../src/tools/approvals.js";
import { callTexAction } from "../src/tools/session.js";
import { fillCardTool } from "../src/vault/agent/fillCard.js";
import { chatShareTo } from "../src/vault/access.js";
import { normalizeCard } from "../src/vault/card.js";
import { changeMeta, newEntryId, readMeta, writeEntry } from "../src/vault/entries.js";
import { FILLS_PER_YES, PAY_ASK_TTL_MS } from "../src/vault/pay.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const CHAT = "c".repeat(64);
const CHAT_B = "d".repeat(64);
const FLAG = "tex.group-chat-cards";
const GUEST_CHAT = ["@#reads-as-chat", "@family"];
const SHOWN = "Pay $12.00 with your Visa on shop.example?";
const CLOSED = "That payment question has closed. If a payment had already started, check with the shop before paying again. Otherwise, ask me again when you're ready to pay.";

const turn = (userId, { chat = CHAT, tagger = userId, flags = [FLAG], groups = [], ...extra } = {}) => ({
  workspaceId: "ws_1",
  workspaceKind: "shared",
  actorUserId: userId,
  actorClientId: "context_texts_group",
  actorClientName: "Tex (group chats)",
  scope: "private",
  scopes: [],
  flags,
  grantedGroups: groups,
  ...(chat === null ? {} : { texChatId: chat }),
  ...(tagger === null ? {} : { texTaggerId: tagger }),
  ...extra,
});
const ANN = turn("user_ann");
const BEN = turn("user_ben");
/** A guest's turn: on Ann's account, with nobody named. */
const GUEST = turn("user_ann", { tagger: null });

/** Every kind of card a group chat may use, and the turn that may use it. `old`: a yes to it by text already counted. */
const CARDS = {
  "shared with the chat": { meta: { createdBy: "user_cy", shares: [{ to: chatShareTo(CHAT), level: "use" }] } },
  "the asker's own": { meta: { createdBy: "user_ann" } },
  "shared with the workspace": { meta: { createdBy: "user_cy", shares: [{ to: "*", level: "use" }] }, oldText: true, oldApp: true },
  "shared with the chat's group": { meta: { createdBy: "user_cy", shares: [{ to: "@family", level: "use" }] }, groups: GUEST_CHAT, oldText: true },
};

function keyed(store) {
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  store.contexts = [];
  return store;
}

async function saveCard(store, meta) {
  const id = newEntryId();
  const { fields, summary } = normalizeCard({ number: "4242424242424242", expMonth: "8", expYear: "2039", cvc: "737", name: "Ada Lovelace" }, Date.now());
  await writeEntry(store, KEYS, "ws_1", {
    id,
    meta: { type: "card", name: "Visa", sites: [], people: [meta.createdBy], fields: fields.map((field) => ({ name: field.name, perEnv: false, set: ["_"] })), card: summary, createdAt: 1, updatedAt: 1, ...meta },
    secret: { fields },
  });
  return id;
}

/** One chat and one card. `path` "text": the card is in the chat's own workspace; "app": in another one it reaches. */
async function world(path, meta, base = createMemoryStore()) {
  const vault = keyed(base);
  const id = await saveCard(vault, meta);
  const fill = async (as, { on = vault, total = "$12.00" } = {}) => {
    on.actor = actorFor(as);
    let store = on;
    if (path === "app") {
      store = keyed(createMemoryStore());
      store.actor = { ...actorFor(as), workspaceId: "ws_home" };
      store.contexts = [{ name: "@home", current: true }, { name: "@team", current: false }];
      store.openContext = async () => ({ store: on });
    }
    let typed = 0;
    const browser = { currentOrigin: () => "https://shop.example", fillSecret: async () => ((typed += 1), { ok: true }) };
    const asks = { asked: [] };
    const result = await fillCardTool(browser, store, { asks }).call({ entry: id, total, number_ref: 1 });
    return { paid: typed > 0, said: result.content[0].text, asked: asks.asked.map((ask) => ask.id) };
  };
  const action = async (as, args, on = vault) => {
    on.actor = actorFor(as);
    const result = await callTexAction({ name: TEX_ASKS_TOOL, arguments: { chat: as.texChatId, ...args } }, on, as);
    assert.notEqual(result.isError, true, JSON.stringify(result));
    return result.structuredContent;
  };
  /** `as` asks to pay: the question's id, sent in the chat or waiting in the app. */
  const ask = async (as, options = {}) => {
    const first = await fill(as, options);
    assert.equal(first.paid, false, first.said);
    if (path === "text") {
      if (first.asked.length === 0) return null;
      await action(as, { action: "arm", ids: first.asked, shown: SHOWN });
      return first.asked[0];
    }
    return (await listPending(vault, { userId: as.actorUserId })).find(({ record }) => record.actor.chat === as.texChatId)?.record.id ?? null;
  };
  /** `as`'s answer: what came of it, and the words that go to the person. */
  const answer = async (as, askId, verdict = "approve", on = vault) => {
    if (path === "text") {
      const settled = await action(as, { action: "settle", id: askId, verdict }, on);
      return { ...settled, ok: settled.status === "approved" && settled.result?.isError !== true, text: settled.result?.content?.[0]?.text };
    }
    const session = { actorClientId: "context_console", actorUserId: as.actorUserId, workspaceId: "ws_1", workspaceKind: "shared", scope: "private", workspaces: [], flags: as.flags };
    const response = await handleApprovals(new Request("https://gateway.example/approvals", { method: "POST", body: JSON.stringify({ id: askId, action: verdict }) }), on, session);
    const body = await response.json();
    return { status: response.status === 404 ? "not_found" : body.status, ok: body.ok === true, text: body.result };
  };
  const open = async () => [...vault._dump()].filter(([key, { text }]) => key.startsWith(PENDING_PREFIX) && text.startsWith("{") && JSON.parse(text).claimed !== true).length;
  const yeses = async () => (await readMeta(vault, KEYS, "ws_1", id)).pay ?? [];
  const state = async (as, now) => action(as, { action: "pay_state", ...(now ? { now } : {}) });
  return { vault, id, fill, ask, answer, action, open, yeses, state };
}

for (const path of ["text", "app"]) {
  for (const [name, { meta, groups, oldText, oldApp }] of Object.entries(CARDS)) {
    const as = (session) => ({ ...session, ...(groups ? { grantedGroups: groups } : {}) });

    test(`the asker's yes pays, once (${path}): a card ${name}`, async () => {
      const w = await world(path, meta);
      const askId = await w.ask(as(ANN));
      assert.ok(askId, "asked");
      assert.equal((await w.answer(as(ANN), askId)).ok, true);
      for (let n = 0; n < FILLS_PER_YES; n += 1) assert.equal((await w.fill(as(ANN))).paid, true);
      assert.equal((await w.fill(as(ANN))).paid, false, "spent");
    });

    test(`somebody else's yes or no pays nothing and leaves the question open (${path}): a card ${name}`, async () => {
      const w = await world(path, meta);
      const askId = await w.ask(as(ANN));
      const others = path === "text" ? [BEN, GUEST, turn("user_ann", { tagger: "user_ben" }), turn("user_ann", { chat: CHAT_B })] : [BEN];
      for (const other of others) {
        for (const verdict of ["approve", "deny"]) {
          const said = await w.answer(as(other), askId, verdict);
          assert.ok(["not_found", "not_asker"].includes(said.status), JSON.stringify(said));
          assert.equal(await w.open(), 1);
          assert.deepEqual(await w.yeses(), []);
        }
      }
      assert.equal((await w.answer(as(ANN), askId)).ok, true, "still the asker's to give");
    });

    test(`with the flag off (${path}): a card ${name}`, async () => {
      const off = as(turn("user_ann", { flags: [] }));
      const w = await world(path, meta);
      const askId = await w.ask(off);
      if (path === "text" ? oldText : oldApp) {
        assert.equal((await w.answer(off, askId)).ok, true, "pays as it did");
        assert.equal((await w.fill(off)).paid, true);
        return;
      }
      assert.equal(askId, null, "nobody is asked");
      assert.ok((await w.fill(off)).said.endsWith(`Tell them, in these words: "I can't use that card in a group chat yet. If a payment had already started, check with the shop before paying again."`));
      assert.equal(await w.open(), 0);
      const late = await w.ask(as(ANN));
      assert.equal((await w.answer(off, late)).text, CLOSED, "turned off before the yes");
      assert.deepEqual(await w.yeses(), []);
      const again = await w.ask(as(ANN));
      assert.equal((await w.answer(as(ANN), again)).ok, true);
      assert.equal((await w.fill(off)).paid, false, "turned off before the fill");
    });
  }

  test(`a card taken back before the yes is refused, and says so (${path})`, async () => {
    for (const [meta, back, line] of [
      [CARDS["shared with the chat"].meta, { shares: [] }, "That card isn't shared with this chat any more. If a payment had already started, check with the shop before paying again."],
      [CARDS["shared with the workspace"].meta, { shares: [] }, "That card is gone or no longer yours to use. If a payment had already started, check with the shop before paying again."],
    ]) {
      const w = await world(path, meta);
      const askId = await w.ask(ANN);
      await changeMeta(w.vault, KEYS, "ws_1", w.id, (fresh) => ({ ...fresh, ...back }));
      const said = await w.answer(ANN, askId);
      assert.deepEqual([said.ok, said.text], [false, line]);
      assert.deepEqual(await w.yeses(), []);
    }
  });

  test(`another chat's card is never asked about (${path})`, async () => {
    const w = await world(path, { createdBy: "user_cy", shares: [{ to: chatShareTo(CHAT_B), level: "use" }] });
    assert.equal(await w.ask(ANN), null);
    assert.equal(await w.open(), 0);
  });

  test(`a yes given in one chat pays nothing in another, and each chat has its own question (${path})`, async () => {
    const w = await world(path, CARDS["the asker's own"].meta);
    const inB = turn("user_ann", { chat: CHAT_B });
    const first = await w.ask(ANN);
    const second = await w.ask(inB);
    assert.notEqual(first, second);
    assert.equal(await w.open(), 2);
    assert.equal((await w.answer(ANN, first)).ok, true);
    assert.equal((await w.fill(inB)).paid, false);
    assert.equal((await w.fill(ANN)).paid, true);
  });

  test(`somebody else's turn can't spend the asker's yes (${path})`, async () => {
    const w = await world(path, CARDS["shared with the chat"].meta);
    await w.answer(ANN, await w.ask(ANN));
    for (const other of [BEN, GUEST, turn("user_ann", { tagger: "user_ben" })]) assert.equal((await w.fill(other)).paid, false);
    assert.equal((await w.yeses())[0].left, FILLS_PER_YES);
  });

  test(`a question or a yes from before questions kept who and where pays nothing (${path})`, async () => {
    const w = await world(path, CARDS["shared with the workspace"].meta);
    const askId = await w.ask(ANN);
    const [{ key, record }] = await listPending(w.vault, { userId: "user_ann" });
    const { chat, taggerId, groups, ...before } = record.actor;
    await w.vault.put(key, JSON.stringify({ ...record, actor: before }));
    assert.equal((await w.answer(ANN, askId)).status, "not_found");
    await w.vault.delete(key);
    await w.answer(ANN, await w.ask(ANN));
    await changeMeta(w.vault, KEYS, "ws_1", w.id, (fresh) => ({ ...fresh, pay: fresh.pay.map(({ chat: _, ...rest }) => rest) }));
    assert.equal((await w.fill(ANN)).paid, false);
  });

  /** A bucket as R2 is: writes keep their conditions, a delete ignores its, and steps take uneven times. */
  function unevenBucket(seed) {
    const held = createMemoryStore();
    let at = seed;
    const wait = () => new Promise((resolve) => setTimeout(resolve, (at = (at * 7 + 3) % 11) % 5));
    const body = (object) => object && { ...object, size: 0, httpEtag: object.etag, body: null };
    return {
      get: async (key) => (await wait(), body(await held.get(key))),
      head: async (key) => (await wait(), body(await held.get(key))),
      put: async (key, value, options) => (await wait(), options?.onlyIf?.etagDoesNotMatch === "*" && held._dump().has(key) ? null : held.put(key, value, options)),
      delete: async (key) => (await wait(), held.delete(key)),
      list: async (options) => (await wait(), held.list(options)),
      _dump: held._dump,
    };
  }

  test(`a question answered twice at once gives one yes (${path})`, async () => {
    for (let seed = 1; seed <= 10; seed += 1) {
      const raw = unevenBucket(seed);
      const env = { [WORLD_BUCKETS]: () => raw };
      const binding = { workspaceId: "ws_1", provider: "r2-binding", capabilities: { conditionalWrite: true, conditionalCreate: true } };
      const view = () => Object.assign(keyed(storeForBinding(binding, env)), { _dump: raw._dump });
      const w = await world(path, CARDS["shared with the chat"].meta, view());
      const askId = await w.ask(ANN);
      const both = await Promise.all([w.answer(ANN, askId, "approve", view()), w.answer(ANN, askId, "approve", view())]);
      assert.equal(both.filter(({ ok }) => ok).length, 1, `seed ${seed}: ${JSON.stringify(both.map(({ status }) => status))}`);
      assert.equal(await w.open(), 0);
      assert.deepEqual((await w.yeses()).map(({ left }) => left), [FILLS_PER_YES]);
      assert.equal((await w.answer(ANN, askId)).ok, false, "and a third later");
      const next = await w.ask(turn("user_ann", { chat: CHAT }), { total: "$15.00" });
      const [yes, no] = await Promise.all([w.answer(ANN, next, "approve", view()), w.answer(ANN, next, "deny", view())]);
      assert.equal(Number(yes.ok) + Number(no.status === "denied"), 1, `seed ${seed}: a yes and a no`);
      assert.equal((await w.yeses()).length, yes.ok ? 2 : 1);
    }
  });
}

// The first fill may have paid: a refill refused after it must not tell the asker otherwise, or they could buy again.
// Sabotage: any of `pay.js`'s refusals saying "nothing was paid" fails this.
test("a refill refused after a fill never says nothing was paid", async () => {
  for (const [why, as] of [
    ["the flag turned off between the fills", turn("user_ann", { flags: [] })],
    ["the asker texted again, so the earlier turn's sign-in names nobody", GUEST],
    ["a turn that is somebody else's", turn("user_ann", { tagger: "user_ben" })],
  ]) {
    const w = await world("text", CARDS["shared with the chat"].meta);
    assert.equal((await w.answer(ANN, await w.ask(ANN))).ok, true);
    assert.equal((await w.fill(ANN)).paid, true);
    const refill = await w.fill(as);
    assert.equal(refill.paid, false, why);
    assert.doesNotMatch(refill.said, /nothing was (?:paid|filled)/i, why);
  }
});

// A second question on the same purchase (a new total) can be refused after a fill that paid.
test("a yes refused after a fill never says nothing was paid", async () => {
  for (const [why, spoil, as] of [
    ["the card taken back", (w) => changeMeta(w.vault, KEYS, "ws_1", w.id, (meta) => ({ ...meta, shares: [] })), ANN],
    ["the flag turned off", async () => {}, turn("user_ann", { flags: [] })],
  ]) {
    const w = await world("text", CARDS["shared with the chat"].meta);
    assert.equal((await w.answer(ANN, await w.ask(ANN))).ok, true);
    assert.equal((await w.fill(ANN)).paid, true);
    const second = await w.ask(ANN, { total: "$15.00" });
    await spoil(w);
    const said = await w.answer(as, second);
    assert.equal(said.ok, false, why);
    assert.match(said.text, /check with the shop before paying again/, why);
    assert.doesNotMatch(said.text, /nothing was paid/i, why);
  }
});

// The settle step refuses these before `grantPay` is reached, so its own check is called directly.
// Sabotage: `grantPay`'s `namedOwn` check dropped -> this fails.
test("grantPay writes no yes for a group question that isn't its account's own", async () => {
  const { grantPay } = await import("../src/vault/pay.js");
  const w = await world("text", CARDS["shared with the workspace"].meta);
  await w.ask(ANN);
  const [{ record }] = await listPending(w.vault, { userId: "user_ann" });
  w.vault.actor = actorFor(ANN);
  for (const actor of [{ ...record.actor, taggerId: "user_ben" }, { ...record.actor, taggerId: undefined }, { ...record.actor, chat: undefined }]) {
    assert.equal((await grantPay(w.vault, { ...record, actor }, { userId: "user_ann" })).ok, false);
    assert.deepEqual(await w.yeses(), []);
  }
  assert.equal((await grantPay(w.vault, record, { userId: "user_ann" })).ok, true, "her own");
});

test("a group turn whose grant names no chat is not asked", async () => {
  const w = await world("text", CARDS["shared with the workspace"].meta);
  const asked = await w.fill(turn("user_ann", { chat: null }));
  assert.deepEqual([asked.paid, asked.asked.length], [false, 0]);
});

test("another AI's payment and a one-to-one one still pay on the account's yes", async () => {
  for (const [client, path] of [["mcp_client_x", "app"], ["context_texts", "text"]]) {
    const w = await world("text", { createdBy: "user_ann" });
    const as = turn("user_ann", { chat: null, tagger: null, actorClientId: client, actorClientName: client === "context_texts" ? "Tex" : "An AI", flags: [] });
    w.vault.actor = actorFor(as);
    const { payAllowed } = await import("../src/vault/pay.js");
    const pay = async () => payAllowed(w.vault, { entryId: w.id, meta: await readMeta(w.vault, KEYS, "ws_1", w.id), host: "shop.example", total: "$12.00", asks: path === "text" ? { asked: [] } : null });
    assert.equal((await pay()).allowed, false);
    const [{ record }] = await listPending(w.vault, { userId: "user_ann" });
    if (path === "text") {
      await w.action(as, { action: "arm", ids: [record.id], chat: null });
      assert.equal((await w.action(as, { action: "settle", id: record.id, verdict: "approve", chat: null })).status, "approved");
    } else {
      const response = await handleApprovals(new Request("https://gateway.example/approvals", { method: "POST", body: JSON.stringify({ id: record.id, action: "approve" }) }), w.vault, { ...as, actorClientId: "context_console", workspaces: [] });
      assert.equal((await response.json()).ok, true);
    }
    w.vault.actor = actorFor(as);
    assert.equal((await pay()).allowed, true);
  }
});

test("only the asker's own turn arms their question, or disarms it by id", async () => {
  const w = await world("text", CARDS["shared with the chat"].meta);
  const { asked } = await w.fill(ANN);
  const armed = await callTexAction({ name: TEX_ASKS_TOOL, arguments: { action: "arm", ids: asked, chat: CHAT } }, w.vault, GUEST);
  assert.equal(armed.isError, true);
  await w.action(ANN, { action: "arm", ids: asked, shown: SHOWN });
  await w.action(GUEST, { action: "disarm", asks: [{ id: asked[0], etag: null }] });
  assert.equal(await w.open(), 1);
  await w.action(ANN, { action: "disarm", asks: [{ id: asked[0], etag: null }] });
  assert.equal(await w.open(), 0);
});

test("a question closes when Tex asks the chat something else, and not when the asker is asked elsewhere", async () => {
  const w = await world("text", CARDS["the asker's own"].meta);
  const askId = await w.ask(ANN);
  await w.ask(turn("user_ann", { chat: CHAT_B }));
  await w.action(ANN, { action: "disarm_texting" });
  assert.equal((await w.state(ANN)).own, "open");
  await w.action(BEN, { action: "disarm_chat" });
  assert.equal((await w.answer(ANN, askId)).status, "not_found");
  assert.deepEqual(await w.state(ANN), { own: "closed", other: false, moved: true, shown: SHOWN });
  assert.equal((await w.state(turn("user_ann", { chat: CHAT_B }))).own, "open");
});

test("a newer question in the chat replaces the asker's earlier one", async () => {
  const w = await world("text", CARDS["the asker's own"].meta);
  const first = await w.ask(ANN);
  const second = await w.ask(ANN, { total: "$15.00" });
  assert.equal((await w.answer(ANN, first)).status, "not_found");
  assert.equal((await w.answer(ANN, second)).ok, true);
  assert.equal((await w.fill(ANN)).paid, false, "$12.00 was never allowed");
});

test("a yes with two questions somehow open pays nothing", async () => {
  const w = await world("text", CARDS["the asker's own"].meta);
  const asked = [...(await w.fill(ANN)).asked, ...(await w.fill(ANN, { total: "$15.00" })).asked];
  await w.action(ANN, { action: "arm", ids: asked, shown: SHOWN });
  for (const id of asked) assert.equal((await w.answer(ANN, id)).status, "two_open");
  assert.deepEqual(await w.yeses(), []);
});

test("of two questions sent together, the newer one is the one a later yes is about", async () => {
  const w = await world("text", CARDS["the asker's own"].meta);
  const [older] = (await w.fill(ANN)).asked;
  await new Promise((resolve) => setTimeout(resolve, 5));
  const [newer] = (await w.fill(ANN, { total: "$15.00" })).asked;
  await w.action(ANN, { action: "arm", ids: [older, newer], shown: SHOWN });
  await w.action(ANN, { action: "withdraw", ids: [older] });
  assert.equal((await w.answer(ANN, newer)).ok, true);
  assert.equal((await w.state(ANN)).own, "accepted", "never told that the question they said yes to had closed");
});

test("how a question stands: open, accepted, closed, and only that one is open to anybody else", async () => {
  const w = await world("text", CARDS["shared with the chat"].meta);
  assert.deepEqual(await w.state(ANN), { own: null, other: false });
  const askId = await w.ask(ANN);
  assert.equal((await w.state(ANN)).own, "open");
  for (const other of [BEN, GUEST]) assert.deepEqual(await w.state(other), { own: null, other: true });
  assert.deepEqual(await w.state(turn("user_ben", { chat: CHAT_B })), { own: null, other: false });
  await w.answer(ANN, askId);
  assert.equal((await w.state(ANN)).own, "accepted");
  for (let n = 0; n < FILLS_PER_YES; n += 1) await w.fill(ANN);
  assert.equal((await w.state(ANN, Date.now() + PAY_ASK_TTL_MS + 1000)).own, "accepted", "spent, and past the question's own time");
  assert.deepEqual(await w.state(BEN), { own: null, other: false });

  const denied = await w.ask(ANN);
  await w.answer(ANN, denied, "deny");
  assert.equal((await w.state(ANN)).own, "closed");

  await w.ask(ANN);
  assert.equal((await w.state(BEN, Date.now() + PAY_ASK_TTL_MS + 1000)).other, false);
  assert.equal((await w.state(ANN, Date.now() + PAY_ASK_TTL_MS + 1000)).own, "closed");
  assert.equal((await w.state(ANN, Date.now() + 31 * 60_000)).own, null, "long past, a yes is about something else");
});

test("a yes cut short is never said to have paid nothing", async () => {
  const w = await world("text", CARDS["shared with the chat"].meta);
  const askId = await w.ask(ANN);
  const put = w.vault.put;
  // Storage stops once the question is taken, before its yes is written into the card.
  let taken = false;
  w.vault.put = async (key, value, options) => {
    if (taken) throw new Error("stopped");
    if (key.startsWith(PENDING_PREFIX)) taken = true;
    return put(key, value, options);
  };
  await w.answer(ANN, askId).catch(() => {});
  w.vault.put = put;
  assert.equal((await w.state(ANN)).own, "unclear");
});

test("the counts name nobody, no card, no shop and no total", async (t) => {
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(String(line)));
  const w = await world("text", CARDS["shared with the chat"].meta);
  const askId = await w.ask(ANN);
  await w.answer(GUEST, askId);
  await w.answer(ANN, askId);
  const counted = lines.filter((line) => line.includes("group_pay_answer")).map((line) => JSON.parse(line));
  assert.deepEqual(counted, [
    { event: "group_pay_answer", via: "chat", outcome: "refused", reason: "wrong_person" },
    { event: "group_pay_answer", via: "chat", outcome: "accepted" },
  ]);
});
