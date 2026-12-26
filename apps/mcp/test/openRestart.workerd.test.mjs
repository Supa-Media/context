// Opening a workspace while its object really restarts, on the Workers runtime (SUPA-93): the gateway's own
// `workspaceClient` in one Worker, the real `WorkspaceStore` in SQLite-backed Durable Objects behind it. The fakes in
// `restartRetry.test.mjs` throw an error we wrote; here the runtime resets the object under a `ws.open` in flight, and
// the error is whatever the runtime makes of it.
//
// What stands in for a deploy: `ctx.abort()` with the words Cloudflare gives a call a deploy catches. The reset, the
// broken stub and the new instance that answers the second ask are the runtime's.
//
// Sabotage, confirmed: with `ws.open` dropped from `READ_OPS` the first case fails, the open throwing the reset.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MCP = join(dirname(fileURLToPath(import.meta.url)), "..");
const fromWrangler = createRequire(createRequire(join(MCP, "package.json")).resolve("wrangler/package.json"));
const { build } = fromWrangler("esbuild");
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");

const WORKER = `
import { WorkspaceStore as Real } from "./src/workspaceStore.js";
import { workspaceClient } from "./src/workspaceStore/api.js";
import { failureOf } from "./src/store/objectBinding.js";

// How many opens to break, kept outside the object: a reset throws the instance away and leaves the isolate.
let breaks = 0;
let instances = 0;
let opens = 0;
export class WorkspaceStore extends Real {
  constructor(state, env) {
    super(state, env);
    this.ctxForTest = state;
    instances += 1;
  }
  async fetch(request) {
    if (new URL(request.url).pathname === "/ws.open") {
      opens += 1;
      if (breaks > 0) {
        breaks -= 1;
        this.ctxForTest.abort("Durable Object reset because its code was updated.");
        await new Promise(() => {});
      }
    }
    return await super.fetch(request);
  }
}
export default {
  async fetch(request, env) {
    const client = workspaceClient(env, "ws_one");
    await client.setHome("object");
    const before = { instances, opens };
    breaks = Number(new URL(request.url).searchParams.get("breaks"));
    let answer = null;
    let failure = null;
    try {
      answer = await client.open("user_a");
    } catch (error) {
      failure = { word: failureOf(error), message: String(error?.message) };
    }
    breaks = 0;
    return Response.json({ home: answer?.home ?? null, failure, opens: opens - before.opens, instances: instances - before.instances });
  },
};
`;

async function runtime(bindings = {}) {
  const bundle = await build({
    stdin: { contents: WORKER, resolveDir: MCP, loader: "js" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:*"],
    loader: { ".wasm": "empty" },
    logLevel: "silent",
  });
  return new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-08-01",
      compatibilityFlags: ["nodejs_compat"],
      bindings: { GATEWAY_SECRET: "a".repeat(32), ...bindings },
      durableObjects: { WORKSPACE_STORE: { className: "WorkspaceStore", useSQLite: true } },
    }),
  );
}
const ask = async (mf, breaks) => await (await mf.dispatchFetch(`https://local.invalid/?breaks=${breaks}`)).json();

test("an open caught by a real reset is answered by the object's next instance; with the retry off it fails", async (t) => {
  const on = await runtime();
  t.after(() => on.dispose());
  const calm = await ask(on, 0);
  assert.deepEqual([calm.home, calm.failure, calm.opens], ["object", null, 1]);
  const reset = await ask(on, 1);
  assert.deepEqual([reset.home, reset.failure, reset.opens, reset.instances], ["object", null, 2, 1]);
  // Bounded: an object that keeps resetting is asked three times and then reported as restarted.
  const stuck = await ask(on, 9);
  assert.deepEqual([stuck.home, stuck.failure?.word, stuck.opens], [null, "restarted", 3]);

  const off = await runtime({ DO_RESTART_RETRIES: "off" });
  t.after(() => off.dispose());
  const refused = await ask(off, 1);
  assert.deepEqual([refused.home, refused.failure?.word, refused.opens], [null, "restarted", 1]);
});
