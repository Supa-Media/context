// Run with the trusted workspace dependencies, outside the Node-only sandbox tests.
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { physicalName } from "../packages/sandbox/src/pool/registry.mjs";
import creditRest from "../packages/shared/src/models/creditRest.cjs";
import { personaEmail } from "../packages/emulators/src/seed.mjs";

const fromMcp = createRequire(new URL("../apps/mcp/package.json", import.meta.url));
const fromWrangler = createRequire(fromMcp.resolve("wrangler/package.json"));
const { build } = fromWrangler("esbuild");
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");

const root = "packages/sandbox/src/pool";
const config = JSON.parse(readFileSync(root + "/wrangler.jsonc", "utf8"));
const bundle = async (entry) => (await build({
  plugins: [{ name: "emulator-shim", setup(b) { b.onResolve({ filter: /^fs$/ }, () => ({ path: resolve(root, config.alias.fs) })); } }], define: config.define,
  entryPoints: [root + "/" + entry], write: false, bundle: true, platform: "node", format: "esm", external: ["cloudflare:*"],
})).outputFiles[0].text;

const adapter = await bundle("adapter.mjs");
const host = await bundle(config.main);
const shared = { modules: true, compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags };
const client = (name, tenant) => ({
  ...shared, name, routes: [name + ".local.invalid/*"], bindings: { GATEWAY_SECRET: "a".repeat(64) }, serviceBindings: {
    PREVIEW_EMULATOR: { name: config.name, entrypoint: "PreviewEmulator", props: {
      tenant, origin: "https://context-emulators-" + tenant + ".test.workers.dev",
    } },
    PREVIEW_PRESENCE: { name: config.name, entrypoint: "PreviewPresence", props: { tenant, subdomain: "test-sub" } },
    PREVIEW_CREDIT: { name: config.name, entrypoint: "PreviewCredit", props: { tenant } },
    PREVIEW_POOL: { name: config.name, entrypoint: "PreviewPool", props: { tenant } } },
  script: adapter + `
    export default {
      async fetch(request,env) {
        const { pathname } = new URL(request.url);
        if (pathname.startsWith("/google/")) return env.PREVIEW_EMULATOR.fetch(request);
        if (pathname === "/emulator") return env.PREVIEW_POOL.forward("EMULATORS", "all", request);
        if (pathname === "/credit-forge") return env.PREVIEW_POOL.forward("CREDIT_REST", "extra", request);
        if (["/claim", "/spent", "/clear", "/unsupported"].includes(pathname)) {
          if (${JSON.stringify(name)} !== "first") return env.PREVIEW_CREDIT.fetch(request);
          const ns = scopedEnv(env).CREDIT_REST;
          return ns.get(ns.idFromName(${JSON.stringify(creditRest.CREDIT_REST_OBJECT)})).fetch(request);
        }
        if (pathname === "/presence") {
          const ns = scopedEnv(env).PRESENCE_ROOM;
          return ns.get(ns.idFromName("same")).fetch(request);
        }
        if (pathname === "/forge") return env.PREVIEW_POOL.forward("REGISTRY", "pr1", request);
        const ns = scopedEnv(env)[pathname === "/root" ? "SEARCH_QUALITY_KEY" : "LIVE_TICKET"];
        return ns.get(ns.idFromName("same")).fetch(request);
      }
    }
  `,
});
const mf = new Miniflare(convertV4MiniflareOptions({
  workers: [
    client("first", "pr11"), client("second", "pr12"), client("mirror", "pr11"), client("invalid", "staging"),
    { ...shared, name: config.name, script: host, durableObjects: Object.fromEntries(
      config.durable_objects.bindings.map(({name, class_name}) => [name, { className: class_name, useSQLite: true }])) },
  ],
}));
const closedRooms = new Set();
const drained = new EventEmitter();
try {
  const first = await mf.getWorker("first"), second = await mf.getWorker("second");
  const invoke = (worker, path, headers) => worker.fetch("https://local.invalid" + path, { method: "POST", headers });
  const spend = async (worker, headers) => (await invoke(worker, "/spend", headers)).status;
  assert.equal(await spend(await mf.getWorker("invalid")), 403);
  assert.equal((await invoke(first, "/emulator")).status, 403);
  const emulator = await first.fetch("https://local.invalid/google/o/oauth2/v2/auth?client_id=preview&redirect_uri=https%3A%2F%2Fapp.test%2Fcallback&response_type=code&scope=openid");
  assert.equal(emulator.status, 200);
  assert.match(await emulator.text(), /alpha/i);
  assert.equal((await invoke(first, "/forge")).status, 403);
  assert.equal(await spend(first, { "x-preview-purge": "1" }), 403);
  assert.deepEqual((await Promise.all([spend(first), spend(first)])).sort(), [200, 409]);
  assert.equal(await spend(second, { "x-preview-tenant": "pr11" }), 200);
  const mirror = await mf.getWorker("mirror");
  const payer = { name: "plan", now: 100, until: 200 };
  const credit = (worker, action, headers) => worker.fetch("https://local.invalid/" + action, {
    method: "POST", body: JSON.stringify(payer), headers,
  });
  assert.equal((await credit(await mf.getWorker("invalid"), "claim")).status, 403);
  assert.equal((await credit(mirror, "unsupported")).status, 403);
  assert.equal((await credit(first, "credit-forge")).status, 403);
  assert.equal((await mirror.fetch("https://local.invalid/claim")).status, 403);
  assert.equal((await credit(mirror, "clear", { "x-preview-purge": "1" })).status, 403);
  assert.deepEqual(await (await credit(first, "spent")).json(), { until: 200 });
  assert.deepEqual(await (await credit(mirror, "claim")).json(), { try: false, until: 200 });
  assert.deepEqual(await (await credit(second, "claim", { "x-preview-tenant": "pr11" })).json(), { try: true });
  assert.deepEqual(await (await credit(mirror, "clear")).json(), { ok: true });
  assert.deepEqual(await (await credit(first, "claim")).json(), { try: true });
  const redirect = "https://app.test/callback";
  const callback = await first.fetch("https://local.invalid/google/o/oauth2/v2/auth/callback", {
    method: "POST", redirect: "manual",
    body: new URLSearchParams({ email: personaEmail("alpha"), redirect_uri: redirect, scope: "openid email", state: "test", client_id: "preview" }),
  });
  assert.equal(callback.status, 302);
  const code = new URL(callback.headers.get("location")).searchParams.get("code");
  assert.ok(code);
  const exchange = worker => worker.fetch("https://local.invalid/google/oauth2/token", {
    method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: "preview", client_secret: "fake", redirect_uri: redirect }),
  });
  assert.equal((await exchange(second)).status, 400);
  assert.equal((await exchange(first)).status, 200);
  const rootOf = async (worker) => (await (await invoke(worker, "/root")).json()).root;
  const one = await rootOf(first), two = await rootOf(second);
  assert.match(one, /^[0-9a-f]{64}$/);
  assert.notEqual(one, two);
  assert.equal(await rootOf(first), one);
  assert.equal((await (await mf.getWorker(config.name)).fetch("https://local.invalid/")).status, 404);
  // The test harness alone has the host's native binding. Reproduce the
  // registry purge and a late arrival which had already passed registration.
  const keys = await mf.getDurableObjectNamespace("SEARCH_QUALITY_KEY", config.name);
  const key = keys.get(keys.idFromName(physicalName("pr11", "same")));
  const purge = () => key.fetch("https://pool.invalid/purge", {
    method: "DELETE", headers: { "x-preview-purge": "1" },
  });
  assert.equal((await purge()).status, 204);
  assert.equal((await purge()).status, 204);
  assert.equal((await invoke(first, "/root")).status, 410);
  assert.equal(await rootOf(second), two);
  const presence = (worker, name, extraHeaders) => mf.dispatchFetch("https://" + worker + ".local.invalid/presence", {
    headers: {
      Upgrade: "websocket",
      "x-presence-member": JSON.stringify({ name, canWrite: true }),
      ...extraHeaders,
    },
  });
  const nextEvent = (events, type) => once(events, type, { signal: AbortSignal.timeout(5000) })
    .then(([event]) => event, cause => { throw new Error("Timed out waiting for presence " + type, { cause }); });
  const connect = async (worker, name, headers) => {
    const response = await presence(worker, name, headers);
    assert.equal(response.status, 101);
    const socket = response.webSocket;
    assert.ok(socket);
    const frames = [];
    const events = new EventEmitter();
    socket.addEventListener("message", ({ data }) => {
      const frame = JSON.parse(data);
      frames.push(frame);
      events.emit(frame.t, frame);
    });
    socket.addEventListener("close", event => {
      if (event.code === 4001 && event.reason === "preview closed") closedRooms.add(name);
      events.emit("close", event);
      if (closedRooms.size === 2) drained.emit("done");
    });
    const welcome = nextEvent(events, "welcome");
    socket.accept();
    return { socket, frames, events, welcome: await welcome };
  };
  const sender = await connect("first", "Sender");
  const peer = await connect("mirror", "Peer");
  const isolated = await connect("second", "Isolated", { "x-preview-tenant": "pr11" });
  assert.deepEqual(peer.welcome.members.map(member => member.name).sort(), ["Peer", "Sender"]);
  assert.deepEqual(isolated.welcome.members.map(member => member.name), ["Isolated"]);
  assert.equal((await presence("first", "Forged", { "x-preview-purge": "1" })).status, 403);
  const relayed = nextEvent(peer.events, "cursor");
  sender.socket.send(JSON.stringify({ t: "cursor", a: "YQ", h: "Yg" }));
  assert.deepEqual(await relayed, { t: "cursor", id: sender.welcome.you, a: "YQ", h: "Yg" });
  const isolationBarrier = nextEvent(isolated.events, "pong");
  isolated.socket.send(JSON.stringify({ t: "ping" }));
  await isolationBarrier;
  assert.ok(isolated.frames.every(frame => frame.t !== "cursor"));

  const rooms = await mf.getDurableObjectNamespace("PRESENCE_ROOM", config.name);
  const roomKey = createHash("sha256").update("same").digest("hex");
  const room = rooms.get(rooms.idFromName(physicalName("pr11", roomKey)));

  assert.equal((await room.fetch("https://pool.invalid/purge", {
    method: "DELETE", headers: { "x-preview-purge": "1" },
  })).status, 204);

  assert.equal((await presence("first", "Late")).status, 410);
  const stillOpen = nextEvent(isolated.events, "pong");
  isolated.socket.send(JSON.stringify({ t: "ping" }));
  await stillOpen;
  isolated.socket.close(1000, "test complete");
  // Miniflare can buffer a peer's close frame until the tunnel drains.
} finally {
  await mf.dispose();
}
if (closedRooms.size !== 2) await once(drained, "done", {signal: AbortSignal.timeout(5000)});
assert.deepEqual(closedRooms, new Set(["Sender", "Peer"]));
console.log("workerd: tenant isolation, ticket spends, credit, presence relay and both purge close frames passed");
