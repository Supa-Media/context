// Temporary, for SUPA-465's "Ran for real" run; removed before merge. No real secret, account or service is used:
// the gateway's own runner gate, control-plane client and session resolve run over real HTTP against a stand-in
// control plane on this machine, and the real runner object takes the gate's answers.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { register } from "node:module";
const STUB = "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }";
register(`data:text/javascript,${encodeURIComponent(`export async function resolve(s, c, next) {
  if (s === "cloudflare:workers") return { url: "data:text/javascript," + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(s, c);
}`)}`);
const { serveRunnerGate } = await import("../apps/mcp/src/botRunner/gate.js");
const { BotRunner } = await import("../infra/bot-runner/src/runner.js");

let script = {};
let seen = [];
const server = createServer((request, response) => {
  seen.push(request.url);
  const next = script[request.url]?.shift() ?? script[request.url]?.last ?? [404, {}];
  response.writeHead(next[0], { "content-type": "application/json" }).end(JSON.stringify(next[1]));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const env = { CONTEXT_BOT_RUNNER: "on", CONTROL_PLANE_URL: `http://127.0.0.1:${server.address().port}`, GATEWAY_SECRET: "stand-in" };
const always = (...answer) => Object.assign([], { last: answer });
const then = (first, rest) => Object.assign([first], { last: rest });
const grant = { grant: { accessToken: `cat_${"a".repeat(64)}`, grantId: "g", expiresAt: Date.now() + 60000 } };

function runner() {
  const data = new Map();
  const skips = [];
  const alerts = [];
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => { for (const [k, v] of typeof key === "object" ? Object.entries(key) : [[key, value]]) data.set(k, structuredClone(v)); },
    delete: async (key) => data.delete(key),
    getAlarm: async () => null,
    setAlarm: async () => undefined,
  };
  const waits = [];
  const ctx = { storage, container: { running: false, destroy: async () => undefined }, waitUntil: (p) => waits.push(p), blockConcurrencyWhile: (work) => work() };
  const fetch = async (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/runner/alert") { alerts.push((await request.json()).why); return Response.json({ ok: true }); }
    if (path !== "/runner/start") return Response.json({ ok: true });
    const answer = await serveRunnerGate(request, env);
    skips.push((await answer.clone().json()).skip);
    return answer;
  };
  return { object: new BotRunner(ctx, { GATEWAY: { fetch } }), data, skips, alerts, settle: async () => { while (waits.length) await waits.shift(); } };
}

const cases = [
  ["grant answers 503 every time", { "/gateway/bots/run-grant": always(503, { error: "connection_not_kept" }) }, "workspace busy", 3, []],
  ["grant answers 503 once, then refuses", { "/gateway/bots/run-grant": then([503, {}], [200, { grant: null }]) }, "no grant", 2, ["no access"]],
  ["session resolve answers 503", { "/gateway/bots/run-grant": always(200, grant), "/gateway/session": always(503, {}), "/gateway/bots/run-end": always(200, { status: "ended" }) }, "workspace busy", 1, []],
];
for (const [name, answers, skip, mints, alerts] of cases) {
  script = answers;
  seen = [];
  const bot = runner();
  await bot.object.deliver({ workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger", item: { type: "routine", note: "areas/finance/routines/weekly.md" }, urgent: false });
  await bot.object.alarm();
  await bot.settle();
  const got = { skip: bot.skips[0], mints: seen.filter((url) => url.endsWith("/run-grant")).length, alerts: bot.alerts, queued: bot.data.get("queue")?.length ?? 0 };
  console.log(name, JSON.stringify(got), JSON.stringify([...new Set(seen)]));
  assert.equal(got.skip, skip);
  assert.equal(got.mints, mints);
  assert.deepEqual(got.alerts, alerts);
  if (skip === "workspace busy") assert.equal(got.queued, 1);
}
server.close();
console.log("all cases behaved");
