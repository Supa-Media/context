/**
 * The runner names its run's own grants when the run ends (`src/refresh.js` `grantsOf`, `src/runner.js` `endRun`):
 * the start's and each refresh's, by the hash the gateway gave them, so another run of the same bot keeps its own
 * (SUPA-367). Fake values only.
 *
 * Sabotage, confirmed: dropping the refresh's `mark({ grants })` fails the refresh test; dropping `grants` from
 * `endRun` fails both of its tests.
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
const STUB = "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }";
const HOOKS = `export async function resolve(specifier, context, next) {
  if (specifier === "cloudflare:workers") return { url: "data:text/javascript," + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(HOOKS)}`);
const { BotRunner } = await import("../src/runner.js");
const { grantsOf } = await import("../src/refresh.js");
const WHO = { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" };
const [A, B, C] = ["a", "b", "c"].map((each) => each.repeat(64));

function fake({ start = () => ({ ok: true }) } = {}) {
  const data = new Map([["who", WHO]]);
  const calls = [];
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => {
      for (const [k, v] of typeof key === "object" ? Object.entries(key) : [[key, value]]) data.set(k, structuredClone(v));
    },
    delete: async (key) => data.delete(key),
    setAlarm: async () => undefined,
  };
  const container = { running: false, interceptOutboundHttps: () => undefined, start: () => { throw new Error("no capacity"); }, destroy: async () => undefined };
  const ctx = { storage, container, exports: { InjectSecrets: ({ props }) => ({ props }) }, waitUntil: () => undefined, blockConcurrencyWhile: (work) => work() };
  const fetch = async (request) => {
    const path = new URL(request.url).pathname;
    calls.push({ path, body: await request.json() });
    return new Response(JSON.stringify(path === "/runner/start" ? start() : { ok: true }));
  };
  return { runner: new BotRunner(ctx, { GATEWAY: { fetch } }), data, container, ends: () => calls.filter((each) => each.path === "/runner/end").map((each) => each.body.grants) };
}

const answer = (grant, model = "test") => ({ run: { grant, harness: "claude-code", model, env: {}, secrets: [{ host: "mcp.context.lc", header: "Authorization", value: "Bearer fake-grant-2" }], environment: null } });

test("a run's end names its start's grant and each refresh's, one it did not swap in included", async () => {
  const answers = [answer(B), answer(C, "another-model"), { skip: "not bound" }];
  const bot = fake({ start: () => answers.shift() });
  bot.container.running = true;
  bot.data.set("run", { startedAt: 1, secretsAt: 1, harness: "claude-code", model: "test", injectHosts: ["mcp.context.lc"], grants: [A] });
  for (let i = 0; i < 3; i += 1) await bot.runner.refreshCredentials(bot.data.get("run"));
  assert.deepEqual(bot.data.get("run").grants, [A, B, C]);
  await bot.runner.endRun(WHO, { run: bot.data.get("run") });
  assert.deepEqual(bot.ends(), [[A, B, C]]);
});

test("a run that could not start ends the grant it was handed, and no other", async () => {
  const bot = fake({ start: () => ({ run: { ...answer(A).run, limitUsd: 10, mcpUrl: "https://mcp.context.lc/mcp" } }) });
  await bot.runner.startRun(WHO, [{ type: "mail", id: "1" }]);
  assert.deepEqual(bot.ends(), [[A]]);
});

test("a run from before this, or a gateway that names no grant, ends as it did: naming none", async () => {
  const bot = fake();
  await bot.runner.endRun(WHO, { run: { startedAt: 1 } });
  await bot.runner.endRun(WHO);
  assert.deepEqual(bot.ends(), [undefined, undefined]);
  assert.deepEqual(grantsOf({ grants: Array.from({ length: 12 }, (_, i) => String(i)) }, answer("last")).length, 8);
});
