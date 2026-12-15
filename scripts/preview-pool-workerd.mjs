// Run with the trusted workspace dependencies, outside the Node-only sandbox tests.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { physicalName } from "../packages/sandbox/src/pool/registry.mjs";

const fromMcp = createRequire(new URL("../apps/mcp/package.json", import.meta.url));
const fromWrangler = createRequire(fromMcp.resolve("wrangler/package.json"));
const { build } = fromWrangler("esbuild");
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");

const root = "packages/sandbox/src/pool";
const config = JSON.parse(readFileSync(root + "/wrangler.jsonc", "utf8"));
const bundle = async (entry) => (await build({
  entryPoints: [root + "/" + entry], write: false, bundle: true, platform: "node", format: "esm", external: ["cloudflare:*"],
})).outputFiles[0].text;

const adapter = await bundle("adapter.mjs");
const host = await bundle(config.main);
const shared = { modules: true, compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags };
const client = (name, tenant) => ({
  ...shared, name, serviceBindings: { PREVIEW_POOL: { name: config.name, entrypoint: "PreviewPool", props: { tenant } } },
  script: adapter + `
    export default {
      async fetch(request,env) {
        const { pathname } = new URL(request.url);
        if (pathname === "/forge") return env.PREVIEW_POOL.forward("REGISTRY", "pr1", request);
        const ns = scopedEnv(env)[pathname === "/root" ? "SEARCH_QUALITY_KEY" : "LIVE_TICKET"];
        return ns.get(ns.idFromName("same")).fetch(request);
      }
    }
  `,
});
const mf = new Miniflare(convertV4MiniflareOptions({
  workers: [
    client("first", "pr11"), client("second", "pr12"), client("invalid", "staging"),
    { ...shared, name: config.name, script: host, durableObjects: Object.fromEntries(
      config.durable_objects.bindings.map(({name, class_name}) => [name, { className: class_name, useSQLite: true }])) },
  ],
}));
try {
  const first = await mf.getWorker("first"), second = await mf.getWorker("second");
  const invoke = (worker, path, headers) => worker.fetch("https://local.invalid" + path, { method: "POST", headers });
  const spend = async (worker, headers) => (await invoke(worker, "/spend", headers)).status;
  assert.equal(await spend(await mf.getWorker("invalid")), 403);
  assert.equal((await invoke(first, "/forge")).status, 403);
  assert.equal(await spend(first, { "x-preview-purge": "1" }), 403);
  assert.deepEqual((await Promise.all([spend(first), spend(first)])).sort(), [200, 409]);
  assert.equal(await spend(second, { "x-preview-tenant": "pr11" }), 200);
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
  console.log("workerd: two PR tenants, concurrent ticket spends, distinct roots and denied administrative requests passed");
} finally {
  await mf.dispose();
}
