// An old refresh token's index object keeps two rows and builds none of a workspace's tables (SUPA-399), on the
// Workers runtime with the real `WorkspaceStore`: rows are the runtime's own count, read from the cost point the object
// writes in production (`countObjectCost`).
//
// Sabotage, confirmed: with the early answer in `workspaceStore.js` `answer` removed, the first case fails.
import { after, before, test } from "node:test";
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
export class WorkspaceStore extends Real {
  constructor(state, env) {
    const points = [];
    super(state, { ...env, CALL_COUNTS: { writeDataPoint: (point) => points.push(point) } });
    this.points = points;
  }
  async fetch(request) {
    const path = new URL(request.url).pathname;
    // What an object made before the change looks like: a workspace's tables, then the token's.
    if (path === "/old") return this.ready(), new Response("ok");
    if (path === "/tables") {
      const names = this.state.storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\\\_cf%' ESCAPE '\\\\'").toArray().map((row) => row.name);
      return Response.json({ names, alarm: await this.state.storage.getAlarm() });
    }
    this.points.length = 0;
    const response = await super.fetch(request);
    const cost = this.points.find((point) => point.blobs[0] === "cost");
    return Response.json({ status: response.status, body: await response.json(), op: cost.blobs[1], read: cost.doubles[2], written: cost.doubles[3] });
  }
}
export default {
  async fetch(request, env) {
    const { object, path = "/call", op, body } = await request.json();
    const headers = { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) };
    return await env.WORKSPACE_STORE.get(env.WORKSPACE_STORE.idFromName(object)).fetch("https://workspace-store.internal" + path, { method: "POST", headers, body });
  },
};
`;

let mf;
before(async () => {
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
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-08-01",
      compatibilityFlags: ["nodejs_compat"],
      bindings: { GATEWAY_SECRET: "a".repeat(32) },
      durableObjects: { WORKSPACE_STORE: { className: "WorkspaceStore", useSQLite: true } },
    }),
  );
});
after(() => mf?.dispose());

const HASH = "ab".repeat(32);
const OTHER = "cd".repeat(32);
const send = async (message) => await mf.dispatchFetch("https://local.invalid/", { method: "POST", body: JSON.stringify(message) });
const ask = async (object, op, fields) => await (await send({ object, op, body: typeof fields === "string" ? fields : JSON.stringify(fields) })).json();
const tables = async (object) => await (await send({ object, path: "/tables" })).json();
const ADA = { tokenHash: HASH, personalWorkspaceId: "ws_ada" };

test("a new token writes its two rows and makes one table", async () => {
  const made = await ask("fresh", "token.set", ADA);
  assert.deepEqual([made.status, made.body, made.op], [200, { personalWorkspaceId: "ws_ada" }, "token.set"]);
  assert.ok(made.written >= 2 && made.written < 10, `it wrote ${made.written}`);
  assert.deepEqual(await tables("fresh"), { names: ["token_index"], alarm: null });
  const again = await ask("fresh", "token.set", ADA);
  assert.deepEqual([again.status, again.written], [200, 0]);
  const found = await ask("fresh", "token.get", { tokenHash: HASH });
  assert.deepEqual([found.body, found.op, found.written], [{ personalWorkspaceId: "ws_ada" }, "token.get", 0]);
});

/** Every refusal, on an object that holds `ADA` and on one that holds nothing. */
async function refusals(held, empty) {
  const answers = [];
  for (const [object, op, fields] of [
    [held, "token.set", { ...ADA, personalWorkspaceId: "ws_eve" }],
    [held, "token.set", { ...ADA, tokenHash: OTHER }],
    [held, "token.get", { tokenHash: OTHER }],
    [held, "token.get", { tokenHash: "short" }],
    [held, "token.get", {}],
    [empty, "token.set", { ...ADA, personalWorkspaceId: "../ws" }],
    [empty, "token.set", { tokenHash: HASH }],
    [empty, "token.get", { tokenHash: HASH }],
    [empty, "token.set", "{not json"],
  ]) {
    const { status, body } = await ask(object, op, fields);
    answers.push([status, body.error ?? body]);
  }
  return answers;
}

test("another person, another token and a bad call are refused, and the token stays its person's", async () => {
  await ask("held", "token.set", ADA);
  const refused = [422, "refused"];
  assert.deepEqual(await refusals("held", "empty"), [refused, refused, refused, refused, refused, refused, refused, [200, { personalWorkspaceId: null }], [400, "bad_call"]]);
  assert.deepEqual((await ask("held", "token.get", { tokenHash: HASH })).body, { personalWorkspaceId: "ws_ada" });
});

test("an object made with a workspace's tables answers the same", async () => {
  for (const object of ["old", "old-empty"]) await send({ object, path: "/old" });
  assert.deepEqual((await ask("old", "token.set", ADA)).body, { personalWorkspaceId: "ws_ada" });
  await ask("held-2", "token.set", ADA);
  assert.deepEqual(await refusals("old", "old-empty"), await refusals("held-2", "empty-2"));
  assert.deepEqual((await ask("old", "token.get", { tokenHash: HASH })).body, { personalWorkspaceId: "ws_ada" });
});

test("a share link's index, and a link naming a workspace that never was, make no workspace's tables either", async () => {
  const share = { tokenHash: HASH };
  assert.deepEqual((await ask("share", "share.index.get", share)).body, { workspaceId: null });
  assert.deepEqual((await tables("share")).names, []);
  assert.deepEqual((await ask("share", "share.index.set", { ...share, workspaceId: "ws_one" })).body, { workspaceId: "ws_one" });
  assert.deepEqual((await tables("share")).names, ["share_index"]);
  for (const op of ["ws.sharelinks.open", "ws.sharelinks.card"]) {
    const made = await ask("made-up", op, share);
    assert.deepEqual([made.status, made.body], [200, { served: false, held: false }]);
  }
  assert.deepEqual((await tables("made-up")).names, []);
});

test("any other call still builds the workspace's tables, and its rows are still counted", async () => {
  const opened = await ask("workspace", "ws.open", { workspaceId: "ws_one", userId: "user_a" });
  assert.equal(opened.op, "ws.open");
  assert.ok(opened.written > 100, `building the tables wrote ${opened.written}`);
  assert.ok((await tables("workspace")).names.includes("ws_rows"));
});
