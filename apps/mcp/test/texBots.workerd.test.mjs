// A workspace's object handing a Tex bot's mail to the gateway, on the Workers runtime (SUPA-367, `botRunner/deliver.js`
// `texFirst`): the real `WorkspaceStore` reaches the named entrypoint `TexBotGate`, and the entrypoint calls back into the
// same object while that object waits for its answer. Both homes the object has are run: inside the gateway (previews,
// self-hosting), through `ctx.exports`, and in a Worker of its own (production), through the binding its generated config
// adds (`scripts/workspace-store-worker.mjs`). Neither can be shown by a fake: an object with no way to the gate, or one
// that locked itself, would tell the bot nothing.
//
// Sabotage, confirmed: with either half of the object's `gate` line gone, that home's test fails, nothing asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { storeConfig } from "../../../scripts/workspace-store-worker.mjs";

const MCP = join(dirname(fileURLToPath(import.meta.url)), "..");
const fromWrangler = createRequire(createRequire(join(MCP, "package.json")).resolve("wrangler/package.json"));
const { build } = fromWrangler("esbuild");
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");

const GATEWAY = `
import mail from "../../packages/shared/src/mail.cjs";
import { workspaceClient } from "./src/workspaceStore/api.js";

const asked = [];
export const TexBotGate = {
  async fetch(request, env) {
    const call = await request.json();
    const back = await workspaceClient(env, call.workspaceId).texHelper({ act: "find", botId: "nobody", helper: "t-1", run: "0".repeat(64) });
    asked.push({ call, back });
    return Response.json({ answer: "taken" });
  },
};
export default {
  async fetch(_request, env) {
    const stub = env.WORKSPACE_STORE.get(env.WORKSPACE_STORE.idFromName("workspace:ws_one"));
    await (await stub.fetch("https://store.internal/seed")).text();
    const id = "0199a000-0000-7000-8000-0000000000a1";
    const text = mail.appendMail("", { from: "@ada", text: "Please check.", at: new Date().toISOString() }).changes.map((change) => change.insert).join("");
    const made = await (await stub.fetch("https://store.internal/ws.create", {
      method: "POST",
      headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.create" })) },
      body: JSON.stringify({ workspaceId: "ws_one", path: "bots/nora/ledger/mail/ada.md", noteId: id, key: "notes/" + id + ".md", text, tier: "team", at: 5 }),
    })).json();
    for (let i = 0; i < 100 && asked.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    return Response.json({ adopted: made.adopted, asked });
  },
};
`;

const OBJECT = `
import { WorkspaceStore as Real } from "./src/workspaceStore.js";
export class WorkspaceStore extends Real {
  async fetch(request) {
    if (new URL(request.url).pathname !== "/seed") return await super.fetch(request);
    const store = this.ready();
    store.rows.pinWorkspace("ws_one");
    store.rows.put(["areas", "bots", "bots/nora", "bots/nora/ledger", "bots/nora/ledger/mail"].map((path, index) => ({ id: "f-" + index, path, kind: "folder", at: 1 })));
    const noteId = "0199a000-0000-7000-8000-000000000001";
    const { etag } = await store.objects.put("notes/" + noteId + ".md", '---\\nkind: agent\\nbot: claude\\nholder: Ledger\\nmail_name: ledger\\nbelongs_to: "@nora"\\nsystem: tex\\nharness: pi\\n---\\n');
    store.rows.put([{ id: "row-1", noteId, path: "bots/nora/ledger/about.md", kind: "file", storageKey: "notes/" + noteId + ".md", etag, at: 2 }]);
    store.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [] }, "member");
    store.rows.setHome("object");
    store.rows.markBackfilled(1);
    return new Response("seeded");
  }
}
`;

const bundled = async (contents) => {
  const bundle = await build({
    stdin: { contents, resolveDir: MCP, loader: "js" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:*"],
    loader: { ".wasm": "empty" },
    logLevel: "silent",
  });
  return bundle.outputFiles[0].text;
};
const COMMON = { modules: true, compatibilityDate: "2026-08-01", compatibilityFlags: ["nodejs_compat"], bindings: { GATEWAY_SECRET: "a".repeat(32) } };

/** One line of mail to a Tex bot reaches the gate once, and the gate's question comes back answered. */
async function reached(options) {
  const mf = new Miniflare(convertV4MiniflareOptions(options));
  try {
    const { adopted, asked } = await (await mf.dispatchFetch("https://local.invalid/")).json();
    assert.equal(adopted, true);
    assert.equal(asked.length, 1);
    assert.deepEqual([asked[0].call.workspaceId, asked[0].call.bot, asked[0].call.owner, asked[0].call.message.note], ["ws_one", "ledger", "@nora", "bots/nora/ledger/mail/ada.md"]);
    assert.deepEqual(asked[0].back, { found: false });
  } finally {
    await mf.dispose();
  }
}

test("an object inside the gateway reaches the gate through ctx.exports, and the gate may ask the same object back", { timeout: 60_000 }, async () => {
  // The real Worker exports the entrypoint under the name the object asks for.
  assert.match(readFileSync(join(MCP, "src/index.js"), "utf8"), /^export const TexBotGate = \{/m);
  await reached({ ...COMMON, script: await bundled(GATEWAY + OBJECT), durableObjects: { WORKSPACE_STORE: { className: "WorkspaceStore", useSQLite: true } } });
});

test("an object in a Worker of its own, as production runs it, reaches the gateway's gate through the generated binding", { timeout: 60_000 }, async () => {
  const { services } = storeConfig({ name: "context-mcp", durable_objects: { bindings: [{ name: "WORKSPACE_STORE", class_name: "WorkspaceStore" }] } });
  const serviceBindings = Object.fromEntries(services.map(({ binding, service, entrypoint }) => [binding, { name: service, entrypoint }]));
  await reached({
    workers: [
      { ...COMMON, name: "context-mcp", script: await bundled(GATEWAY), durableObjects: { WORKSPACE_STORE: { className: "WorkspaceStore", scriptName: "context-workspace-store", useSQLite: true } } },
      { ...COMMON, name: "context-workspace-store", script: await bundled(`${OBJECT}export default { fetch: () => new Response(null, { status: 404 }) };`), durableObjects: { WORKSPACE_STORE: { className: "WorkspaceStore", useSQLite: true } }, serviceBindings },
    ],
  });
});
