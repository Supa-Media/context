// A save's rows land together on the Workers runtime (`allOrNone`, src/texStore/objects.js): the real `transactionSync`,
// alone and inside another, with a second chunk that fails.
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
import { allOrNone, CHUNK_BYTES, texObjects } from "./src/texStore/objects.js";
import { workspaceFacts } from "./src/workspaceStore/facts.js";
import { workspaceRows } from "./src/workspaceStore/rows.js";
import { propertyEdit } from "../../packages/sdk/propertyEdit.js";

export class Notes {
  constructor(state) { this.state = state; }
  async query() {
    const real = this.state.storage.sql;
    const cursors = [];
    const sql = { exec: (...args) => {
      const cursor = real.exec(...args);
      cursors.push(cursor);
      return cursor;
    } };
    const candidates = Array.from({ length: 500 }, (_, i) => ({
      path: "tasks/" + i + ".md",
      noteId: "0199a000-0000-7000-8001-" + String(i).padStart(12, "0"),
    }));
    const rows = workspaceRows(sql);
    const objects = texObjects(sql, { together: allOrNone(this.state.storage) });
    const facts = workspaceFacts(sql, objects);
    rows.put(candidates.map((row, i) => ({ ...row, id: "t" + i, kind: "file", at: 1 })));
    for (const [i, row] of candidates.entries()) {
      await objects.put("notes/" + row.noteId + ".md", "---\\nprice: " + (500 - i) + "\\n---\\n");
    }
    facts.linkIndexCurrent();
    const page = async cursor => {
      cursors.length = 0;
      const answer = await facts.queryNotes({
        folder: "tasks", candidates, query: { sort: { price: "asc" }, limit: 10, cursor },
      }, () => true, () => true);
      return {
        first: answer.page.rows[0].properties.price,
        next: answer.page.nextCursor,
        reads: cursors.reduce((n, c) => n + c.rowsRead, 0),
        writes: cursors.reduce((n, c) => n + c.rowsWritten, 0),
      };
    };
    const first = await page();
    return Response.json([first, await page(first.next)]);
  }
  async edit() {
    const real = this.state.storage.sql;
    const cursors = [];
    const sql = { exec: (...args) => {
      const cursor = real.exec(...args);
      cursors.push(cursor);
      return cursor;
    } };
    const id = "0199a000-0000-7000-8000-000000000001";
    const key = "notes/" + id + ".md";
    workspaceRows(sql).put([{ id: "n1", path: "projects/plan.md", kind: "file", noteId: id, at: 10 }]);
    const objects = texObjects(sql, { together: allOrNone(this.state.storage), project: (k, saved) => facts.projectBody(k, saved) });
    const facts = workspaceFacts(sql, objects);
    const initial = "---\\nstatus: ready\\n---\\n" + Array.from({ length: 2000 }, (_, i) => "[[ref" + i + "]]").join(" ");
    const first = await objects.put(key, initial);
    const patch = propertyEdit.apply(initial, [["status", "done"]]);
    const links = real.exec("SELECT count(*) AS n FROM ws_links WHERE key = ?", key).one().n;
    cursors.length = 0;
    const next = await objects.put(key, patch.text, { onlyIf: { etagMatches: first.etag } });
    return Response.json({
      links,
      changed: next.etag !== first.etag,
      reads: cursors.reduce((n, c) => n + c.rowsRead, 0),
      writes: cursors.reduce((n, c) => n + c.rowsWritten, 0),
    });
  }
  async fetch(request) {
    if (new URL(request.url).pathname === "/query") return this.query();
    if (new URL(request.url).pathname === "/edit") return this.edit();
    const real = this.state.storage.sql;
    let failing = false;
    let written = 0;
    const sql = { exec: (text, ...binds) => {
      if (failing && /^\\s*INSERT INTO chunks\\b/.test(text) && binds[1] === 1) throw new Error("the second chunk failed");
      const cursor = real.exec(text, ...binds);
      written += cursor.rowsWritten;
      return cursor;
    } };
    const objects = texObjects(sql, { together: allOrNone(this.state.storage) });
    const filled = (byte) => new Uint8Array(2 * CHUNK_BYTES + 9).fill(byte);
    const is = (byte) => objects.get("notes/a.md").body.every((one) => one === byte);
    await objects.put("notes/a.md", filled(1));
    const { etag } = objects.head("notes/a.md");
    const out = {};
    failing = true;
    out.alone = await objects.put("notes/a.md", filled(2)).then(() => "saved", (error) => error.message);
    out.aloneWhole = is(1) && objects.head("notes/a.md").etag === etag;
    this.state.storage.transactionSync(() => {
      objects.putPrepared("notes/b.md", new Uint8Array([7]), "b");
      try { objects.putPrepared("notes/a.md", filled(2), "c"); } catch (error) { out.inside = error.message; }
    });
    out.insideWhole = is(1) && objects.head("notes/a.md").etag === etag;
    out.beside = objects.head("notes/b.md")?.etag;
    failing = false;
    await objects.put("notes/a.md", filled(3));
    out.after = is(3);
    await objects.put("notes/c.md", "one");
    written = 0;
    await objects.put("notes/c.md", "two");
    out.written = written;
    return Response.json(out);
  }
}
export default { fetch: (request, env) => env.NOTES.get(env.NOTES.idFromName("w")).fetch(request) };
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
      durableObjects: { NOTES: { className: "Notes", useSQLite: true } },
    }),
  );
});
after(() => mf?.dispose());

test("a save whose second chunk fails leaves the note whole, and a save still writes its two rows", async () => {
  const answer = await (await mf.dispatchFetch("https://notes.invalid/")).json();
  assert.deepEqual(answer, {
    alone: "the second chunk failed",
    aloneWhole: true,
    inside: "the second chunk failed",
    insideWhole: true,
    beside: "b",
    after: true,
    written: 2,
  });
});

test("saving a status on a note with 2,000 links has a fixed storage budget", async () => {
  const cost = await (await mf.dispatchFetch("https://notes.invalid/edit")).json();
  if (process.env.SHOW) console.log(cost);
  assert.equal(cost.links, 2000);
  assert.ok(cost.changed);
  assert.ok(cost.writes <= 5 && cost.reads <= 15, JSON.stringify(cost));
});

test("the next ten prices read page keys only on Workers SQLite", async () => {
  const [first, second] = await (await mf.dispatchFetch("https://notes.invalid/query")).json();
  if (process.env.SHOW) console.log(first, second);
  assert.equal(first.first, "1");
  assert.equal(second.first, "11");
  assert.equal(first.writes + second.writes, 0);
  assert.ok(first.reads >= 500 && first.reads <= 3050, JSON.stringify(first));
  assert.ok(second.reads <= 30, JSON.stringify(second));
});
