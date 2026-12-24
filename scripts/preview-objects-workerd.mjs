// One namespace for a preview gateway's own four object classes (packages/sandbox/src/pool/objects.mjs), held in
// workerd itself with the gateway's real classes. Run with the workspace dependencies installed:
//   node scripts/preview-objects-workerd.mjs
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_NAME_BYTES, sharedName } from "../packages/sandbox/src/pool/objects.mjs";

const fromMcp = createRequire(new URL("../apps/mcp/package.json", import.meta.url));
const fromWrangler = createRequire(fromMcp.resolve("wrangler/package.json"));
const { build } = fromWrangler("esbuild");
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");
const root = fileURLToPath(new URL("..", import.meta.url));

// The preview entry's own wiring (pool/index.js) over the real classes, plus one probe kind that reports what the
// runtime handed it, and a Worker that reaches the objects only as the gateway does: through `env`, by name.
const entry = `
import { OBJECT_KINDS, objectsEnv, previewObjectsClass } from "./packages/sandbox/src/pool/objects.mjs";
import { WorkspaceStore } from "./apps/mcp/src/workspaceStore.js";
import { TexStore } from "./apps/mcp/src/texStore.js";
import { BenchStore } from "./apps/mcp/src/searchBench/store.js";
import { dataSyncClass, dataSyncStub, callDataSync } from "./apps/mcp/src/data/sync/object.js";
import { workspaceClient, workspaceStub } from "./apps/mcp/src/workspaceStore/api.js";
import { objectByName, objectIdOf } from "./apps/mcp/src/objectPlace.js";

let born = 0;
class Probe {
  constructor(state, env) { this.state = state; this.env = env; this.n = ++born; }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/socket") {
      const pair = new WebSocketPair();
      this.state.acceptWebSocket(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname === "/arm") { await this.state.storage.setAlarm(Date.now() + 200); return new Response("armed"); }
    if (url.pathname === "/drop") { this.state.abort("test: wake me again"); }
    if (url.pathname === "/put") { await this.state.storage.put("mark", url.searchParams.get("value")); return new Response("ok"); }
    // Whether this kind's env reaches its sibling kinds through stand-ins only.
    if (url.pathname === "/sibling") {
      const id = this.env.WORKSPACE_STORE.idFromName("workspace:w1");
      let byText = "offered";
      try { this.env.WORKSPACE_STORE.idFromString(String(id)); } catch { byText = "refused"; }
      return Response.json({ name: id.name, byText });
    }
    return Response.json({ n: this.n, mark: (await this.state.storage.get("mark")) ?? null, alarm: (await this.state.storage.get("alarm")) ?? null, tables: this.state.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\\\_cf%' ESCAPE '\\\\'").toArray().map((row) => row.name) });
  }
  async alarm() { await this.state.storage.put("alarm", { n: this.n, name: this.state.id.name ?? null }); }
  async webSocketMessage(ws, raw) { ws.send(JSON.stringify({ n: this.n, name: this.state.id.name ?? null, raw })); }
}

const BINDINGS = { ...OBJECT_KINDS, PROBE: "Probe" };
const previewEnv = (env) => objectsEnv(env, BINDINGS);
export const PreviewObjects = previewObjectsClass({ WorkspaceStore, TexStore, DataSync: dataSyncClass(), SearchBench: BenchStore, Probe }, previewEnv);

export default {
  async fetch(request, raw) {
    const env = previewEnv(raw);
    const url = new URL(request.url);
    const w = url.searchParams.get("w") ?? "w1";
    try {
      if (url.pathname === "/ws/state") return Response.json(await workspaceClient(env, w).state());
      if (url.pathname === "/ws/home") return Response.json(await workspaceClient(env, w).setHome(url.searchParams.get("home")));
      if (url.pathname === "/ws/id") return Response.json({ id: objectIdOf(env.WORKSPACE_STORE, "workspace:" + w), tex: objectIdOf(env.TEX_STORE, "workspace:" + w), data: objectIdOf(env.DATA_SYNC, "workspace:" + w), bench: objectIdOf(env.SEARCH_BENCH, "workspace:" + w) });
      if (url.pathname === "/data") return Response.json(await callDataSync(dataSyncStub(env, w), "status", { workspaceId: w }).catch((error) => ({ threw: String(error?.message ?? error) })));
      if (url.pathname === "/bench") return new Response(await (await objectByName(env.SEARCH_BENCH, "workspace:" + w).fetch("https://bench.internal/bench/status")).text());
      if (url.pathname === "/tex") return new Response(await (await objectByName(env.TEX_STORE, "workspace:" + w).fetch("https://tex-store.internal/get", { method: "POST" })).text());
      if (url.pathname.startsWith("/probe/")) return await objectByName(env[url.searchParams.get("binding") ?? "PROBE"], url.searchParams.get("name") ?? "p1").fetch(new Request("https://probe.internal/" + url.pathname.slice(7) + url.search, request));
      if (url.pathname === "/marked") return Response.json({ marked: raw.PREVIEW_OBJECTS ?? null, same: env === raw });
    } catch (error) {
      return Response.json({ threw: String(error?.message ?? error) }, { status: 500 });
    }
    return new Response(null, { status: 404 });
  },
};
`;
// As Wrangler bundles the gateway: the Worker's own import conditions, and the grep engine's .wasm as a module.
const wasm = [];
const bundled = await build({
  stdin: { contents: entry, resolveDir: root, loader: "js" },
  write: false, bundle: true, platform: "node", format: "esm", external: ["cloudflare:*", "node:*"], logLevel: "silent",
  conditions: ["workerd", "worker"], define: { "import.meta.url": '"file:///gateway/index.js"' },
  plugins: [{ name: "wasm-modules", setup(b) {
    b.onResolve({ filter: /\.wasm$/ }, (args) => {
      const path = resolve(args.resolveDir, args.path);
      if (!wasm.includes(path)) wasm.push(path);
      return { path: "./" + basename(path), external: true };
    });
  } }],
});
const modules = [
  { type: "ESModule", path: "index.mjs", contents: bundled.outputFiles[0].text },
  ...wasm.map((path) => ({ type: "CompiledWasm", path: basename(path), contents: readFileSync(path) })),
];

const BINDINGS = ["WORKSPACE_STORE", "TEX_STORE", "DATA_SYNC", "SEARCH_BENCH", "PROBE"];
const shared = { modules, compatibilityDate: "2026-08-01", compatibilityFlags: ["nodejs_compat"] };
const preview = (name) => ({
  ...shared, name, routes: [name + ".local.invalid/*"],
  bindings: { PREVIEW_OBJECTS: "v1", GATEWAY_SECRET: "a".repeat(64), CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "c".repeat(40) },
  // Five bindings, one class: one namespace in this Worker.
  durableObjects: Object.fromEntries(BINDINGS.map((binding) => [binding, { className: "PreviewObjects", useSQLite: true }])),
});
const mf = new Miniflare(convertV4MiniflareOptions({ workers: [preview("pr11"), preview("pr12")] }));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  const get = async (worker, path, init) => {
    const response = await mf.dispatchFetch("https://" + worker + ".local.invalid" + path, init);
    const text = await response.text();
    try { return JSON.parse(text); } catch { return { status: response.status, text }; }
  };
  assert.deepEqual(await get("pr11", "/marked"), { marked: "v1", same: false });

  // 1. The real WorkspaceStore answers under its kind, and keeps what it is told.
  const before = await get("pr11", "/ws/state");
  assert.equal(before.home, "bucket", JSON.stringify(before));
  await get("pr11", "/ws/home?home=dual");
  assert.equal((await get("pr11", "/ws/state")).home, "dual");

  // 2. The same name under each other kind is another object, running that kind's own class on its own storage.
  const ids = await get("pr11", "/ws/id");
  assert.equal(new Set(Object.values(ids)).size, 4);
  const probeSame = await get("pr11", "/probe/read?name=workspace:w1");
  assert.equal(probeSame.mark, null);
  assert.deepEqual(probeSame.tables, [], "a sibling kind under the same name holds none of the workspace's tables");
  const data = await get("pr11", "/data");
  assert.ok(data && !("home" in data), "DataSync answered as itself: " + JSON.stringify(data));
  // The bench object is the workspace class in the bench's own environment, and empty; Tex's store answers that
  // nothing has arrived in it. Neither is the workspace object above.
  const bench = await get("pr11", "/bench");
  assert.deepEqual({ set: bench.set, notes: bench.notes }, { set: false, notes: 0 }, JSON.stringify(bench));
  assert.deepEqual(await get("pr11", "/tex"), { error: "not_arrived" });
  assert.equal((await get("pr11", "/ws/state")).home, "dual");
  assert.equal((await get("pr11", "/ws/state?w=w2")).home, "bucket", "another workspace is another object");

  // 3. Another preview's Worker has a namespace of its own: the same kind and name there is empty.
  assert.equal((await get("pr12", "/ws/state")).home, "bucket");
  assert.notEqual((await get("pr12", "/ws/id")).id, undefined);
  await get("pr11", "/probe/put?value=eleven");
  assert.equal((await get("pr11", "/probe/read")).mark, "eleven");
  assert.equal((await get("pr12", "/probe/read")).mark, null);

  // 4. A name that carries another kind's prefix stays in the kind of the binding it was asked through.
  const forged = encodeURIComponent(sharedName("WorkspaceStore", "workspace:w1"));
  const inProbe = await get("pr11", "/probe/read?name=" + forged);
  assert.deepEqual(inProbe.tables, []);
  assert.equal((await get("pr11", "/probe/sibling")).byText, "refused");
  // The runtime drops a name past 1,024 bytes; it is refused before any object is asked.
  const long = await get("pr11", "/probe/read?name=" + "x".repeat(MAX_NAME_BYTES));
  assert.match(long.threw, /at most 1024 bytes/);

  // 5. Past the stand-ins (only this harness holds the real namespace): no kind, nothing runs, nothing is written.
  const real = await mf.getDurableObjectNamespace("WORKSPACE_STORE", "pr11");
  const attempt = async (stub) => {
    try { return (await stub.fetch("https://x.internal/read")).status; } catch { return "dropped"; }
  };
  assert.equal(await attempt(real.get(real.idFromName("workspace:w1"))), "dropped");
  assert.equal(await attempt(real.get(real.idFromName("Unknown\u001fworkspace:w1"))), "dropped");
  // By id text a cold object has no name. It runs nothing, and is dropped, so the named caller is answered after.
  await get("pr11", "/probe/put?name=cold&value=kept");
  const coldId = real.idFromName(sharedName("Probe", "cold")).toString();
  await get("pr11", "/probe/drop?name=cold").catch(() => null);
  assert.equal(await attempt(real.get(real.idFromString(coldId))), "dropped");
  assert.equal((await get("pr11", "/probe/read?name=cold")).mark, "kept");

  // 6. An alarm wakes the object with its name: the kind's own alarm runs, in a new instance.
  const armed = await get("pr11", "/probe/read?name=alarmed");
  await get("pr11", "/probe/arm?name=alarmed");
  await get("pr11", "/probe/drop?name=alarmed").catch(() => null);
  let alarmed = null;
  for (let i = 0; i < 40 && alarmed === null; i += 1) {
    await sleep(100);
    alarmed = (await get("pr11", "/probe/read?name=alarmed")).alarm;
  }
  assert.equal(alarmed?.name, sharedName("Probe", "alarmed"));
  assert.ok(alarmed.n > armed.n, "the alarm ran in an instance made after the drop");

  // 7. A hibernated socket wakes the object with its name: the kind's own handler answers.
  const upgrade = await mf.dispatchFetch("https://pr11.local.invalid/probe/socket?name=socket", { headers: { Upgrade: "websocket" } });
  assert.equal(upgrade.status, 101);
  const socket = upgrade.webSocket;
  socket.accept();
  const next = () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no socket answer")), 5000);
    socket.addEventListener("message", (event) => { clearTimeout(timer); resolve(JSON.parse(event.data)); }, { once: true });
  });
  let answer = next();
  socket.send("one");
  const first = await answer;
  assert.equal(first.name, sharedName("Probe", "socket"));
  await sleep(12_000);
  answer = next();
  socket.send("two");
  const second = await answer;
  assert.equal(second.name, sharedName("Probe", "socket"));
  assert.equal(second.raw, "two");
  assert.ok(second.n > first.n, "the object hibernated and was made again for the message");
  socket.close(1000, "done");
} finally {
  await mf.dispose();
}
console.log("workerd: four kinds in one namespace, each its own objects; no kind without a name; alarm and hibernated socket wake by name");
