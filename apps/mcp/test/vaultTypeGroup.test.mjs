/**
 * A group chat's browser and its sealed sign-ins are its own chat's (`vaultType.js`, `grantChat.js`): the chat Context
 * holds for the grant, never the two hashes a call names. Until 2026-11-29 `vault_type` read `args.group`, so a group
 * chat's grant that knew (or worked out, from who is in it) another chat's key and people hash could load that chat's
 * saved sign-ins from the jar, or have a saved login typed into that chat's browser. These are the attacks: chat A's
 * grant passing chat B's real hashes loads none of B's jar and types nothing into B's browser; its own chat's jar and
 * browser still work; and a chat with no people kept has no jar at all.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29):
 *
 * 1. `toolVaultType` taking the group from `args.group` again, where one is given: all three checks fail.
 * 2. `grantChatOf` making a chat with no people kept up (any members hash): "a group chat's grant gets its own chat's
 *    tag" in `texWorkerSeals.test.mjs` fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { resolveSession } from "../src/session.js";
import { actorFor } from "../src/context/identity.js";
import { groupBrowserOwner } from "../../../packages/shared/src/texContract/browserOwner.cjs";
import { newEntryId, writeEntry } from "../src/vault/entries.js";
import { normalizeCard } from "../src/vault/card.js";
import { PENDING_PREFIX } from "../src/tools/approvals.js";
import { grantPay } from "../src/vault/pay.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const SECRET = "test-gateway-secret";
const CHAT_A = "a".repeat(64);
const PEOPLE_A = "b".repeat(64);
const CHAT_B = "c".repeat(64);
const PEOPLE_B = "d".repeat(64);
const NEW_CHAT = "e".repeat(64);
const PEOPLE = new Map([[CHAT_A, PEOPLE_A], [CHAT_B, PEOPLE_B]]);

/** One shared workspace both chats run on, a login in its vault, and a screenshot Worker that records every post. */
async function sharedWorkspace() {
  const raw = createMemoryStore();
  const id = newEntryId();
  await writeEntry(raw, KEYS, "ws_team", {
    id,
    meta: { name: "Netflix", sites: ["netflix.com"], people: [], createdBy: "user_a", createdAt: 1, updatedAt: 1 },
    secret: { username: "team@example.test", password: "team-password-1" },
  });
  const store = withPrivacyAuthority(withServedTree(raw), { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } });
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  store.actor = { workspaceId: "ws_team", userId: "user_a", clientId: "context_texts_group", workspaceKind: "shared", role: "owner" };
  store.contexts = [{ current: true, kind: "shared" }];
  const posted = [];
  // The generation read (`/browse/generation`) is answered as the Worker answers it, and is not a browse, so it is not posted.
  const SITE_SHOTS = { fetch: async (url, init) => (String(url).endsWith("/browse/generation") ? Response.json({ generation: 0, at: 0 }) : (posted.push(JSON.parse(init.body)), Response.json({ session: "bb-1", ran: [], page: { url: "https://www.netflix.com", title: "", text: "", elements: [] } }))) };
  // The chats' own inboxes (`TEXTING.pageJobs`): each chat's people hash, as its last turn used it.
  const TEXTING = { pageJobs: async ({ chat }) => ({ now: Date.now(), jobs: [], ...(PEOPLE.has(chat?.groupKey) ? { people: PEOPLE.get(chat.groupKey) } : {}) }) };
  store.env = { SITE_SHOTS, TEXTING, GATEWAY_SECRET: SECRET };
  const sessionOf = (texChatId) => ({ scope: "team", scopes: ["context:read", "context:write"], workspaceId: "ws_team", actorUserId: "user_a", actorClientId: "context_texts_group", role: "owner", texChatId });
  const as = (texChatId) => (args) => callTexAction({ name: "vault_type", arguments: args }, store, sessionOf(texChatId));
  return { id, raw, store, posted, a: as(CHAT_A), b: as(CHAT_B), fresh: as(NEW_CHAT) };
}

const jarOf = (result) => JSON.parse(result.content[0].text).jar;
const KEPT_B = { cookies: [{ name: "sid", value: "chat-b-session", domain: "netflix.com" }], storage: {} };

test("a chat's grant naming another chat's hashes loads none of its jar, and its own still works", async () => {
  const { a, b } = await sharedWorkspace();
  assert.notEqual((await b({ do: "jar_save", jar: KEPT_B })).isError, true);
  assert.deepEqual(jarOf(await b({ do: "jar_load" })).cookies, KEPT_B.cookies, "chat B's own grant reads its jar");
  for (const group of [{ key: CHAT_B, members: PEOPLE_B }, { key: CHAT_A, members: PEOPLE_B }, undefined]) {
    const loaded = await a({ do: "jar_load", ...(group ? { group } : {}) });
    assert.equal(JSON.stringify(loaded).includes("chat-b-session"), false, JSON.stringify(group));
    assert.equal(jarOf(loaded), null);
  }
  // Chat A's grant saving while naming chat B's hashes writes A's own jar, never over B's.
  await a({ do: "jar_save", jar: { cookies: [{ name: "sid", value: "chat-a-session", domain: "netflix.com" }], storage: {} }, group: { key: CHAT_B, members: PEOPLE_B } });
  assert.deepEqual(jarOf(await b({ do: "jar_load" })).cookies, KEPT_B.cookies, "B's jar is untouched");
  assert.equal(jarOf(await a({ do: "jar_load" })).cookies[0].value, "chat-a-session");
});

test("a chat's grant naming another chat's hashes types nothing into its browser", async () => {
  const { id, posted, a } = await sharedWorkspace();
  const chatB = await groupBrowserOwner({ GATEWAY_SECRET: SECRET }, { key: CHAT_B, members: PEOPLE_B });
  const refused = await a({ do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: { origin: "https://www.netflix.com", provider: "browserbase", owner: chatB, holder: "h1" }, group: { key: CHAT_B, members: PEOPLE_B } });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /their own browser/);
  assert.equal(posted.length, 0, "nothing reached the browser");
  // Its own chat's browser passes the ownership check (whatever the vault then says of the login).
  const chatA = await groupBrowserOwner({ GATEWAY_SECRET: SECRET }, { key: CHAT_A, members: PEOPLE_A });
  const own = await a({ do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: { origin: "https://www.netflix.com", provider: "browserbase", owner: chatA, holder: "h1" } });
  assert.doesNotMatch(own.content?.[0]?.text ?? "", /their own browser/);
});

test("a chat with no people kept has no jar and no browser of its own, and never one it names", async () => {
  const { id, posted, b, fresh } = await sharedWorkspace();
  await b({ do: "jar_save", jar: KEPT_B });
  assert.equal(jarOf(await fresh({ do: "jar_load", group: { key: CHAT_B, members: PEOPLE_B } })), null);
  const chatB = await groupBrowserOwner({ GATEWAY_SECRET: SECRET }, { key: CHAT_B, members: PEOPLE_B });
  const refused = await fresh({ do: "fill_login", arguments: { entry: id, password_ref: 2 }, browser: { origin: "https://www.netflix.com", provider: "browserbase", owner: chatB, holder: "h1" }, group: { key: CHAT_B, members: PEOPLE_B } });
  assert.equal(refused.isError, true);
  assert.equal(posted.length, 0);
});

// Sabotage (2026-12-25): drop the `OWN_TURNS` line in `toolVaultType` and this fails; read `turn` from `arguments` and the next does.
test("a card is filled only in a turn somebody in the chat started, a yes already given included", async () => {
  const { raw, store, posted, a, card } = await withCard();
  const pay = await payer(a, card);
  for (const turn of ["job", "job_report", "routine"]) {
    const refused = await pay({ turn });
    assert.equal(refused.isError, true, turn);
    assert.match(refused.content[0].text, /This call filled nothing.*Ask me in the chat when you're ready to pay/, turn);
    assert.deepEqual(await waitingIn(raw), [], `${turn} raises no question`);
  }

  // The same call in a turn they texted asks, and their yes fills there.
  const asked = await pay();
  assert.equal(asked._meta.vault.asked.length, 1, JSON.stringify(asked));
  const [{ key }] = await waitingIn(raw);
  const record = JSON.parse(await (await raw.get(key)).text());
  assert.equal((await grantPay(store, record, { userId: "user_a" })).ok, true);
  await raw.delete(key);
  for (const turn of ["job", "job_report", "routine"]) assert.equal((await pay({ turn })).isError, true);
  assert.equal(posted.length, 0, "none of them reached the browser on that yes");
  await pay();
  assert.ok(posted.length > 0, "the texted turn did");
});

// The words are Steve Jobs's (Product), one line for a job or its report and one for a routine.
test("a group chat's job, its report and a routine each hear their own words, named asker or not", async () => {
  const { store, a, card } = await withCard();
  const pay = await payer(a, card);
  const JOB = "I can't pay from a background job. Ask me in the chat when you're ready to pay.";
  const ROUTINE = "I can't pay from a routine. Ask me in the chat when you're ready to pay.";
  const named = store.actor;
  const { taggerId: _none, ...unnamed } = named;
  for (const actor of [named, unnamed, { ...named, taggerId: "user_b" }]) {
    store.actor = actor;
    for (const [turn, words] of [["job", JOB], ["job_report", JOB], ["routine", ROUTINE]]) {
      const said = (await pay({ turn })).content[0].text;
      assert.deepEqual(said.match(/"([^"]*)"/g), [`"${words}"`], `${turn}, tagger ${actor.taggerId}`);
    }
  }
});

test("what the model puts in the card's arguments never changes which turn it is", async () => {
  const { raw, a, card } = await withCard();
  const pay = await payer(a, card);
  for (const said of [{ turn: null }, { turn: "text" }, { turn: "" }, { do: "saved_login_on", turn: undefined }]) {
    const refused = await pay({ turn: "routine", said });
    assert.match(refused.content[0].text, /I can't pay from a routine/, JSON.stringify(said));
  }
  assert.deepEqual(await waitingIn(raw), []);
  // Nor does naming a job there turn a person's own text into one.
  assert.equal((await pay({ said: { turn: "job" } }))._meta.vault.asked.length, 1);
});

/** The session the gateway really makes of a grant's payload, for `clientId`. */
const resolved = (clientId) =>
  resolveSession(`cat_pay_${"0".repeat(24)}`, null, {
    resolveSession: async () => ({
      grantId: "grant_1",
      clientId,
      actorUserId: "user_a",
      scopes: ["context:read", "context:write"],
      defaultWorkspaceId: "ws_team",
      workspaces: [{ workspaceId: "ws_team", slug: "studio", role: "owner", kind: "shared" }],
      texChatId: CHAT_A,
      texTaggerId: "user_a",
    }),
  });

// Sabotage: let `context_tex_machine_run` through `isTexClient` and this fails.
test("a computer run's own session carries no chat, and Context refuses it the card tool by every door", async () => {
  const { raw, store, posted, card } = await withCard();
  const owner = await groupBrowserOwner({ GATEWAY_SECRET: SECRET }, { key: CHAT_A, members: PEOPLE_A });
  const pay = { entry: card, total: "$12.00", number_ref: 1 };
  const byName = { name: "vault_type", arguments: { do: "fill_card", texted: true, arguments: pay, browser: { origin: "https://shop.example", provider: "browserbase", owner, holder: "h1" } } };
  const run = await resolved("context_tex_machine_run");
  assert.deepEqual([run.actorClientId, run.texChatId, run.texTaggerId], ["context_tex_machine_run", undefined, undefined]);

  store.actor = actorFor(run);
  for (const [door, call, words] of [
    [callTexAction, byName, /^unknown tool: vault_type$/],
    [callToolForSession, byName, /^unknown tool: vault_type$/],
    [callToolForSession, { name: "fill_card", arguments: pay }, /^unknown tool: fill_card$/],
    [callToolForSession, { name: "send", arguments: { action: "fill_card", args: pay } }, /fill_card/],
  ]) {
    const result = await door(call, store, run);
    assert.equal(result.isError, true, call.name);
    assert.match(result.content[0].text, words);
  }
  assert.deepEqual(await waitingIn(raw), []);
  assert.equal(posted.length, 0);

  // The same call on the chat's own session raises the question, so the refusals above are about who called.
  const chat = await resolved("context_texts_group");
  store.actor = actorFor(chat);
  assert.equal((await callTexAction(byName, store, chat))._meta.vault.asked.length, 1);
});

const waitingIn = async (raw) => (await raw.list({ prefix: PENDING_PREFIX })).objects;

/** The shared workspace with a made-up card everyone in it may use, on Ada's own tag. */
async function withCard() {
  const world = await sharedWorkspace();
  world.store.actor = { ...world.store.actor, groupChat: true, chat: CHAT_A, taggerId: "user_a" };
  const { fields, summary } = normalizeCard({ number: "4242424242424242", expMonth: "8", expYear: "2029", cvc: "737", name: "Ada Lovelace" }, Date.UTC(2026, 9, 21));
  const card = newEntryId();
  await writeEntry(world.raw, KEYS, "ws_team", {
    id: card,
    meta: { type: "card", name: "Visa", sites: [], people: ["user_a"], shares: [{ to: "*", level: "use" }], fields: fields.map(({ name }) => ({ name, perEnv: false, set: ["_"] })), card: summary, createdBy: "user_a", createdAt: 1, updatedAt: 1 },
    secret: { fields },
  });
  return { ...world, card };
}

/** `turn` is what Tex's code says beside the call; `said` is what the model put in the card's own arguments. */
async function payer(chat, card) {
  const owner = await groupBrowserOwner({ GATEWAY_SECRET: SECRET }, { key: CHAT_A, members: PEOPLE_A });
  return ({ turn, said = {} } = {}) => chat({ do: "fill_card", texted: true, ...(turn ? { turn } : {}), arguments: { entry: card, total: "$12.00", number_ref: 1, ...said }, browser: { origin: "https://shop.example", provider: "browserbase", owner, holder: "h1" } });
}
