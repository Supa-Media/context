/**
 * `fill_card` in a group chat (`src/vault/pay.js` `payAllowed`): a turn is
 * asked about a card, and fills one, only as its account's own turn. Driven
 * through the real session, ask and settle code, with a fake browser.
 *
 * Sabotage: drop the `notOwnTurn` check in `payAllowed` and every test here
 * but the two "goes on" ones fails; compare only for a missing name and the
 * "named for another account" ones fail; move the check below the saved yes
 * and the "saved yes" ones fail; drop the `groupChat` line and "outside a
 * group chat" fails; let the group client through it and "with no chat" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { fillCardTool } from "../src/vault/agent/fillCard.js";
import { newEntryId, readMeta, writeEntry } from "../src/vault/entries.js";
import { normalizeCard } from "../src/vault/card.js";
import { actorFor } from "../src/context/identity.js";
import { PENDING_PREFIX } from "../src/tools/approvals.js";
import { callTexAction } from "../src/tools/session.js";
import { TEX_ASKS_TOOL } from "../../../packages/shared/src/texContract/asks.cjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

// The card networks' published test number: never a real card.
const NUMBER = "4242424242424242";
const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const CHAT = "c".repeat(64);
const PAY = { total: "$12.00", number_ref: 1, exp_ref: 2, cvc_ref: 3 };

const LINE = {
  unnamed: "I can't use a card for this right now. If a payment had already started, check with the shop before paying again. Otherwise, ask me again here if you have a Context account, or someone here who has one can ask me.",
  other: "I can't use a card for this right now. If a payment had already started, check with the shop before paying again. Otherwise, ask me again here and I'll pick it up.",
};

const session = (extra = {}) => ({
  workspaceId: "ws_1",
  workspaceKind: "shared",
  actorUserId: "user_a",
  actorClientId: "context_texts_group",
  scope: "private",
  scopes: [],
  grantedGroups: [],
  texChatId: CHAT,
  ...extra,
});
const OWN = session({ texTaggerId: "user_a" });
const UNNAMED = session();
const OTHER = session({ texTaggerId: "user_b" });

/** A made-up card shared with the whole workspace, which every session here may use. */
async function vault() {
  const store = createMemoryStore({ conditionalWrite: true });
  const id = newEntryId();
  const { fields, summary } = normalizeCard({ number: NUMBER, expMonth: "8", expYear: "2029", cvc: "737", name: "Ada Lovelace" }, Date.UTC(2026, 9, 21));
  await writeEntry(store, KEYS, "ws_1", {
    id,
    meta: {
      type: "card",
      name: "Visa",
      sites: [],
      people: ["user_a"],
      shares: [{ to: "*", level: "use" }],
      fields: fields.map((field) => ({ name: field.name, perEnv: false, set: ["_"] })),
      card: summary,
      createdBy: "user_a",
      createdAt: 1,
      updatedAt: 1,
    },
    secret: { fields },
  });
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  return { store, id };
}

/** One `fill_card` call on `as`'s turn: what it said, the asks it raised, and how many boxes were typed into. */
async function fill(store, id, as) {
  store.actor = actorFor(as);
  let typed = 0;
  const browser = {
    currentOrigin: () => "https://shop.example",
    fillSecret: async () => ((typed += 1), { ok: true }),
  };
  const asks = { asked: [] };
  const result = await fillCardTool(browser, store, { asks }).call({ entry: id, ...PAY });
  return { said: result.content[0].text, refused: result.isError === true, asked: asks.asked.map((ask) => ask.id), typed };
}

async function asksCall(store, as, args) {
  store.actor = actorFor(as);
  const result = await callTexAction({ name: TEX_ASKS_TOOL, arguments: args }, store, as);
  assert.notEqual(result?.isError, true, JSON.stringify(result));
  return result.structuredContent;
}

/** The asks go out in the chat, and `as` says yes there. `shown` is the text they went out as, which a 👍 answers. */
async function sayYes(store, as, ids, shown) {
  if (ids.length === 0) return [];
  await asksCall(store, as, { action: "arm", ids, chat: CHAT, ...(shown ? { shown } : {}) });
  const settled = [];
  for (const id of ids) settled.push((await asksCall(store, as, { action: "settle", id, verdict: "approve", chat: CHAT })).status);
  return settled;
}

const waiting = (store) => [...store._dump().keys()].filter((key) => key.startsWith(PENDING_PREFIX)).length;
const savedYes = async (store, id) => (await readMeta(store, KEYS, "ws_1", id)).pay ?? [];

/** `as` asks, any ask is answered yes on the account's own turn, and `as` fills again: nobody is asked and nothing is typed. */
async function neverGoesOn(as, line, shown) {
  const { store, id } = await vault();
  const first = await fill(store, id, as);
  const settled = await sayYes(store, OWN, first.asked, shown);
  const again = await fill(store, id, as);
  assert.deepEqual({ asked: first.asked.length, settled, typed: first.typed + again.typed }, { asked: 0, settled: [], typed: 0 });
  assert.ok(first.refused && first.said.includes(`"${line}"`), first.said);
  assert.equal(waiting(store), 0);
  assert.deepEqual(await savedYes(store, id), []);
}

/** The account's own turn is asked and answered; `as` then fills the same total on the same site: the saved yes is untouched. */
async function leavesTheSavedYes(as, line) {
  const { store, id } = await vault();
  const own = await fill(store, id, OWN);
  assert.deepEqual(await sayYes(store, OWN, own.asked), ["approved"]);
  const before = await savedYes(store, id);
  assert.equal(before.length, 1);
  const other = await fill(store, id, as);
  assert.equal(other.typed, 0, other.said);
  assert.ok(other.refused && other.said.includes(`"${line}"`), other.said);
  assert.deepEqual(await savedYes(store, id), before);
  assert.equal(waiting(store), 0);
  // And the yes still serves the turn it was given to.
  assert.equal((await fill(store, id, OWN)).typed, 3);
}

test("an unnamed turn is not asked about a card, and a typed yes finds nothing", () => neverGoesOn(UNNAMED, LINE.unnamed));

test("an unnamed turn is not asked about a card, and a 👍 finds nothing", () => neverGoesOn(UNNAMED, LINE.unnamed, "Pay $12.00 with your Visa on shop.example?"));

test("an unnamed turn leaves a saved yes alone", () => leavesTheSavedYes(UNNAMED, LINE.unnamed));

test("an unnamed turn on another account's grant is not asked about a card", async () => {
  // The chat stands on user_s's account; user_a's card is the workspace's, so that account may use it.
  const { store, id } = await vault();
  const standing = session({ actorUserId: "user_s" });
  const first = await fill(store, id, standing);
  const settled = await sayYes(store, session({ actorUserId: "user_s", texTaggerId: "user_s" }), first.asked);
  const again = await fill(store, id, standing);
  assert.deepEqual({ asked: first.asked.length, settled, typed: first.typed + again.typed }, { asked: 0, settled: [], typed: 0 });
  assert.ok(first.said.includes(`"${LINE.unnamed}"`), first.said);
});

test("a turn named for another account is not asked about a card", () => neverGoesOn(OTHER, LINE.other));

test("a turn named for another account leaves a saved yes alone", () => leavesTheSavedYes(OTHER, LINE.other));

test("the group client with no chat on its session is not asked about a card", () => neverGoesOn(session({ texChatId: undefined, texTaggerId: "user_a" }), LINE.unnamed));

test("the group client with no chat on its session leaves a saved yes alone", () => leavesTheSavedYes(session({ texChatId: undefined, texTaggerId: "user_a" }), LINE.unnamed));

test("the account's own turn goes on: one ask, one yes, and the refills it covers", async () => {
  const { store, id } = await vault();
  const first = await fill(store, id, OWN);
  assert.equal(first.asked.length, 1);
  assert.equal(first.typed, 0);
  assert.deepEqual(await sayYes(store, OWN, first.asked), ["approved"]);
  for (const _ of [1, 2, 3]) {
    const filled = await fill(store, id, OWN);
    assert.equal(filled.refused, false, filled.said);
    assert.equal(filled.typed, 3);
    assert.deepEqual(filled.asked, []);
  }
  assert.equal((await fill(store, id, OWN)).asked.length, 1, "spent: asked again");
});

test("outside a group chat a turn goes on with no name kept", async () => {
  const { store, id } = await vault();
  const asked = await fill(store, id, session({ actorClientId: "context_texts", texChatId: undefined }));
  assert.equal(asked.asked.length, 1, asked.said);
});
