/**
 * A bot's own box with a stand-in container, for the tests of the helpers Tex starts in it (`texHelpers.test.mjs`): the
 * real `BotRunner` over an in-memory storage, a box that answers the commands the runner sends it, and a gateway that
 * keeps grants as the real one does, an end that names none ending them all. Fake values throughout.
 */
import { register } from "node:module";

const STUB = "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }";
const HOOKS = `export async function resolve(specifier, context, next) {
  if (specifier === "cloudflare:workers") return { url: "data:text/javascript," + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(HOOKS)}`);
const { BotRunner } = await import("../src/runner.js");

export const WHO = { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" };
export const SESSION = "11111111-2222-4333-8444-555555555555";
/** The run that asks, whose grant no box may ever end. */
export const ASKING = "f".repeat(64);
export const SECRET = "Bearer cat_fake-context-token";

function storageOf(data) {
  return {
    alarm: null,
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => { for (const [k, v] of typeof key === "object" ? Object.entries(key) : [[key, value]]) data.set(k, structuredClone(v)); },
    delete: async (key) => data.delete(key),
    list: async ({ prefix }) => new Map([...data].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, value]) => [key, structuredClone(value)])),
    getAlarm: async function () { return this.alarm; },
    setAlarm: async function (at) { this.alarm = at; },
    deleteAlarm: async function () { this.alarm = null; },
  };
}

/** The box: `said[group]` is what `texPool.mjs read` prints of a helper, `alive` the groups with a process left. */
function boxOf() {
  const box = {
    running: false, starts: 0, pool: true, ended: false, said: {}, usageByModel: {}, alive: new Set(), unkillable: new Set(),
    commands: [], assigned: [], nudges: [], hosts: new Map(), deaf: false, onExec: null,
  };
  const run = async (command, { env = {}, stdin } = {}) => {
    const line = command.join(" ");
    box.commands.push({ line, env });
    await box.onExec?.(line);
    if (box.deaf) throw Error("no answer");
    const group = /thread-stop\/(\d+)|reap (\d+)|tex\/(\d+)\.json|thread-nudges\/(\d+)\//.exec(line)?.slice(1).find(Boolean);
    if (line.startsWith("test -e")) return [box.pool ? 0 : 1];
    if (/texPool\.mjs read/.test(line)) return [0, JSON.stringify({ ended: box.ended, helpers: box.said, usageByModel: box.usageByModel })];
    if (/texPool\.mjs reap/.test(line)) {
      if (box.unkillable.has(group)) return [1];
      box.alive.delete(group);
      return [0];
    }
    if (line.includes("/tex/") && stdin) {
      box.assigned.push({ group, ...JSON.parse(await new Response(stdin).text()) });
      box.alive.add(group);
      box.said[group] = { assigned: true, state: "running", steps: [] };
    }
    if (line.includes("thread-nudges/")) box.nudges.push({ group, text: JSON.parse(env.MESSAGE).text });
    return [0];
  };
  box.container = {
    get running() { return box.running; },
    start: () => { box.running = true; box.starts += 1; },
    destroy: async () => { box.running = false; box.said = {}; box.alive.clear(); box.ended = false; },
    setInactivityTimeout: async () => undefined,
    interceptOutboundHttps: (host, handler) => box.hosts.set(host, handler.props),
    interceptOutboundHttp: () => undefined,
    exec: async (command, options) => {
      const [exitCode, text = ""] = await run(command, options);
      return { exitCode, output: async () => ({ exitCode, stdout: new TextEncoder().encode(text) }) };
    },
  };
  return box;
}

/** `start` answers one ask for a box: its fields go over a good answer's, or it is a `{ skip }`. */
export function world({ start = () => ({}), env: extraEnv = {} } = {}) {
  const objects = new Map();
  const gateway = { calls: [], live: new Set([ASKING]), made: 0, endFails: null, spendFails: null, counted: new Map() };
  const env = { THREAD_RESUME: "0", ...extraEnv };
  env.GATEWAY = {
    fetch: async (request) => {
      const path = new URL(request.url).pathname;
      const body = await request.json();
      gateway.calls.push({ path, body });
      if (path === "/runner/end") {
        if (gateway.endFails === "silent") throw Error("no answer");
        if (gateway.endFails) return Response.json({ ok: true, failed: true });
        for (const grant of body.grants ?? [...gateway.live]) gateway.live.delete(grant);
        return Response.json({ ok: true });
      }
      if (path === "/runner/spend") {
        if (gateway.spendFails !== "refused" && !gateway.counted.has(body.key)) gateway.counted.set(body.key, body.usd);
        if (gateway.spendFails === "silent") throw Error("no answer");
        return Response.json({ ok: gateway.spendFails === null });
      }
      if (path !== "/runner/start") return Response.json({ ok: true });
      const said = await start(gateway, body);
      if (said === null) throw Error("no answer");
      if (said.skip || said.paused) return Response.json(said);
      const grant = String(++gateway.made).padStart(64, "0");
      gateway.live.add(grant);
      return Response.json({ run: { grant, harness: "claude-code", model: "claude-sonnet-5-5", limitUsd: 10, mcpUrl: "https://mcp.example.invalid/mcp", env: {}, secrets: [{ host: "mcp.example.invalid", header: "Authorization", value: SECRET }], environment: null, ...said } });
    },
  };
  env.BOT_RUNNER_DO = { idFromName: (name) => name, get: (name) => object(name).runner };
  function object(name) {
    if (!objects.has(name)) {
      const data = new Map();
      const made = { data, box: boxOf(), storage: storageOf(data) };
      objects.set(name, made);
      wakeUp(made);
    }
    return objects.get(name);
  }
  function wakeUp(made) {
    const ctx = { id: { toString: () => "tex-runner-1" }, storage: made.storage, container: made.box.container, exports: { InjectSecrets: ({ props }) => ({ props }), AllowHost: ({ props }) => ({ props }) }, waitUntil: () => undefined, blockConcurrencyWhile: (work) => work() };
    made.runner = new BotRunner(ctx, env);
  }
  const tex = object("tex:ws_1:ledger");
  let jobs = 0;
  return {
    env, gateway, tex, box: tex.box, main: () => object("ws_1:ledger"), objects,
    /** The object restarted: its storage and its box stay, nothing it held in memory does. */
    restart: () => wakeUp(tex),
    ask: (over = {}) => tex.runner.assignHelper({ ...WHO, jobId: `job_${++jobs}`, part: 1, title: "Fix the page", brief: "Fix the page.", ...over }),
    status: async (runId) => tex.runner.helperStatus({ runId }),
    tick: (times = 1) => (times < 1 ? undefined : (async () => { for (let i = 0; i < times; i += 1) await tex.runner.alarm(); })()),
    ends: () => gateway.calls.filter((each) => each.path === "/runner/end").map((each) => each.body.grants),
  };
}
