/**
 * A run's credentials are refreshed while it goes on (`src/refresh.js`): Workhorse, 2026-12-18, lost GitHub and
 * Context at about 70 minutes into two-hour runs. Fake values only.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";

import { boxOf } from "../src/box.js";
import { REFRESH_MS, REFRESH_RETRY_MS, gaveUp, refreshDue, refreshFailed, refreshedInjects, registerInjects, swapInjects } from "../src/refresh.js";

const STUB = "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }";
const HOOKS = `export async function resolve(specifier, context, next) {
  if (specifier === "cloudflare:workers") return { url: "data:text/javascript," + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(HOOKS)}`);
const { BotRunner } = await import("../src/runner.js");

const run = { harness: "claude-code", model: "claude-sonnet-5-5", startedAt: 1_000, injectHosts: ["api.anthropic.com", "mcp.context.lc", "api.github.com"] };
const answer = (extra = {}) => ({
  run: {
    harness: "claude-code", model: "claude-sonnet-5-5", env: {},
    secrets: [
      { host: "api.anthropic.com", header: "Authorization", value: "Bearer fake-model-2" },
      { host: "mcp.context.lc", header: "Authorization", value: "Bearer fake-grant-2" },
      { host: "api.github.com", header: "Authorization", value: "Bearer fake-gh-2" },
      { host: "evil.example", header: "Authorization", value: "Bearer fake-new-host" },
    ],
    environment: null,
    ...extra,
  },
});

test("refresh: due once REFRESH_MS has passed since the last swap, well inside both one-hour lifetimes", () => {
  assert.ok(REFRESH_MS <= 60 * 60 * 1000 - 10 * 60 * 1000 && REFRESH_MS >= 45 * 60 * 1000);
  assert.equal(refreshDue(run, 1_000 + REFRESH_MS - 1), false);
  assert.equal(refreshDue(run, 1_000 + REFRESH_MS), true);
  assert.equal(refreshDue({ ...run, secretsAt: 1_000 + REFRESH_MS }, 1_000 + REFRESH_MS + 1), false);
  assert.equal(refreshDue({}, Date.now()), false);
  // A run with no recorded hosts (started before refreshes existed) is never asked for: asking ends its own grant.
  assert.equal(refreshDue({ ...run, injectHosts: undefined }, 1_000 + 3 * REFRESH_MS), false);
  assert.equal(refreshDue({ ...run, injectHosts: [] }, 1_000 + 3 * REFRESH_MS), false);
});

test("refresh: only the hosts the run already injects are replaced, and never a new one", () => {
  const injects = refreshedInjects(run, answer());
  assert.deepEqual(injects.map((each) => each.host).sort(), ["api.anthropic.com", "api.github.com", "mcp.context.lc"]);
  assert.ok(injects.every((each) => each.kind === "inject"));
  assert.ok(!JSON.stringify(injects).includes("fake-new-host"));
});

test("refresh: a skip, no answer or another harness changes nothing", () => {
  assert.deepEqual(refreshedInjects(run, null), []);
  assert.deepEqual(refreshedInjects(run, { skip: "limit", paused: true }), []);
  assert.deepEqual(refreshedInjects(run, answer({ harness: "codex" })), []);
  assert.deepEqual(refreshedInjects({ ...run, injectHosts: [] }, answer()), []);
});

test("refresh: a card moved to another model mid-run still renews the running harness's sign-in", () => {
  const injects = refreshedInjects(run, answer({ model: "claude-opus-5-5" }));
  assert.deepEqual(injects.map((each) => each.host).sort(), ["api.anthropic.com", "api.github.com", "mcp.context.lc"]);
});

test("refresh: registering again replaces each host's handler with the fresh props", () => {
  const calls = [];
  const container = { interceptOutboundHttps: (host, handler) => calls.push([host, handler.props.value]), interceptOutboundHttp: () => assert.fail("no http") };
  const exports = { InjectSecrets: ({ props }) => ({ props }) };
  assert.equal(registerInjects(boxOf({ container, exports }), refreshedInjects(run, answer())), 3);
  assert.deepEqual(calls.map(([host]) => host).sort(), ["api.anthropic.com", "api.github.com", "mcp.context.lc"]);
  assert.ok(calls.every(([, value]) => value.endsWith("-2")));
});

test("refresh: the runner keeps host names only, asks without mailing, and logs no secret", () => {
  const source = readFileSync(new URL("../src/runner.js", import.meta.url), "utf8");
  assert.match(source, /injectHosts: \[\.\.\.new Set\(plan\.intercepts\.filter\(\(each\) => each\.kind === "inject"\)\.map\(\(each\) => each\.host\)\)\]/);
  const method = source.slice(source.indexOf("  async refreshCredentials(run) {"), source.indexOf("  /** The run's grant ends"));
  assert.match(method, /pausedMailed: true/);
  assert.match(method, /log\(\{ event: "credentials_refresh", \.\.\.swap,/);
  assert.ok(method.indexOf("secretsAt: Date.now(), refreshTries: tries") < method.indexOf("this.gateway("), "marked before asking");
  assert.doesNotMatch(method, /log\([^)]*(secrets|value|answer\.run)/);
  assert.match(source, /if \(refreshDue\(run\)\) await this\.refreshCredentials\(run\)\.catch/);
});

test("refresh: a container that refuses the swap is reported by error name, and a stopped one is left alone", () => {
  const exports = { InjectSecrets: ({ props }) => ({ props }) };
  const refusing = { running: true, interceptOutboundHttps: () => { throw new TypeError("not after start"); } };
  assert.deepEqual(swapInjects(boxOf({ container: refusing, exports }), refreshedInjects(run, answer())), { swapped: 0, failed: "TypeError" });
  assert.deepEqual(swapInjects(boxOf({ container: { running: false }, exports }), refreshedInjects(run, answer())), { swapped: 0, failed: null });
});

test("refresh: a failed one is tried again in 1, 2, 4, 8 and 15 minutes, then only at the usual time", () => {
  const after = (tries, minutes) => refreshDue({ ...run, secretsAt: 1_000, refreshTries: tries }, 1_000 + minutes * 60_000);
  for (const [i, minutes] of [1, 2, 4, 8, 15].entries()) assert.deepEqual([after(i + 1, minutes - 0.01), after(i + 1, minutes)], [false, true], `try ${i + 2}`);
  assert.equal(gaveUp(REFRESH_RETRY_MS.length), false);
  assert.equal(gaveUp(REFRESH_RETRY_MS.length + 1), true);
  assert.equal(after(6, 49), false, "a sign-in that is really broken can't loop");
  assert.equal(after(6, 50), true);
  assert.equal(after(0, 49), false, "a refresh that worked waits the whole time");
});

test("refresh: what may pass is tried again; a decided refusal is not", () => {
  const none = { swapped: 0, failed: null };
  for (const each of [null, { skip: "not bound" }, { skip: "no grant" }, { skip: "repository unavailable" }, { skip: "workspace busy" }, { skip: "models unread" }, { skip: "no environment" }, answer()]) assert.equal(refreshFailed(each, none), true, JSON.stringify(each?.skip));
  for (const skip of ["limit", "paused", "off", "flag off", "self-hosted", "not found"]) assert.equal(refreshFailed({ skip }, none), false, skip);
  assert.equal(refreshFailed(answer(), { swapped: 3, failed: null }), false);
});

test("refresh: a swapped GitHub inject keeps the runner routing props", () => {
  const routes = [];
  const container = { running: true, interceptOutboundHttps: (host, handler) => routes.push({ host, props: handler.props }), interceptOutboundHttp: () => assert.fail("no http") };
  const exports = { InjectSecrets: ({ props }) => ({ props }) };
  const github = { runnerKey: "runner-1", runKey: "gen-1", cacheEnabled: true, reserveMode: "log" };
  const throughRegister = refreshedInjects(run, answer());
  assert.equal(registerInjects(boxOf({ container, exports }), throughRegister, github), 3);
  const gh = routes.find((each) => each.host === "api.github.com");
  assert.deepEqual(
    { host: gh.props.host, header: gh.props.header, value: gh.props.value, runnerKey: gh.props.runnerKey, runKey: gh.props.runKey, cacheEnabled: gh.props.cacheEnabled, reserveMode: gh.props.reserveMode },
    { host: "api.github.com", header: "Authorization", value: "Bearer fake-gh-2", ...github },
  );
  assert.equal(routes.find((each) => each.host === "api.anthropic.com").props.runnerKey, undefined, "only GitHub hosts carry routing props");
  routes.length = 0;
  registerInjects(boxOf({ container, exports }), refreshedInjects(run, answer(), null, github));
  assert.deepEqual(routes.find((each) => each.host === "api.github.com").props, gh.props);
});

test("refresh: through the runner's own refreshCredentials the api.github.com inject keeps its routing props", async () => {
  const data = new Map([
    ["who", { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" }],
    ["state", "running"],
    ["generation", "gen-1"],
    ["run", { startedAt: 1_000, secretsAt: 1_000, generation: "gen-1", harness: "claude-code", model: "test", injectHosts: ["api.github.com", "github.com"] }],
  ]);
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => { for (const [k, v] of typeof key === "object" ? Object.entries(key) : [[key, value]]) data.set(k, structuredClone(v)); },
    delete: async (key) => data.delete(key),
    setAlarm: async () => undefined,
  };
  const routes = [];
  const container = { running: true, interceptOutboundHttps: (host, handler) => routes.push({ host, props: handler.props }), interceptOutboundHttp: () => undefined, setInactivityTimeout: async () => undefined };
  const ctx = { id: "runner-1", storage, container, exports: { InjectSecrets: ({ props }) => ({ props }) }, waitUntil: () => undefined, blockConcurrencyWhile: (work) => work() };
  const fresh = {
    run: {
      harness: "claude-code", model: "test", env: {}, environment: null,
      secrets: [
        { host: "api.github.com", header: "Authorization", value: "Bearer fake-gh-2" },
        { host: "github.com", header: "Authorization", value: "Bearer fake-git-2" },
      ],
    },
  };
  const env = {
    GITHUB_READ_CACHE: "1", GITHUB_CALL_RESERVE: "log",
    GATEWAY: { fetch: async (request) => Response.json(new URL(request.url).pathname === "/runner/start" ? fresh : { ok: true }) },
  };
  const runner = new BotRunner(ctx, env);
  await runner.refreshCredentials(data.get("run"));
  const github = { runnerKey: "runner-1", runKey: "gen-1", cacheEnabled: true, reserveMode: "log" };
  for (const [host, value] of [["api.github.com", "Bearer fake-gh-2"], ["github.com", "Bearer fake-git-2"]]) {
    const route = routes.find((each) => each.host === host);
    assert.ok(route, host);
    assert.deepEqual(
      { value: route.props.value, runnerKey: route.props.runnerKey, runKey: route.props.runKey, cacheEnabled: route.props.cacheEnabled, reserveMode: route.props.reserveMode },
      { value, ...github }, host,
    );
  }
});
