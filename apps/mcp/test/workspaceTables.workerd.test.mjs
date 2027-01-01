/**
 * The workspace's derived tables (`src/workspaceTables.js`) on the real runtime: every statement the history and the
 * texts index send is one a Durable Object's SQLite takes, numbered parameters, full text and a failed batch included.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const fromWrangler = createRequire(require.resolve("wrangler"));
const { build } = fromWrangler("esbuild");
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");

const WORKER = `
import { workspaceTablesClient, serveTables } from "./src/workspaceTables.js";
import { ensureStatements, insertStatements, mirrorStatements, readHistoryState, listHistoryPage, readRow } from "./src/history/table.js";
import { TEXTS_STATEMENTS, upsertStatements } from "./src/communications/textsIndex.js";
import { searchTexts, listTextChats, readTextChat } from "./src/communications/textsRead.js";
export class SearchStore {
  constructor(state) { this.state = state; }
  async fetch(request) { return serveTables(this.state.storage, await request.json()); }
}
const read = (key, at) => readRow(key, { at, path: "a.md", tool: "read_note", by: null, via: null, teamVisible: true });
const failed = (work) => work.then(() => "answered", (error) => error.message);
export default { async fetch(_request, env) {
  const c = workspaceTablesClient(env, "ws1");
  const all = { from: 0, to: 9e15 };
  await c.runAll([...ensureStatements(), ...insertStatements([read("k", 5)]), ...mirrorStatements([{ at: "2026-12-31T00:00:00Z", kind: "added", paths: ["b.md"], n: 1, vis: "team", by: "x", via: null }], { etag: "e" })]);
  const out = { etag: (await readHistoryState(c)).mirrorEtag, page: (await listHistoryPage(c, all)).length, before: (await listHistoryPage(c, { ...all, before: { at: 6, id: "z" } })).length };
  await c.runAll([...TEXTS_STATEMENTS.map((sql) => ({ sql, params: [] })), ...upsertStatements([["m", "message", "1", "c", 1, "h", "the flight", '{"text":"the flight"}'], ["chat:c", "chat", "1", "c", null, null, "Trip", '{"id":"c","members":["h"]}']])]);
  out.found = (await searchTexts(c, { query: "flight", withWho: "Trip" })).messages;
  out.chats = (await listTextChats(c)).length;
  out.texts = (await readTextChat(c, { chat: "c" })).records.length;
  out.broken = await failed(c.runAll([...insertStatements([read("half", 7)]), { sql: "INSERT INTO nowhere VALUES (1)", params: [] }]));
  out.afterBroken = (await listHistoryPage(c, all)).length;
  await c.runAll(insertStatements(Array.from({ length: 2000 }, (_, at) => read("many" + at, at))));
  out.full = (await listHistoryPage(c, all)).length;
  out.erased = (await c.eraseTexts()).empty;
  out.noTexts = await failed(c.query("SELECT * FROM texts_records"));
  out.wiped = (await c.wipe()).empty;
  out.closed = await failed(c.query("SELECT 1"));
  return Response.json(out);
} };`;

test("history and texts run on a real object, a batch lands whole or not at all, and a wipe closes it", { timeout: 60_000 }, async (t) => {
  const bundle = await build({
    stdin: { contents: WORKER, resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "js" },
    bundle: true, write: false, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "import"], external: ["cloudflare:*", "node:*"], logLevel: "error",
  });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-08-01",
      compatibilityFlags: ["nodejs_compat"],
      durableObjects: { SEARCH_STORE: { className: "SearchStore", useSQLite: true } },
      handleRuntimeStdio: (stdout, stderr) => (stdout.resume(), stderr.resume()),
    }),
  );
  t.after(() => mf.dispose());
  const { broken, noTexts, ...out } = await (await mf.dispatchFetch("https://local.invalid/")).json();
  assert.match(broken, /no such table/);
  assert.match(noTexts, /no such table/);
  assert.deepEqual(out, { etag: "e", page: 2, before: 1, found: [{ text: "the flight" }], chats: 1, texts: 1, afterBroken: 2, full: 1500, erased: true, wiped: true, closed: "closed" });
});
