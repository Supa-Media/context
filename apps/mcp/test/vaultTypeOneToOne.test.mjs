/**
 * SUPA-396 part 2: in a one-to-one chat too, a card is filled only in a turn the person started (`vaultType.js`
 * `unaskedTurn`). A job, its report, a routine or any other turn Tex starts by itself is refused before a question is
 * raised or a saved yes is read, and every client that only runs scheduled work is refused by its sign-in alone. The
 * refusal carries `chatPays` with the site, so Tex can end the job and hold the page for the chat to pay.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-12-25):
 * 1. `unaskedTurn` reading `turn` only for the group client again: "a one-to-one job, report, routine..." fails.
 * 2. `SCHEDULED_CLIENTS` emptied: "a client that only runs scheduled work..." fails.
 * 3. `chatPays` left out of the refusal: "the refusal says the payment is the chat's..." fails.
 */

import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { callTexAction } from "../src/tools/session.js";
import { browserOwner } from "../../../packages/shared/src/texContract/browserOwner.cjs";
import { newEntryId, writeEntry } from "../src/vault/entries.js";
import { normalizeCard } from "../src/vault/card.js";
import { PENDING_PREFIX } from "../src/tools/approvals.js";
import { grantPay } from "../src/vault/pay.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const SECRET = "test-gateway-secret";
const JOB = "I can't pay from a background job. Ask me in the chat when you're ready to pay.";
const ROUTINE = "I can't pay from a routine. Ask me in the chat when you're ready to pay.";
const UNASKED = "I can't pay from work you didn't ask for just now. Ask me in the chat when you're ready to pay.";

/** Ada's own workspace with a made-up card, and a screenshot Worker that records every post. */
async function ownWorkspace(clientId = "context_texts") {
  const raw = createMemoryStore();
  const store = withPrivacyAuthority(withServedTree(raw), { rules: { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] } });
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  store.actor = { workspaceId: "ws_ada", userId: "user_a", clientId, workspaceKind: "personal", role: "owner" };
  store.contexts = [{ current: true, kind: "personal" }];
  const posted = [];
  const SITE_SHOTS = { fetch: async (_url, init) => (posted.push(JSON.parse(init.body)), Response.json({ session: "bb-1", ran: [], page: { url: "https://shop.example/pay", title: "", text: "", elements: [] } })) };
  store.env = { SITE_SHOTS, GATEWAY_SECRET: SECRET };
  const { fields, summary } = normalizeCard({ number: "4242424242424242", expMonth: "8", expYear: "2029", cvc: "737", name: "Ada Lovelace" }, Date.UTC(2026, 9, 21));
  const card = newEntryId();
  await writeEntry(raw, KEYS, "ws_ada", {
    id: card,
    meta: { type: "card", name: "Visa", sites: [], people: ["user_a"], fields: fields.map(({ name }) => ({ name, perEnv: false, set: ["_"] })), card: summary, createdBy: "user_a", createdAt: 1, updatedAt: 1 },
    secret: { fields },
  });
  const owner = await browserOwner({ GATEWAY_SECRET: SECRET }, "user_a");
  const session = { scope: "personal", scopes: ["context:read", "context:write"], workspaceId: "ws_ada", actorUserId: "user_a", actorClientId: clientId, role: "owner" };
  const pay = ({ turn, said = {} } = {}) =>
    callTexAction({ name: "vault_type", arguments: { do: "fill_card", texted: true, ...(turn ? { turn } : {}), arguments: { entry: card, total: "$12.00", number_ref: 1, ...said }, browser: { origin: "https://shop.example", provider: "browserbase", owner, holder: "h1" } } }, store, session);
  return { raw, store, posted, pay };
}

const waitingIn = async (raw) => (await raw.list({ prefix: PENDING_PREFIX })).objects;
const quoted = (result) => result.content[0].text.match(/"([^"]*)"/g);

test("a one-to-one job, report, routine or other unasked turn fills nothing and asks nothing, a yes already given included", async () => {
  const { raw, store, posted, pay } = await ownWorkspace();
  const TURNS = [["job", JOB], ["job_report", JOB], ["routine", ROUTINE], ["unasked", UNASKED]];
  for (const [turn, words] of TURNS) {
    const refused = await pay({ turn });
    assert.equal(refused.isError, true, turn);
    assert.deepEqual(quoted(refused), [`"${words}"`], turn);
    assert.deepEqual(await waitingIn(raw), [], `${turn} raises no question`);
  }

  // Their own turn asks, and their yes is saved.
  const asked = await pay();
  assert.equal(asked._meta.vault.asked.length, 1, JSON.stringify(asked));
  const [{ key }] = await waitingIn(raw);
  const record = JSON.parse(await (await raw.get(key)).text());
  assert.equal((await grantPay(store, record, { userId: "user_a" })).ok, true);
  await raw.delete(key);
  // With that yes saved, none of the unasked turns reaches the browser on it.
  for (const [turn] of TURNS) assert.equal((await pay({ turn })).isError, true, turn);
  assert.equal(posted.length, 0, "no unasked turn reached the browser");
  await pay();
  assert.ok(posted.length > 0, "their own turn did");
});

test("a client that only runs scheduled work is refused by its sign-in, whatever the call names", async () => {
  for (const client of ["context_routines", "context_heartbeat", "context_dreams", "context_housekeeping"]) {
    const { raw, posted, pay } = await ownWorkspace(client);
    for (const turn of [undefined, "text", "job"]) {
      const refused = await pay({ turn });
      assert.equal(refused.isError, true, `${client} ${turn}`);
      assert.deepEqual(quoted(refused), [`"${ROUTINE}"`], `${client} ${turn}`);
    }
    assert.deepEqual(await waitingIn(raw), [], client);
    assert.equal(posted.length, 0, client);
  }
});

test("the refusal says the payment is the chat's, with the site", async () => {
  const { pay } = await ownWorkspace();
  assert.deepEqual((await pay({ turn: "job" }))._meta.vault.chatPays, { site: "https://shop.example" });
  const { pay: scheduled } = await ownWorkspace("context_routines");
  assert.deepEqual((await scheduled())._meta.vault.chatPays, { site: "https://shop.example" });
});

test("what the model puts in the card's arguments never makes a turn unasked, or a job's turn the person's", async () => {
  const { raw, pay } = await ownWorkspace();
  for (const said of [{ turn: null }, { turn: "text" }, { turn: "" }]) assert.deepEqual(quoted(await pay({ turn: "job", said })), [`"${JOB}"`], JSON.stringify(said));
  assert.deepEqual(await waitingIn(raw), []);
  assert.equal((await pay({ said: { turn: "job" } }))._meta.vault.asked.length, 1);
});
