/**
 * A running bot whose sign-in could not be renewed, through the runner's own Durable Object (`src/refresh.js`): Forge,
 * 2026-12-24, was locked out of its mail for 45 minutes by one refused renewal. Fake values only.
 *
 * Sabotage, confirmed: every wait set to a minute, or the once-a-day check dropped from `tellCutOff`, fails this test.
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
const { refreshDue } = await import("../src/refresh.js");
const WHO = { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" };

function fake({ start }) {
  const data = new Map();
  const calls = [];
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => void data.set(key, structuredClone(value)),
  };
  const container = { running: true, interceptOutboundHttps: () => undefined, setInactivityTimeout: async () => undefined };
  const ctx = { storage, container, exports: { InjectSecrets: ({ props }) => ({ props }) }, waitUntil: () => undefined, blockConcurrencyWhile: (work) => work() };
  const fetch = async (request) => {
    const path = new URL(request.url).pathname;
    const body = await request.json();
    calls.push({ path, body });
    return new Response(JSON.stringify(path === "/runner/start" ? start(body) : { ok: true }));
  };
  return { runner: new BotRunner(ctx, { GATEWAY: { fetch } }), data, calls, alerts: () => calls.filter((each) => each.path === "/runner/alert") };
}

test("a running bot cut off from Context tries again a set number of times, tells its person once, and starts over when it is let in", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-24T15:00:00Z") });
  let answer = { skip: "not bound" };
  const bot = fake({ start: () => answer });
  const startedAt = Date.now();
  bot.data.set("who", WHO);
  bot.data.set("state", "running");
  bot.data.set("run", { startedAt, secretsAt: startedAt, harness: "claude-code", model: "test", injectHosts: ["mcp.context.lc"] });
  const starts = () => bot.calls.filter((each) => each.path === "/runner/start").length;
  // The poll loop's own question, asked once a minute.
  const minutes = async (count) => {
    for (let i = 0; i < count; i += 1) {
      t.mock.timers.tick(60_000);
      if (refreshDue(bot.data.get("run"))) await bot.runner.refreshCredentials(bot.data.get("run"));
    }
  };
  await minutes(50);
  assert.deepEqual([starts(), bot.alerts().length], [1, 0]);
  await minutes(29);
  assert.deepEqual([starts(), bot.alerts().length], [5, 0], "still trying");
  await minutes(1);
  assert.deepEqual([starts(), bot.alerts().map((each) => each.body.why)], [6, ["cut off"]]);
  await minutes(49);
  assert.equal(starts(), 6, "then only at the usual time");
  await minutes(200);
  assert.equal(bot.alerts().length, 1, "told once");
  assert.ok(bot.data.get("run").refreshTries > 6);
  answer = { run: { harness: "claude-code", model: "test", env: {}, secrets: [{ host: "mcp.context.lc", header: "Authorization", value: "Bearer fake-grant-2" }], environment: null } };
  await minutes(50);
  assert.equal(bot.data.get("run").refreshTries, 0, "let in again");
  answer = { skip: "paused" };
  await minutes(50);
  assert.equal(bot.data.get("run").refreshTries, 0, "a decided refusal is not tried again");
});
