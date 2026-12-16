import assert from "node:assert/strict";
import { saveAccount, accounts, updateAccount } from "../src/botRunner/agyVault.js";
import { runnerCard } from "../src/botRunner/cards.js";
import { advance, fallbackRun } from "../src/botRunner/fallbacks.js";

export async function checkFallbacks(manualWorld) {
  const { store, session, call } = await manualWorld();
  session.scope = "team";
  store.encryptionKey = { current: "k1", keys: { k1: Buffer.alloc(32, 5).toString("base64") } };
  const bot = "ledger";
  const card = await runnerCard(store, bot);
  const ask = async (op, data = {}) => {
    const reply = await call({ op, bot, ...data });
    assert.equal(reply.isError, undefined, reply.content[0].text);
    return JSON.parse(reply.content[0].text);
  };
  const model = "fixture-model";
  const profile = { data: "profile-fixture", models: [{ id: model, label: "Fixture" }], quota: [] };
  store.env.BOT_RUNNER.fetch = async () => Response.json({ state: "connected", ...profile });
  const add = async () => {
    const accountRef = await saveAccount(store, bot, "fixture-key", profile, crypto.randomUUID());
    const { testId, revision } = await ask("test", { harness: "antigravity", model, accountRef });
    const plan = await ask("fallback-add", { testId, revision });
    return { accountRef, testId, plan };
  };
  const a = await add();
  const b = await add();
  const c = await add();
  const order = await ask("fallback-up", { testId: c.testId, revision: c.plan.revision });
  assert.deepEqual(
    order.fallbacks.map((x) => x.testId),
    [a.testId, c.testId, b.testId],
  );
  assert.equal(await advance(store, bot, card, c.plan.revision), false);
  assert.equal(await advance(store, bot, card, order.revision), true);
  assert.equal(await advance(store, bot, card, order.revision), false);
  const first = await fallbackRun(store, bot, card);
  assert.equal(first.row.ref, a.accountRef);
  const revoked = (await accounts(store, bot)).find((x) => x.meta.antigravity.ref === c.accountRef);
  assert.ok(await updateAccount(store, revoked, null, {}));
  assert.equal(await advance(store, bot, card, first.revision), true);
  const last = await fallbackRun(store, bot, card);
  assert.equal(last.row.ref, b.accountRef);
  assert.equal(last.revision, null);
  const { revision } = await ask("fallback-list");
  assert.equal(await advance(store, bot, card, revision), false);
  const reset = await ask("fallback-reset", { revision });
  assert.equal(reset.selected, null);
  assert.equal(reset.fallbacks.length, 3);
  assert.equal((await fallbackRun(store, bot, card)).row, undefined);
}

export async function checkClaudeLogin(manualWorld) {
  const { store, session, call } = await manualWorld();
  const { handleBotRun } = await import("../src/botRunner/appRoute.js");
  const { saveCredential, credentialFacts, openCredential } = await import("../src/botRunner/credential.js");
  store.encryptionKey = { current: "k1", keys: { k1: Buffer.alloc(32, 5).toString("base64") } };
  const bot = "ledger";
  const primary = "p".repeat(40),
    second = "s".repeat(40);
  await saveCredential(store, { bot, secret: primary, billing: "subscription" });
  const facts = async () => (await credentialFacts(store, bot)).claude;
  const ask = {
    bot,
    op: "claude-add",
    code: "code-fixture",
    loginId: "example123",
    revision: (await facts()).revision,
  };
  const connect = async () =>
    handleBotRun(
      new Request("https://app.example.com/app/bots/run", {
        method: "POST",
        body: JSON.stringify(ask),
      }),
      store,
      { ...session, actorClientId: "context_console" },
      store.env,
    );
  let works = false;
  const probes = [];
  store.env.BOT_RUNNER.fetch = async (url, { body }) => {
    if (url.endsWith("/login/finish")) return Response.json({ token: second });
    if (url.endsWith("/probe")) probes.push(JSON.parse(body));
    return Response.json({ ok: works });
  };
  assert.equal((await call(ask)).isError, true);
  assert.equal(probes.length, 0);
  assert.equal((await connect()).status, 409);
  assert.equal((await facts()).hasBackup, false);
  works = true;
  const reply = await connect();
  assert.equal(reply.status, 200);
  assert.deepEqual(await reply.json(), { ok: true });
  assert.equal(probes[1].secret.value, "Bearer " + second);
  assert.equal((await facts()).hasBackup, true);
  assert.equal((await openCredential(store, bot)).token, primary);
}
