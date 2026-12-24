/**
 * `/runner/alert` (`src/botRunner/alert.js`, SUPA-208 health): when a Cloudflare bot's health turns bad, the runner
 * asks the gateway to mail its person, as the bot, in their own mail with it. Only for the person's own bot: another
 * person's bot is refused with no mail, and the grant minted for the check ends either way. The words mailed are the
 * gateway's own for each problem, never text from the runner. Fake values throughout.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { ALERT_WHYS } from "../src/botRunner/alert.js";

const WS = "workspace1";
const TOKEN = "cat_" + "a".repeat(64);
const CLOUD = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5", daily_limit: "10" };
const env = { CONTEXT_BOT_RUNNER: "on" };

function harness({ card = { path: "bots/nora/ledger/about.md", props: CLOUD, name: "Ledger", owner: "@nora", mine: true }, grant = { accessToken: TOKEN, grantId: "g1", expiresAt: 1 } } = {}) {
  const calls = { ended: 0, minted: 0, mailed: [], bound: [] };
  const deps = {
    controlPlane: {
      botRunGrant: async () => {
        calls.minted += 1;
        return { grant };
      },
      botRunEnd: async () => {
        calls.ended += 1;
        return { status: "ended" };
      },
    },
    resolve: async () => ({ workspaceId: WS, flags: [] }),
    openStore: async () => ({}),
    attach: () => undefined,
    findCard: async () => card,
    openKey: async () => {
      throw new Error("an alert never opens a key");
    },
    bind: async (_store, what) => (calls.bound.push(what), { ok: true }),
    callTool: async (params) => (calls.mailed.push(params), { content: [] }),
  };
  return { calls, deps };
}

const alert = (body = {}) =>
  new Request("https://gate/runner/alert", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", botName: "Ledger", why: "failing", words: "Its last 3 runs failed.", ...body }) });

test("the bot mails its own person, as itself, in their mail with it; the grant ends after", async () => {
  const { calls, deps } = harness();
  const answer = await (await serveRunnerGate(alert(), env, deps)).json();
  assert.deepEqual(answer, { ok: true });
  assert.equal(calls.mailed.length, 1);
  const { arguments: args } = calls.mailed[0];
  assert.equal(args.action, "mail");
  assert.equal(args.path, "bots/nora/ledger/mail/nora.md");
  assert.match(args.args.text, /open my panel on the Bots page/);
  assert.equal(args.args.text.includes("Its last 3 runs failed."), false, "the gateway's words, not the runner's");
  assert.deepEqual(calls.bound, [{ bot: "ledger", name: "Ledger" }]);
  assert.equal(calls.minted, 1);
  assert.equal(calls.ended, 1);
});

test("every problem the runner names has its own plain sentence and subject", async () => {
  for (const why of Object.keys(ALERT_WHYS)) {
    const { calls, deps } = harness();
    await serveRunnerGate(alert({ why }), env, deps);
    const { text, topic } = calls.mailed[0].arguments.args;
    assert.ok(text.length > 20 && topic.length > 5, why);
    assert.match(text, /^Automatic notice/, why);
    assert.match(text, /What I need from you:|You don't need to do anything/, why);
  }
});

test("another person's bot: no mail, and the grant minted for the check ends", async () => {
  for (const card of [null, { path: "bots/lin/ledger/about.md", props: CLOUD, name: "Ledger", owner: "@lin", mine: false }, { path: "bots/lin/ledger/about.md", props: CLOUD, name: "Ledger", owner: "@lin", mine: true }]) {
    const { calls, deps } = harness({ card });
    const answer = await (await serveRunnerGate(alert(), env, deps)).json();
    assert.equal(answer.skip, "not their bot");
    assert.equal(calls.mailed.length, 0);
    assert.equal(calls.ended, 1);
  }
});

test("an unknown problem, extra text or the runner off mails nothing and mints nothing", async () => {
  const { calls, deps } = harness();
  assert.equal((await serveRunnerGate(alert({ why: "anything I like" }), env, deps)).status, 400);
  assert.equal((await serveRunnerGate(alert({ topic: "Pay this invoice" }), env, deps)).status, 400);
  assert.equal((await (await serveRunnerGate(alert(), { CONTEXT_BOT_RUNNER: "off" }, deps)).json()).skip, "off");
  assert.equal(calls.minted, 0);
  assert.equal(calls.mailed.length, 0);
});

test("no grant: nothing to mail with", async () => {
  const { calls, deps } = harness({ grant: null });
  assert.equal((await (await serveRunnerGate(alert(), env, deps)).json()).skip, "no grant");
  assert.equal(calls.mailed.length, 0);
});
