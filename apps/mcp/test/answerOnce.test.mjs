/**
 * One question takes one answer (`settlePending` in `src/tools/approvals.js`, `grantPay` in `src/vault/pay.js`).
 *
 * Each request has its own storage wrapper over one shared bucket, and the order of their steps is fixed by the test.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { TEX_ASKS_TOOL } from "../../../packages/shared/src/texContract/asks.cjs";
import worker from "../src/index.js";
import { handleApprovals } from "../src/http/approvals.js";
import { withLogicalDelete } from "../src/store/logicalDelete.js";
import { PENDING_PREFIX, createPending, listPending, rearmForText, settlePending } from "../src/tools/approvals.js";
import { callTexAction } from "../src/tools/session.js";
import { normalizeCard } from "../src/vault/card.js";
import { newEntryId, readMeta, writeEntry } from "../src/vault/entries.js";
import { FILLS_PER_YES, PAY_ASK_TTL_MS, VAULT_PAY, grantPay, payAllowed } from "../src/vault/pay.js";
import { waitingAsks } from "../src/vault/usage.js";
import { TOKEN_CHECKIN, TOKEN_CONSOLE, call, createEgressWorld } from "./agentEgressFixtures.mjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const KEYS = { current: "k1", keys: { k1: Buffer.from(new Uint8Array(32).fill(7)).toString("base64") } };
const TEX = { workspaceId: "ws_1", userId: "user_a", clientId: "context_texts", client: "Tex", workspaceKind: "personal" };
const AI = { ...TEX, clientId: "mcp_client_x", client: "An AI" };
const HOST = "shop.example";
const TOTAL = "$12.00";
const user = { userId: "user_a" };

/** A bucket that enforces both write conditions and has no conditional delete, so the wrapper supplies it. */
function bucket() {
  const store = createMemoryStore();
  store.capabilities = { conditionalWrite: true, conditionalCreate: true };
  const put = store.put.bind(store);
  store.put = async (key, value, options) => (options?.onlyIf?.absent === true && store._dump().has(key) ? null : await put(key, value, options));
  return store;
}

/** One request's own view of the bucket. `before(op, key)` runs ahead of each step it takes on a question. */
function request(base, actor, before = async () => {}) {
  const raw = Object.assign(Object.create(base), {});
  for (const op of ["get", "put", "delete"]) {
    raw[op] = async (key, ...rest) => {
      if (String(key).startsWith(PENDING_PREFIX)) await before(op, key, () => base[op](key, ...rest));
      return await base[op](key, ...rest);
    };
  }
  const store = withLogicalDelete(raw);
  Object.defineProperty(store, "encryptionKey", { value: KEYS, enumerable: false });
  store.actor = { ...actor };
  store.contexts = [];
  return store;
}

/** A card, and one payment question about it: in the app, asked by text and armed, or raised by Tex for the app. */
async function paymentAsked(door) {
  const base = bucket();
  const store = request(base, door === "app" ? AI : TEX);
  const id = newEntryId();
  const { fields, summary } = normalizeCard({ number: "4242424242424242", expMonth: "8", expYear: "2039", cvc: "737", name: "Ada Lovelace" }, Date.now());
  await writeEntry(store, KEYS, "ws_1", {
    id,
    meta: { type: "card", name: "Visa", sites: [], people: ["user_a"], fields: fields.map((field) => ({ name: field.name, perEnv: false, set: ["_"] })), card: summary, createdBy: "user_a", createdAt: 1, updatedAt: 1 },
    secret: { fields },
  });
  const pay = async (on = request(base, door === "app" ? AI : TEX)) =>
    payAllowed(on, { entryId: id, meta: await readMeta(on, KEYS, "ws_1", id), host: HOST, total: TOTAL, asks: door === "text" ? { asked: [] } : null, appOnly: door === "tex app" });
  await pay();
  const [entry] = await listPending(store, user);
  if (door === "text") await rearmForText(store, entry, true);
  return { base, id, askId: entry.record.id, pay, meta: () => readMeta(store, KEYS, "ws_1", id) };
}

/** The person's answer, through the app's own route or Tex's own door: whether it was taken. */
const answers = {
  app: async (store, id, action) => {
    const session = { actorClientId: "context_console", actorUserId: "user_a", workspaceId: "ws_1", workspaceKind: "personal", scope: "private", workspaces: [] };
    const response = await handleApprovals(new Request("https://gateway.example/approvals", { method: "POST", body: JSON.stringify({ id, action }) }), store, session);
    const body = await response.json();
    if (response.status === 404) return false;
    assert.equal(response.status, 200, JSON.stringify(body));
    return action === "deny" ? body.status === "denied" : body.ok === true;
  },
  text: async (store, id, action) => {
    const session = { actorUserId: "user_a", actorClientId: "context_texts", scope: "private", scopes: [], workspaceId: "ws_1" };
    const { structuredContent } = await callTexAction({ name: TEX_ASKS_TOOL, arguments: { action: "settle", id, verdict: action, chat: null } }, store, session);
    if (structuredContent.status === "not_found") return false;
    return action === "deny" ? structuredContent.status === "denied" : structuredContent.status === "approved" && structuredContent.result?.isError !== true;
  },
};

/** Runs `quick` at step number `step` of `slow`; null when `slow` takes fewer steps. */
async function inOrder(base, actor, step, slow, quick) {
  let at = 0;
  let quickTook;
  const held = request(base, actor, async () => {
    at += 1;
    if (at === step) quickTook = await quick(request(base, actor));
  });
  const slowTook = await slow(held);
  return quickTook === undefined ? null : { slowTook, quickTook };
}

const MOST_STEPS = 30;

for (const door of ["app", "text"]) {
  for (const [slow, quick] of [["approve", "approve"], ["deny", "approve"], ["approve", "deny"], ["deny", "deny"]]) {
    test(`settling a question (${door}: ${slow}, ${quick})`, async () => {
      let step = 1;
      for (; step < MOST_STEPS; step += 1) {
        const { base, askId, meta } = await paymentAsked(door);
        const both = await inOrder(base, door === "text" ? TEX : AI, step, (store) => answers[door](store, askId, slow), (store) => answers[door](store, askId, quick));
        if (both === null) break;
        const taken = [both.slowTook && slow, both.quickTook && quick].filter(Boolean);
        assert.equal(taken.length, 1, `held at step ${step}: ${JSON.stringify(both)}`);
        const yeses = (await meta()).pay ?? [];
        assert.deepEqual(yeses.map(({ left }) => left), taken[0] === "approve" ? [FILLS_PER_YES] : [], `held at step ${step}`);
        assert.deepEqual(await listPending(request(base, TEX), user), [], "nothing is left waiting");
      }
      assert.ok(step > 2 && step < MOST_STEPS, "every step was tried");
    });
  }

  test(`a yes covers three fills (${door})`, async () => {
    const { base, askId, pay } = await paymentAsked(door);
    const actor = door === "text" ? TEX : AI;
    const taken = await Promise.all(Array.from({ length: 4 }, () => answers[door](request(base, actor), askId, "approve")));
    assert.equal(taken.filter(Boolean).length, 1);
    const fills = [];
    for (let fill = 0; fill < FILLS_PER_YES + 1; fill += 1) fills.push((await pay()).allowed);
    assert.deepEqual(fills, [true, true, true, false]);
  });
}

/** A held call, and what answering it runs. */
async function callHeld() {
  const base = bucket();
  const record = await createPending(request(base, AI), { name: "send_email", args: { to: ["jo@example.com"] }, actor: AI, widening: { summary: "email Jo" }, workspaceId: "ws_1" });
  let ran = 0;
  const run = async () => {
    ran += 1;
    return { content: [{ type: "text", text: "Sent." }] };
  };
  return { base, record, run, ran: () => ran };
}

test("settling a held call", async () => {
  let step = 1;
  for (; step < MOST_STEPS; step += 1) {
    const { base, record, run, ran } = await callHeld();
    const yes = async (store) => (await settlePending(store, record.id, { ...user, action: "approve", run })).status === "approved";
    if ((await inOrder(base, AI, step, yes, yes)) === null) break;
    assert.equal(ran(), 1, `held at step ${step}`);
  }
  assert.ok(step > 2 && step < MOST_STEPS);
});

/** The earlier way of settling, for compatibility. */
async function previousRelease(store, id, now = Date.now()) {
  const read = await Promise.all(
    (await store.list({ prefix: PENDING_PREFIX })).objects.map(async ({ key }) => {
      const object = await store.get(key);
      return object && { key, etag: object.etag, record: JSON.parse(await object.text()) };
    }),
  );
  const found = read.find((entry) => entry && entry.record.id === id && entry.record.expires_at > now);
  if (!found) return false;
  return (await store.delete(found.key, { onlyIf: { etagMatches: found.etag } })) !== null;
}

test("settling is compatible with the earlier release", async () => {
  const settle = (record, action, run) => async (store) => (await settlePending(store, record.id, { ...user, action, run })).status !== "not_found";
  for (const action of ["approve", "deny"]) {
    for (const newIsSlow of [true, false]) {
      let step = 1;
      for (; step < MOST_STEPS; step += 1) {
        const { base, record, run } = await callHeld();
        const now = settle(record, action, run);
        const before = (store) => previousRelease(store, record.id);
        const both = await inOrder(base, AI, step, newIsSlow ? now : before, newIsSlow ? before : now);
        if (both === null) break;
        assert.equal([both.slowTook, both.quickTook].filter(Boolean).length, 1, `${action}, held at step ${step}: ${JSON.stringify(both)}`);
      }
      assert.ok(step > 2 && step < MOST_STEPS);
    }
  }
});

test("settling when storage stops", async () => {
  const { base, record, run, ran } = await callHeld();
  let claimed = false;
  const stops = request(base, AI, async (op, _key, act) => {
    if (claimed) throw new Error("stopped");
    if (op !== "put") return;
    claimed = true;
    await act();
    throw new Error("stopped");
  });
  await assert.rejects(settlePending(stops, record.id, { ...user, action: "deny" }));
  assert.equal([...base._dump().keys()].filter((key) => key.startsWith(PENDING_PREFIX)).length, 1, "left behind");

  assert.equal(await previousRelease(request(base, AI), record.id), false);
  assert.equal((await waitingAsks(request(base, AI), "user_a")).size, 0);
  assert.equal((await settlePending(request(base, AI), record.id, { ...user, action: "approve", run })).status, "not_found");
  assert.equal(ran(), 0);

  const again = await createPending(request(base, AI), { name: "send_email", args: { to: ["jo@example.com"] }, actor: AI, widening: { summary: "email Jo" }, workspaceId: "ws_1" });
  assert.equal((await settlePending(request(base, AI), again.id, { ...user, action: "approve", run })).status, "approved");
  assert.equal(ran(), 1);
});

test("settling when storage is down", async () => {
  const { base, record, run, ran } = await callHeld();
  const down = request(base, AI, async (op) => {
    if (op === "put") throw new Error("storage down");
  });
  await assert.rejects(settlePending(down, record.id, { ...user, action: "approve", run }));
  assert.equal(ran(), 0);
  assert.equal((await settlePending(request(base, AI), record.id, { ...user, action: "deny" })).status, "denied");
});

test("arming a question that is no longer waiting", async () => {
  for (const action of ["approve", "deny"]) {
    const { base, record, run } = await callHeld();
    const [read] = await listPending(request(base, AI), user);
    await settlePending(request(base, AI), record.id, { ...user, action, run });
    await assert.rejects(rearmForText(request(base, AI), read, true), /no longer waiting/);
    assert.deepEqual(await listPending(request(base, AI), user), []);
  }
});

test("a question's id is kept with its yes until the question would have expired", async () => {
  const { base, askId, pay, meta } = await paymentAsked("app");
  const [{ record }] = await listPending(request(base, AI), user);
  assert.equal(record.id, askId);
  const now = Date.now();
  const grant = (at) => grantPay(request(base, AI), record, { ...user, now: at });
  assert.equal((await grant(now)).ok, true);
  assert.equal((await grant(now)).ok, false);
  for (let fill = 0; fill < FILLS_PER_YES; fill += 1) assert.equal((await pay()).allowed, true);
  assert.equal((await grant(now)).ok, false, "spent");
  assert.deepEqual((await meta()).payAsks, [{ id: askId, until: record.expires_at }]);
  const next = await grantPay(request(base, AI), { ...record, id: "another", expires_at: now + 2 * PAY_ASK_TTL_MS }, { ...user, now: record.expires_at + 1 });
  assert.equal(next.ok, true);
  assert.deepEqual((await meta()).payAsks.map(({ id }) => id), ["another"]);
  assert.equal(record.kind, VAULT_PAY);
});

test("settling a held email, through the gateway", async () => {
  let step = 1;
  for (; step < MOST_STEPS; step += 1) {
    const { env, controlPlane, restore } = await createEgressWorld();
    const storage = globalThis.fetch;
    try {
      controlPlane.flags.emailSender = "ada@gmail.example";
      const app = async (method, body) => {
        const { ctx, settle } = createWorkerCtx();
        const headers = { Authorization: `Bearer ${TOKEN_CONSOLE}`, "Content-Type": "application/json" };
        const response = await worker.fetch(new Request("https://mcp.context.test/approvals", { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }), env, ctx);
        const read = { status: response.status, body: await response.json() };
        await settle();
        return read;
      };
      await call(env, TOKEN_CHECKIN, "send_email", { to: ["jo@example.com"], subject: "Thursday", body: "Hi Jo" });
      const [{ id }] = (await app("GET")).body.approvals;
      const sent = () => controlPlane.emailCalls.filter((entry) => entry.check !== true).length;
      const yes = async () => (await app("POST", { id, action: "approve" })).status;
      let at = 0;
      let second;
      globalThis.fetch = async (input, init) => {
        if (second === undefined && decodeURIComponent(String(input?.url ?? input)).includes(`-${id}.json`) && (at += 1) === step) {
          second = null;
          second = await yes();
        }
        return await storage(input, init);
      };
      const first = await yes();
      globalThis.fetch = storage;
      if (second === undefined) break;
      assert.equal(sent(), 1, `step ${step}`);
      assert.deepEqual([first, second].sort(), [200, 404], `step ${step}`);
    } finally {
      globalThis.fetch = storage;
      restore();
    }
  }
  assert.ok(step > 2 && step < MOST_STEPS, `${step} steps`);
});

for (const [slow, quick] of [["approve", "approve"], ["approve", "deny"], ["deny", "approve"]]) {
  test(`settling Tex's question in the app (${slow}, ${quick})`, async () => {
    let step = 1;
    for (; step < MOST_STEPS; step += 1) {
      const asked = await paymentAsked("tex app");
      const took = await inOrder(asked.base, TEX, step, (store) => answers.app(store, asked.askId, slow), (store) => answers.app(store, asked.askId, quick));
      if (took === null) break;
      assert.equal(Number(took.slowTook) + Number(took.quickTook), 1, `step ${step}`);
    }
    assert.ok(step > 3 && step < MOST_STEPS, "every step was tried");
  });
}

for (const action of ["approve", "deny"]) {
  test(`settling a question that moves to a text (${action})`, async () => {
    let texted = 0;
    let step = 1;
    for (; step < MOST_STEPS; step += 1) {
      const asked = await paymentAsked("tex app");
      const took = await inOrder(asked.base, TEX, step, (store) => answers.app(store, asked.askId, action), async (store) => {
        const [entry] = await listPending(store, user);
        if (!entry) return false;
        return await rearmForText(store, entry, true).then(() => true, () => false);
      });
      if (took === null) break;
      const byText = await answers.text(request(asked.base, TEX), asked.askId, "approve");
      assert.equal(took.slowTook, !took.quickTook, `step ${step}: the app's answer counts only when the question was never texted`);
      assert.equal(byText, took.quickTook, `step ${step}: the text's answer counts only when it was`);
      if (took.quickTook) texted += 1;
    }
    assert.ok(texted > 0 && step < MOST_STEPS, "it was texted ahead of an answer at least once, and every step was tried");
  });
}
