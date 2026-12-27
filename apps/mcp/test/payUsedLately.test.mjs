/**
 * For thirty minutes after a yes was used, a new payment question for the same card and shop also says to check with
 * the shop first (`src/vault/payUsed.js`). Driven through `payAllowed` and `grantPay` with a made-up card and people.
 *
 * Sabotage these and a test here fails:
 *   1. `withUse` not kept on the card -> every "says to check" test.
 *   2. Uses read from the yeses instead (`pay`) -> "counted from when it was used".
 *   3. The host dropped from `usedLately` -> "another shop".
 *   4. The chat dropped from `usedLately` -> "a chat hears only of its own".
 *   5. `addToSummary` skipped -> "raised before the yes was used".
 *   6. The summary cut at 300 -> "a long site".
 *   7. The use added to the card as the call first read it -> "a use saved meanwhile is kept".
 *   8. The question worded from that first read -> "a yes used since the card was read".
 *   9. The chat left out of `withUse` -> "one person's payments in two chats".
 *  10. `addToSummary` writing without its condition -> "answered at that moment".
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { actorFor } from "../src/context/identity.js";
import { PENDING_PREFIX } from "../src/tools/approvals.js";
import { raisedSince } from "../src/tools/texTurnMarks.js";
import { normalizeCard } from "../src/vault/card.js";
import { newEntryId, readMeta, writeEntry } from "../src/vault/entries.js";
import { PAY_TTL_MS, grantPay, payAllowed } from "../src/vault/pay.js";
import { PAY_USED_MS, USED_LATELY } from "../src/vault/payUsed.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const CHAT = "c".repeat(64);
const CHAT_B = "d".repeat(64);
const NOW = Date.UTC(2026, 11, 25, 15);
const MINUTE = 60 * 1000;
const SHOP = "shop.example";

const own = (userId = "user_a") => ({ workspaceId: "ws_1", workspaceKind: "personal", actorUserId: userId, actorClientId: "context_texts", scope: "private", scopes: [], grantedGroups: [] });
const inGroup = (userId = "user_a", chat = CHAT) => ({ ...own(userId), workspaceKind: "shared", actorClientId: "context_texts_group", flags: ["tex.group-chat-cards"], texChatId: chat, texTaggerId: userId });
const KINDS = { "one-to-one": own(), group: inGroup() };

async function saveCard(store, name = "Visa") {
  const id = newEntryId();
  // The card networks' published test number: never a real card.
  const { fields, summary } = normalizeCard({ number: "4242424242424242", expMonth: "8", expYear: "2039", cvc: "737", name: "Ada Lovelace" }, NOW);
  await writeEntry(store, KEYS, "ws_1", {
    id,
    meta: { type: "card", name, sites: [], people: ["user_a"], shares: [{ to: "*", level: "use" }], fields: fields.map((field) => ({ name: field.name, perEnv: false, set: ["_"] })), card: summary, createdBy: "user_a", createdAt: 1, updatedAt: 1 },
    secret: { fields },
  });
  return id;
}

async function world() {
  const store = createMemoryStore({ conditionalWrite: true });
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  const card = await saveCard(store);
  /** One fill asked for: whether it may go, and the question the person reads (`asked`), as Tex is handed it. */
  const fill = async (session, { total = "$12.00", host = SHOP, payment = "payment-one", at = NOW, entry = card, texted = true, appOnly = false, meta = null } = {}) => {
    store.actor = actorFor(session);
    const asks = { asked: [] };
    const result = await payAllowed(store, { entryId: entry, meta: meta ?? (await readMeta(store, KEYS, "ws_1", entry)), host, total, asks: texted ? asks : null, appOnly, payment, now: at });
    return { ...result, asked: raisedSince(asks, { ids: new Set() }).asked?.[0]?.summary ?? null };
  };
  const waiting = async () => Promise.all((await store.list({ prefix: PENDING_PREFIX })).objects.map(async ({ key }) => ({ key, record: JSON.parse(await (await store.get(key)).text()) })));
  /** Their yes to the question for `total`. */
  const yes = async (session, { total = "$12.00", at = NOW } = {}) => {
    store.actor = actorFor(session);
    const found = (await waiting()).find(({ record }) => record.args.vault_pay.total === total);
    assert.equal((await grantPay(store, found.record, { userId: session.actorUserId, now: at })).ok, true);
    await store.delete(found.key);
  };
  /** A payment asked, allowed at `at` and filled at `usedAt`. */
  const paid = async (session, { at = NOW, usedAt = at, ...options } = {}) => {
    await fill(session, { ...options, at });
    await yes(session, { total: options.total, at });
    assert.equal((await fill(session, { ...options, at: usedAt })).allowed, true);
  };
  return { store, card, fill, yes, paid, waiting };
}

const warns = (result) => {
  assert.equal(result.allowed, false);
  assert.ok(result.asked?.endsWith(`on ${SHOP}. ${USED_LATELY}`), result.asked);
};
const plain = (result) => {
  assert.equal(result.allowed, false);
  assert.ok(result.asked, result.message);
  assert.doesNotMatch(result.asked + result.message, /check with the shop/);
};

for (const [kind, session] of Object.entries(KINDS)) {
  test(`${kind}: a different total after a used yes asks for a new yes, and says to check with the shop`, async () => {
    const w = await world();
    plain(await w.fill(session));
    await w.yes(session);
    assert.equal((await w.fill(session)).allowed, true);
    const next = await w.fill(session, { total: "$12.50", payment: "payment-two", at: NOW + MINUTE });
    warns(next);
    assert.match(next.asked, /pay \$12\.50 with your Visa/);
    // The new yes is still needed, and still pays.
    await w.yes(session, { total: "$12.50", at: NOW + MINUTE });
    assert.equal((await w.fill(session, { total: "$12.50", payment: "payment-two", at: NOW + MINUTE })).allowed, true);
  });

  test(`${kind}: the same total is refused as before, with no question`, async () => {
    const w = await world();
    await w.paid(session);
    const again = await w.fill(session, { payment: "payment-two" });
    assert.equal(again.allowed, false);
    assert.equal(again.asked, null);
    assert.match(again.message, /already used your yes/);
    assert.deepEqual(await w.waiting(), []);
  });

  test(`${kind}: another shop or another card asks without it, and so does a yes nobody used`, async () => {
    const w = await world();
    await w.paid(session);
    plain(await w.fill(session, { total: "$12.50", host: "other.example" }));
    plain(await w.fill(session, { total: "$12.50", entry: await saveCard(w.store, "Mastercard") }));
    const unused = await world();
    await unused.fill(session);
    await unused.yes(session);
    plain(await unused.fill(session, { total: "$12.50" }));
  });

  test(`${kind}: thirty minutes, counted from when it was used and not from the yes`, async () => {
    const w = await world();
    assert.equal(PAY_USED_MS, 30 * MINUTE);
    const usedAt = NOW + PAY_TTL_MS - MINUTE;
    await w.paid(session, { usedAt });
    warns(await w.fill(session, { total: "$12.50", at: usedAt + PAY_USED_MS - 1 }));
    plain(await w.fill(session, { total: "$13.00", at: usedAt + PAY_USED_MS }));
  });

  test(`${kind}: a payment Tex didn't name counts, its last fill spent included`, async () => {
    const w = await world();
    await w.paid(session, { payment: null });
    for (let i = 0; i < 2; i += 1) assert.equal((await w.fill(session, { payment: null })).allowed, true);
    warns(await w.fill(session, { payment: null }));
  });

  test(`${kind}: a question raised before the yes was used says it when it is asked again`, async () => {
    const w = await world();
    plain(await w.fill(session, { total: "$12.50" }));
    const [{ record: before }] = await w.waiting();
    await w.paid(session);
    warns(await w.fill(session, { total: "$12.50" }));
    const open = await w.waiting();
    assert.deepEqual(open.map(({ record }) => record.id), [before.id]);
    // Asked once more, it is not said twice.
    const third = await w.fill(session, { total: "$12.50" });
    warns(third);
    assert.equal(third.asked.split(USED_LATELY).length, 2);
  });

  test(`${kind}: a question answered in the app says it there too`, async () => {
    const w = await world();
    await w.paid(session);
    for (const [total, appOnly] of [["$12.50", true], ["$13.00", false]]) {
      const { message } = await w.fill(session, { total, texted: false, appOnly });
      assert.match(message, /check with the shop before paying again/);
    }
    const open = await w.waiting();
    assert.equal(open.length, 2);
    for (const { record } of open) assert.ok(record.summary.endsWith(USED_LATELY), record.summary);
  });
}

for (const [kind, session] of Object.entries(KINDS)) {
  test(`${kind}: a yes used since the card was read still gives the words, and a use saved meanwhile is kept`, async () => {
    const w = await world();
    // A yes for another shop waits, unused, on the copy both later calls read.
    await w.fill(session, { total: "$13.00", host: "other.example" });
    await w.yes(session, { total: "$13.00" });
    const before = await readMeta(w.store, KEYS, "ws_1", w.card);
    await w.paid(session);
    warns(await w.fill(session, { total: "$12.50", meta: before }));
    assert.equal((await w.fill(session, { total: "$13.00", host: "other.example", meta: before })).allowed, true);
    warns(await w.fill(session, { total: "$14.00" }));
  });

  test(`${kind}: a waiting question answered at that moment stays answered, and a new one is asked`, async () => {
    const w = await world();
    await w.fill(session, { total: "$12.50" });
    const [{ key, record: old }] = await w.waiting();
    await w.paid(session);
    const put = w.store.put.bind(w.store);
    let answered = false;
    w.store.put = async (at, body, options) => {
      if (at === key && !answered) {
        answered = true;
        // As `settlePending` claims it.
        await put(key, JSON.stringify({ ...old, claimed: true, expires_at: 0, texting: false }));
      }
      return await put(at, body, options);
    };
    warns(await w.fill(session, { total: "$12.50" }));
    assert.equal(answered, true);
    const left = await w.waiting();
    const first = left.find(({ record }) => record.id === old.id);
    assert.ok(first === undefined || first.record.claimed === true);
    assert.equal(left.filter(({ record }) => record.claimed !== true).length, 1);
  });
}

test("one person's payments in two chats are each remembered in their own", async () => {
  const w = await world();
  await w.paid(inGroup("user_a", CHAT));
  await w.paid(inGroup("user_a", CHAT_B), { total: "$13.00" });
  warns(await w.fill(inGroup("user_a", CHAT), { total: "$14.00" }));
  warns(await w.fill(inGroup("user_a", CHAT_B), { total: "$15.00" }));
});

test("a chat hears only of its own payments, and a person outside it only of theirs", async () => {
  const w = await world();
  await w.paid(own("user_a"));
  plain(await w.fill(inGroup("user_a"), { total: "$13.00" }));
  plain(await w.fill(own("user_b"), { total: "$13.00" }));

  const g = await world();
  await g.paid(inGroup("user_a"));
  // Somebody else in that chat saw the first one asked and answered there.
  warns(await g.fill(inGroup("user_b"), { total: "$13.00" }));
  plain(await g.fill(inGroup("user_a", CHAT_B), { total: "$14.00" }));
  plain(await g.fill(own("user_b"), { total: "$15.00" }));
  warns(await g.fill(own("user_a"), { total: "$16.00" }));
});

test("a long site leaves the words whole", async () => {
  const w = await world();
  const host = `${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.example`;
  await w.paid(own(), { host });
  const next = await w.fill(own(), { host, total: "$12.50" });
  assert.ok(next.asked.endsWith(`on ${host}. ${USED_LATELY}`), next.asked);
});

test("uses are dropped when their thirty minutes end, and one is kept for each shop", async () => {
  const w = await world();
  const session = own();
  await w.paid(session);
  await w.paid(session, { total: "$13.00", at: NOW + MINUTE });
  const uses = async () => (await readMeta(w.store, KEYS, "ws_1", w.card)).payUsed;
  assert.deepEqual(await uses(), [{ host: SHOP, by: "user_a", at: NOW + MINUTE }]);
  await w.paid(session, { host: "other.example", at: NOW + MINUTE + PAY_USED_MS });
  assert.deepEqual((await uses()).map((use) => use.host), ["other.example"]);
});
