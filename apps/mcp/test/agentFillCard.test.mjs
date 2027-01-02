/**
 * `fill_card` (`src/vault/agent/fillCard.js`) and the payment ask (`src/vault/pay.js`):
 * the agent fills a saved card at a checkout and never holds it, and only on
 * the person's yes in the Context app, given once a purchase, for one AI on
 * one site and one total. Driven directly: a fake browser stands in for the
 * page the tool types into.
 *
 * Sabotage these and a test here fails:
 *
 *  1. `payAllowed` returning allowed with no grant -> "nothing is filled before
 *     the person's yes".
 *  2. The spend in `payAllowed` dropped (grant kept) -> "one yes is one
 *     purchase". `yesFor` ignoring the total -> "a different total asks again".
 *  3. `yesFor` ignoring the host -> "a yes on one site fills nowhere else".
 *  4. `/approvals` offering approve_always for a payment -> "the app is offered
 *     approve or deny, never from now on".
 *  5. The missing-part check moved after the ask -> "a box the card has nothing
 *     for is refused before anyone is asked".
 *  6. `actorMayUse` dropped from `fillCard.js` -> "a group chat can't pay with
 *     somebody's own card".
 *  7. The site check before the ask dropped -> "a card saved for its sites pays
 *     only there".
 *  8. `vault_pay` dropped from `askedByText` -> "a payment Tex asks about in the app is shown there".
 *  9. `asked_by_text` not set by `rearmForText` -> "a payment first asked in the app and then sent by text".
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FILL_CARD_TOOL, fillCardTool } from "../src/vault/agent/fillCard.js";
import { newEntryId, readMeta, writeEntry } from "../src/vault/entries.js";
import { normalizeCard } from "../src/vault/card.js";
import { handleApprovals } from "../src/http/approvals.js";
import { PENDING_PREFIX, armForText } from "../src/tools/approvals.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

// The card networks' published test number: never a real card.
const NUMBER = "4242424242424242";
const CVC = "737";
const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const AI = { workspaceId: "ws_1", userId: "user_a", clientId: "context_console", client: "Context app", workspaceKind: "personal" };

async function vaultWith({ people = ["user_a"], sites = [], share, conditionalWrite = true, postal = true } = {}) {
  const store = createMemoryStore({ conditionalWrite });
  const id = newEntryId();
  const { fields, summary } = normalizeCard(
    { number: NUMBER, expMonth: "8", expYear: "2029", cvc: CVC, name: "Ada Lovelace", ...(postal ? { postalCode: "94110" } : {}) },
    Date.UTC(2026, 9, 21),
  );
  await writeEntry(store, KEYS, "ws_1", {
    id,
    meta: {
      type: "card",
      name: "Visa",
      sites,
      people,
      ...(share ? { share } : {}),
      fields: fields.map((field) => ({ name: field.name, perEnv: false, set: ["_"] })),
      card: summary,
      createdBy: "user_a",
      createdAt: 1,
      updatedAt: 1,
    },
    secret: { fields },
  });
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  store.actor = { ...AI };
  return { store, id };
}

/** A checkout whose boxes 1 to 3 are number, MM/YY and CVC, and box 4 a ZIP: the browser `fillCardTool` types into. */
function fakeComputer({ url, redirect = null } = {}) {
  const calls = [];
  const typed = {};
  const kinds = { 1: "cc-number", 2: "cc-exp", 3: "cc-cvc", 4: "cc-postal-code" };
  const at = redirect ?? url;
  return {
    calls,
    typed,
    currentOrigin: () => new URL(at).origin,
    async fillSecret(step) {
      calls.push({ do: "fill", ...step });
      if (new URL(at).origin !== step.origin) return { ok: false, reason: "origin mismatch" };
      if (kinds[step.ref] !== step.field) return { ok: false, reason: `that is not a ${step.field} box` };
      typed[step.ref] = step.value;
      return { ok: true };
    },
  };
}

const fills = (computer) => computer.calls.filter((step) => step.do === "fill");
const leaks = (value) => {
  const shown = JSON.stringify(value);
  return shown.includes(NUMBER) || shown.includes(`"${CVC}"`) || shown.includes(` ${CVC}`);
};
const PAY = { total: "$12.00", number_ref: 1, exp_ref: 2, cvc_ref: 3 };

async function checkout(store, url = "https://shop.example/checkout", { redirect } = {}) {
  const computer = fakeComputer({ url, redirect });
  const tool = fillCardTool(computer, store);
  return { computer, web: { call: (_name, args) => tool.call(args) } };
}

async function app(store, method, body, { userId = "user_a" } = {}) {
  const session = { actorClientId: "context_console", actorUserId: userId, workspaceId: "ws_1", workspaceKind: "personal", scope: "private", workspaces: [] };
  const response = await handleApprovals(
    new Request("https://gateway.example/approvals", { method, ...(body ? { body: JSON.stringify(body) } : {}) }),
    store,
    session,
  );
  return { status: response.status, body: await response.json() };
}

/** The person taps Allow on the one waiting payment; the store's actor goes back to the AI after. */
async function allow(store) {
  const listed = await app(store, "GET");
  const [waiting] = listed.body.approvals.filter((ask) => ask.kind === "vault_pay");
  assert.ok(waiting, "a payment ask is waiting");
  const answered = await app(store, "POST", { id: waiting.id, action: "approve" });
  store.actor = { ...AI };
  return { waiting, answered };
}

const pending = (store) => [...store._dump().keys()].filter((key) => key.startsWith(PENDING_PREFIX));

test("nothing is filled before the person's yes, and asking again raises no second ask", async () => {
  const { store, id } = await vaultWith();
  const { computer, web } = await checkout(store);
  const first = await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  assert.equal(first.isError, true);
  assert.match(first.content[0].text, /Waiting for the person to allow paying \$12\.00 with Visa ••4242, expires 08\/29 on shop\.example/);
  await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  assert.equal(fills(computer).length, 0);
  assert.equal(pending(store).length, 1);
  assert.equal(leaks(first), false);
});

test("the app is offered approve or deny, never from now on, and the ask names the card and site only", async () => {
  const { store, id } = await vaultWith();
  const { web } = await checkout(store);
  await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  const listed = await app(store, "GET");
  const [waiting] = listed.body.approvals;
  assert.equal(waiting.kind, "vault_pay");
  assert.deepEqual(waiting.choices, ["approve", "deny"]);
  assert.match(waiting.summary, /let Context app pay \$12\.00 with your Visa ••4242, expires 08\/29 on shop\.example/);
  assert.equal(leaks(listed.body), false);
  const always = await app(store, "POST", { id: waiting.id, action: "approve_always" });
  assert.equal(always.status, 400);
  assert.equal(pending(store).length, 1, "the refused answer leaves the ask waiting");
});

test("a yes fills: the boxes get the card, and the model is told only which parts", async () => {
  const { store, id } = await vaultWith();
  const { computer, web } = await checkout(store);
  await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  const { answered } = await allow(store);
  assert.equal(answered.body.status, "approved");
  assert.equal(answered.body.ok, true, JSON.stringify(answered.body));

  const filled = await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  assert.notEqual(filled.isError, true, JSON.stringify(filled));
  assert.match(filled.content[0].text, /Filled number, exp, cvc with Visa ••4242, expires 08\/29/);
  assert.match(filled.content[0].text, /pay button/);
  assert.equal(leaks(filled), false);
  assert.deepEqual(computer.typed, { 1: NUMBER, 2: "08/29", 3: CVC });
  assert.deepEqual(
    fills(computer).map(({ ref, origin, field }) => ({ ref, origin, field })),
    [
      { ref: 1, origin: "https://shop.example", field: "cc-number" },
      { ref: 2, origin: "https://shop.example", field: "cc-exp" },
      { ref: 3, origin: "https://shop.example", field: "cc-cvc" },
    ],
  );
  assert.match(filled.content[0].text, /never pay twice/);
});

// The owner's review, 2026-10-26: a Vamoose checkout asked for the same 👍
// three times, once after a menu refused the fill and once after the page reset.
test("one yes is one purchase: refills of the same total don't ask again, a different total does", async () => {
  const { store, id } = await vaultWith();
  const { web } = await checkout(store);
  await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  await allow(store);

  // The first fill, then the page resets and a later question fills again, spelling the total its own way.
  for (const total of ["$12.00", "$12", "$12.0"]) {
    const { computer, web: later } = await checkout(store);
    const filled = await later.call(FILL_CARD_TOOL, { entry: id, ...PAY, total });
    assert.notEqual(filled.isError, true, `${total}: ${JSON.stringify(filled)}`);
    assert.equal(fills(computer).length, 3);
  }
  assert.equal(pending(store).length, 0, "nobody was asked again");
  const meta = await readMeta(store, KEYS, "ws_1", id);
  assert.deepEqual(meta.pay ?? [], [], "the yes's fills are spent");

  // Spent: the next fill asks again.
  const { computer: spent, web: after } = await checkout(store);
  const again = await after.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  assert.equal(again.isError, true);
  assert.match(again.content[0].text, /Waiting for the person/);
  assert.equal(fills(spent).length, 0);
});

test("a different total asks again, and a fill with no total is refused before anyone is asked", async () => {
  const { store, id } = await vaultWith();
  const { web } = await checkout(store);
  for (const total of [undefined, "", "twelve dollars", "12", "$12 or $14", "$1.2.3"]) {
    const refused = await web.call(FILL_CARD_TOOL, { entry: id, ...PAY, total });
    assert.equal(refused.isError, true, String(total));
    assert.match(refused.content[0].text, /total must be/);
  }
  assert.equal(pending(store).length, 0);
  await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  await allow(store);
  const { computer, web: later } = await checkout(store);
  const dearer = await later.call(FILL_CARD_TOOL, { entry: id, ...PAY, total: "$120.00" });
  assert.equal(dearer.isError, true);
  assert.match(dearer.content[0].text, /allow paying \$120\.00/);
  assert.equal(fills(computer).length, 0);
});

test("a refused box says the yes still covers filling again", async () => {
  const { store, id } = await vaultWith();
  const { computer, web } = await checkout(store);
  await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  await allow(store);
  // Box 4 is the ZIP: the expiry aimed at it is refused by the browser.
  const wrong = await web.call(FILL_CARD_TOOL, { entry: id, ...PAY, exp_ref: 4 });
  assert.equal(wrong.isError, true);
  assert.match(wrong.content[0].text, /still covers 2 more fills of this \$12\.00 purchase/);
  assert.doesNotMatch(wrong.content[0].text, /asks the person again/);
  const right = await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  assert.notEqual(right.isError, true, JSON.stringify(right));
  assert.equal(computer.typed[2], "08/29");
  assert.equal(pending(store).length, 0);
});

test("a yes on one site fills nowhere else, and is never another AI's", async () => {
  const { store, id } = await vaultWith();
  const { web } = await checkout(store);
  await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  await allow(store);

  const { computer: elsewhere, web: other } = await checkout(store, "https://shop.example.evil.test/checkout");
  const wrongSite = await other.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  assert.equal(wrongSite.isError, true);
  assert.match(wrongSite.content[0].text, /on shop\.example\.evil\.test/);
  assert.equal(fills(elsewhere).length, 0);

  store.actor = { ...AI, clientId: "context_texts", client: "Tex" };
  const { computer: otherAi, web: otherWeb } = await checkout(store);
  const notMine = await otherWeb.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  assert.equal(notMine.isError, true);
  assert.equal(fills(otherAi).length, 0);
});

test("a box the card has nothing for is refused before anyone is asked", async () => {
  const { store, id } = await vaultWith({ postal: false });
  const { computer, web } = await checkout(store);
  const result = await web.call(FILL_CARD_TOOL, { entry: id, ...PAY, postal_code_ref: 4 });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /nothing saved for the postal code box/);
  assert.equal(pending(store).length, 0);
  assert.equal(fills(computer).length, 0);
});

test("a card saved for its sites pays only there, and a page that isn't https gets nothing", async () => {
  const { store, id } = await vaultWith({ sites: ["shop.example"] });
  const { computer, web } = await checkout(store, "https://other.example/checkout");
  const refused = await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /saved for different sites/);
  assert.equal(pending(store).length, 0, "nobody is asked about a site the card isn't for");
  assert.equal(fills(computer).length, 0);

  // The browser opens https, but a page can still send it somewhere plain.
  const plain = await checkout(store, "https://shop.example/checkout", { redirect: "http://shop.example/checkout" });
  const insecure = await plain.web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  assert.equal(insecure.isError, true);
  assert.match(insecure.content[0].text, /payment page/);
  assert.equal(pending(store).length, 0);
});

test("a group chat can't pay with somebody's own card", async () => {
  const { store, id } = await vaultWith();
  store.actor = { ...AI, clientId: "context_texts_group", client: "Tex (group chats)" };
  const { computer, web } = await checkout(store);
  const result = await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /There is no such card/);
  assert.equal(pending(store).length, 0, "nobody is asked about a card the chat can't use");
  assert.equal(fills(computer).length, 0);
});

test("storage that can't spend a yes exactly once fills no card", async () => {
  const { store, id } = await vaultWith({ conditionalWrite: false });
  const { web } = await checkout(store);
  const result = await web.call(FILL_CARD_TOOL, { entry: id, ...PAY });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /used only once/);
  assert.equal(pending(store).length, 0);
});

test("the model's arguments are checked before anything opens", async () => {
  const { store, id } = await vaultWith();
  const { computer, web } = await checkout(store);
  for (const args of [{ entry: "../x", number_ref: 1 }, { entry: id }, { entry: id, number_ref: "1" }, { entry: id, number_ref: 1, cvc_ref: 1 }, { entry: id, cvc_ref: 3 }]) {
    assert.equal((await web.call(FILL_CARD_TOOL, args)).isError, true, JSON.stringify(args));
  }
  assert.equal(pending(store).length, 0);
  assert.equal(fills(computer).length, 0);
});

const TEX = { ...AI, clientId: "context_texts", client: "Tex" };

/** A texted turn in the person's own workspace, whose card is saved in `@team` (the store `vaultWith` makes). */
async function cardElsewhere() {
  const { store: team, id } = await vaultWith();
  team.actor = { ...TEX };
  team.contexts = [{ name: "@team", current: true }];
  const home = createMemoryStore({ conditionalWrite: true });
  Object.defineProperty(home, "encryptionKey", { value: KEYS, enumerable: false });
  home.actor = { ...TEX, workspaceId: "ws_home" };
  home.contexts = [{ name: "@home", current: true }, { name: "@team", current: false }];
  home.openContext = async (name) => {
    if (name !== "@team") throw new Error("not a member");
    return { store: team };
  };
  const pay = async () => {
    const computer = fakeComputer({ url: "https://shop.example/checkout" });
    const asks = { asked: [] };
    const tool = fillCardTool(computer, home, { asks });
    const result = await tool.call({ entry: id, ...PAY });
    return { computer, asks, result, inApp: tool.inApp() };
  };
  return { team, home, id, pay };
}

// Bug report 4ed86655: Tex sent the person to the app, and the app hid the question and refused its yes.
test("a payment Tex asks about in the app is shown there, approved there, and then fills", async () => {
  const { team, home, pay } = await cardElsewhere();
  const first = await pay();
  assert.equal(first.result.isError, true);
  assert.deepEqual(first.asks.asked, [], "no text question is raised for a card saved elsewhere");
  assert.equal(pending(home).length, 0);
  assert.equal(first.inApp, true, "Tex's code is told the yes is the app's");

  const listed = await app(team, "GET");
  assert.equal(listed.body.approvals.length, 1, "the app shows it");
  assert.equal(listed.body.approvals[0].kind, "vault_pay");
  assert.deepEqual(listed.body.approvals[0].choices, ["approve", "deny"]);

  const answered = await app(team, "POST", { id: listed.body.approvals[0].id, action: "approve" });
  assert.equal(answered.body.ok, true, JSON.stringify(answered));
  team.actor = { ...TEX };
  const { computer, result, inApp } = await pay();
  assert.notEqual(result.isError, true, JSON.stringify(result));
  assert.equal(fills(computer).length, 3);
  assert.equal(inApp, false);
});

test("a payment Tex asks about in the app can be refused there, and nothing fills", async () => {
  const { team, pay } = await cardElsewhere();
  await pay();
  const [waiting] = (await app(team, "GET")).body.approvals;
  const answered = await app(team, "POST", { id: waiting.id, action: "deny" });
  assert.equal(answered.body.status, "denied");
  assert.equal(pending(team).length, 0);
  team.actor = { ...TEX };
  assert.equal(fills((await pay()).computer).length, 0);
});

test("a payment asked by text stays out of the app, and the app can't answer it", async () => {
  const { store, id } = await vaultWith();
  store.actor = { ...TEX };
  const asks = { asked: [] };
  await fillCardTool(fakeComputer({ url: "https://shop.example/checkout" }), store, { asks }).call({ entry: id, ...PAY });
  assert.equal(asks.asked.length, 1);
  assert.deepEqual((await app(store, "GET")).body.approvals, []);
  for (const action of ["approve", "deny"]) assert.equal((await app(store, "POST", { id: asks.asked[0].id, action })).status, 404, action);
  assert.equal(pending(store).length, 1, "it still waits for the text's answer");
});

test("a payment first asked in the app and then sent by text leaves the app", async () => {
  const { store, id } = await vaultWith();
  store.actor = { ...TEX };
  const call = (asks) => fillCardTool(fakeComputer({ url: "https://shop.example/checkout" }), store, { asks }).call({ entry: id, ...PAY });
  await call(null);
  assert.equal((await app(store, "GET")).body.approvals.length, 1);
  store.actor = { ...TEX };
  const asks = { asked: [] };
  await call(asks);
  await armForText(store, { userId: TEX.userId, ids: [asks.asked[0].id] });
  assert.deepEqual((await app(store, "GET")).body.approvals, []);
});

/** `store` with deletes that honour a condition, as the real ones do and the shared memory store doesn't. */
function withConditionalDeletes(store) {
  const remove = store.delete.bind(store);
  store.delete = async (key, options) => {
    const expected = options?.onlyIf?.etagMatches;
    if (expected !== undefined && (await store.get(key))?.etag !== expected) return null;
    return await remove(key);
  };
  return store;
}

for (const action of ["approve", "deny"]) {
  test(`a payment answered in the app while it is being sent by text stays answered (${action})`, async () => {
    const { store, id } = await vaultWith();
    withConditionalDeletes(store);
    store.actor = { ...TEX };
    const call = (asks) => fillCardTool(fakeComputer({ url: "https://shop.example/checkout" }), store, { asks }).call({ entry: id, ...PAY });
    await call(null);
    store.actor = { ...TEX };
    const asks = { asked: [] };
    await call(asks);
    const askId = asks.asked[0].id;
    const put = store.put.bind(store);
    let answered = null;
    store.put = async (key, value, options) => {
      if (answered === null && key.startsWith(PENDING_PREFIX)) {
        answered = {};
        answered = await app(store, "POST", { id: askId, action });
        store.actor = { ...TEX };
      }
      return await put(key, value, options);
    };
    await assert.rejects(armForText(store, { userId: TEX.userId, ids: [askId] }));
    assert.equal(answered.body.status ?? (answered.body.ok ? "approved" : null), action === "approve" ? "approved" : "denied", JSON.stringify(answered));
    assert.equal(pending(store).length, 0, "nothing is left waiting");
  });
}

test("a payment record armed for text is the text's, whatever else it says", async () => {
  const { store, id } = await vaultWith();
  store.actor = { ...TEX };
  await fillCardTool(fakeComputer({ url: "https://shop.example/checkout" }), store, { asks: null }).call({ entry: id, ...PAY });
  const [{ key }] = (await store.list({ prefix: PENDING_PREFIX })).objects;
  const record = JSON.parse(await (await store.get(key)).text());
  await store.put(key, JSON.stringify({ ...record, texting: true }));
  assert.deepEqual((await app(store, "GET")).body.approvals, []);
});

test("Tex is told no text approves a card saved elsewhere, nothing is paid, and where to approve it", async () => {
  const { pay } = await cardElsewhere();
  const said = (await pay()).result.content[0].text;
  assert.match(said, /no text can approve it, a yes included/);
  assert.match(said, /This call filled nothing, and this payment is not allowed yet/);
  // An earlier fill may have paid (a new total, or a yes whose fills are used up), so it never says nothing is paid.
  assert.match(said, /If a payment had already started, check with the shop before paying again\./);
  assert.doesNotMatch(said, /nothing (?:is|was) paid/i);
  assert.match(said, /never say you are paying/);
  assert.match(said, /Agent Mail in @team, under Needs you, or the Tex chat there if Mail is off, where they press Go ahead or Not now/);
  // The words the app draws, so the two can't drift apart.
  const drawn = (path) => readFileSync(new URL(`../../mobile/features/${path}`, import.meta.url), "utf8");
  assert.match(drawn("../../../packages/mail/screens/app/parts/MiddleBar.tsx"), />Needs you</);
  const card = drawn("tex/chat/TexApprovalCard.tsx");
  assert.match(card, /"Go ahead"/);
  assert.match(card, /"Not now"/);
});
