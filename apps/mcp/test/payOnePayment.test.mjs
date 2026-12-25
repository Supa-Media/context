/**
 * A yes belongs to the payment that first fills with it (`src/vault/pay.js`), driven through `vault_type` as Tex's code
 * calls it, with the payment named beside the browser (`browserTyper.js`) and a made-up card.
 *
 * Sabotage these and a test here fails:
 *   1. The payment not kept on the yes -> every "another payment" test.
 *   2. A used yes dropped with its last fill -> "after its three fills".
 *   3. An unused yes looked for before a used one -> "a second yes".
 *   4. The check on the write dropped -> "two payments racing".
 *   5. `payment` read from the card's own arguments -> "what the model writes".
 *   6. Used yeses cut with the twenty newest -> "however many yeses came after".
 */
import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { actorFor } from "../src/context/identity.js";
import { callTexAction } from "../src/tools/session.js";
import { PENDING_PREFIX } from "../src/tools/approvals.js";
import { PAY_TTL_MS, grantPay, payAllowed } from "../src/vault/pay.js";
import { newEntryId, readMeta, writeEntry } from "../src/vault/entries.js";
import { normalizeCard } from "../src/vault/card.js";
import { browserOwner, groupBrowserOwner } from "../../../packages/shared/src/texContract/browserOwner.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

// The card networks' published test number: never a real card.
const NUMBER = "4242424242424242";
const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const GATEWAY_SECRET = "test-gateway-secret";
const CHAT = "c".repeat(64);
const PEOPLE = "d".repeat(64);
const [ONE, TWO] = ["payment-one", "payment-two"];
const USED = /filled nothing and nobody was asked.*"I've already used your yes for this payment, so I can't use the card for it again yet\. If a payment had already started, check with the shop before paying again\."/;

const SESSIONS = {
  "one-to-one": { workspaceId: "ws_1", workspaceKind: "personal", actorUserId: "user_a", actorClientId: "context_texts", scope: "private", scopes: [], grantedGroups: [] },
  group: { workspaceId: "ws_1", workspaceKind: "shared", actorUserId: "user_a", actorClientId: "context_texts_group", scope: "private", scopes: [], grantedGroups: [], texChatId: CHAT, texTaggerId: "user_a" },
};

async function world(kind) {
  const session = SESSIONS[kind];
  const raw = createMemoryStore({ conditionalWrite: true });
  const card = newEntryId();
  const { fields, summary } = normalizeCard({ number: NUMBER, expMonth: "8", expYear: "2029", cvc: "737", name: "Ada Lovelace" }, Date.UTC(2026, 9, 21));
  await writeEntry(raw, KEYS, "ws_1", {
    id: card,
    meta: { type: "card", name: "Visa", sites: [], people: ["user_a"], shares: [{ to: "*", level: "use" }], fields: fields.map(({ name }) => ({ name, perEnv: false, set: ["_"] })), card: summary, createdBy: "user_a", createdAt: 1, updatedAt: 1 },
    secret: { fields },
  });
  Object.defineProperty(raw, "encryptionKey", { value: KEYS, enumerable: false });
  const posted = [];
  const env = {
    GATEWAY_SECRET,
    SITE_SHOTS: { fetch: async (_url, init) => (posted.push(JSON.parse(init.body)), Response.json({ session: "b1", ran: [{ do: "fill", ok: true }], page: null })) },
    TEXTING: { pageJobs: async () => ({ now: Date.now(), jobs: [], people: PEOPLE }) },
  };
  raw.env = env;
  raw.actor = actorFor(session);
  const owner = kind === "group" ? await groupBrowserOwner(env, { key: CHAT, members: PEOPLE }) : await browserOwner(env, "user_a");
  /** One `fill_card`: how many boxes it typed in, the asks it raised and what it said. */
  const pay = async (payment, { said = {}, total = "$12.00" } = {}) => {
    const before = posted.length;
    const result = await callTexAction(
      { name: "vault_type", arguments: { do: "fill_card", texted: true, arguments: { entry: card, total, number_ref: 1, ...said }, browser: { origin: "https://shop.example", provider: "browser-use", owner, holder: "holder-one", ...(payment === undefined ? {} : { payment }) } } },
      raw,
      session,
    );
    return { typed: posted.length - before, asked: result._meta?.vault?.asked?.length ?? 0, said: result.content[0].text };
  };
  const waiting = async () => (await raw.list({ prefix: PENDING_PREFIX })).objects;
  /** Their yes to every question waiting. */
  const yes = async () => {
    for (const { key } of await waiting()) {
      assert.equal((await grantPay(raw, JSON.parse(await (await raw.get(key)).text()), { userId: "user_a" })).ok, true);
      await raw.delete(key);
    }
  };
  const grants = async () => (await readMeta(raw, KEYS, "ws_1", card)).pay ?? [];
  return { raw, card, session, posted, pay, yes, waiting, grants };
}

/** A payment asked, answered yes and filled once by `payment`. */
async function paid(kind, payment = ONE) {
  const w = await world(kind);
  assert.equal((await w.pay(payment)).asked, 1);
  await w.yes();
  assert.equal((await w.pay(payment)).typed, 1);
  return w;
}

async function refused(w, payment, options) {
  const result = await w.pay(payment, options);
  assert.equal(result.typed, 0, result.said);
  assert.equal(result.asked, 0);
  assert.match(result.said, USED);
  assert.deepEqual(await w.waiting(), []);
}

for (const kind of Object.keys(SESSIONS)) {
  test(`${kind}: the payment a yes filled for fills again, and the browser is told which it is`, async () => {
    const w = await paid(kind);
    assert.equal((await w.pay(ONE)).typed, 1);
    assert.deepEqual(w.posted.map((body) => body.payment), [ONE, ONE]);
  });

  test(`${kind}: another payment, or a call that names none, fills nothing and asks nothing`, async () => {
    const w = await paid(kind);
    await refused(w, TWO);
    await refused(w, undefined);
    // The yes is as it was, for its own payment.
    assert.equal((await w.pay(ONE)).typed, 1);
  });

  test(`${kind}: after its three fills, nobody fills or asks until its time is up`, async () => {
    const w = await paid(kind);
    for (let i = 0; i < 2; i += 1) assert.equal((await w.pay(ONE)).typed, 1);
    for (const payment of [ONE, TWO, undefined]) await refused(w, payment);
    const store = w.raw;
    const meta = await readMeta(store, KEYS, "ws_1", w.card);
    const later = await payAllowed(store, { entryId: w.card, meta, host: "shop.example", total: "$12.00", asks: { asked: [] }, payment: TWO, now: Date.now() + PAY_TTL_MS + 1000 });
    assert.match(later.message, /being asked by text/);
  });

  test(`${kind}: a second yes doesn't let another payment fill`, async () => {
    const w = await world(kind);
    await w.pay(ONE);
    const [{ key }] = await w.waiting();
    const record = JSON.parse(await (await w.raw.get(key)).text());
    await w.yes();
    assert.equal((await grantPay(w.raw, { ...record, id: `${record.id}-second` }, { userId: "user_a" })).ok, true);
    assert.equal((await w.grants()).length, 2);
    assert.equal((await w.pay(ONE)).typed, 1);
    await refused(w, TWO);
    await refused(w, undefined);
  });

  test(`${kind}: two payments racing on one yes: one fills`, async () => {
    const w = await world(kind);
    await w.pay(ONE);
    await w.yes();
    const both = await Promise.all([w.pay(ONE), w.pay(TWO)]);
    assert.equal(w.posted.length, 1);
    assert.equal(both.filter((result) => USED.test(result.said)).length, 1, JSON.stringify(both));
    assert.deepEqual(await w.waiting(), []);
  });

  test(`${kind}: another total is another purchase, and asks`, async () => {
    const w = await paid(kind);
    assert.equal((await w.pay(TWO, { total: "$13.00" })).asked, 1);
  });

  test(`${kind}: calls that name no payment work on a yes none has used`, async () => {
    const w = await world(kind);
    await w.pay(undefined);
    await w.yes();
    for (let i = 0; i < 3; i += 1) assert.equal((await w.pay(undefined)).typed, 1);
    assert.ok(w.posted.every((body) => !Object.hasOwn(body, "payment")));
    assert.deepEqual(await w.grants(), []);
    assert.equal((await w.pay(undefined)).asked, 1);
  });
}

test("a used yes is kept however many yeses came after it", async () => {
  const w = await paid("one-to-one");
  for (let i = 0; i < 25; i += 1) {
    await w.pay(ONE, { total: `$${20 + i}.00` });
    await w.yes();
  }
  await refused(w, TWO);
  assert.equal((await w.grants()).length, 21);
});

test("what the model writes in the card's arguments never names the payment, and a bad one is refused", async () => {
  const w = await paid("one-to-one");
  await refused(w, TWO, { said: { payment: ONE } });
  const bad = await w.pay("no");
  assert.match(bad.said, /bad payment/);
  assert.equal(bad.typed, 0);
});
