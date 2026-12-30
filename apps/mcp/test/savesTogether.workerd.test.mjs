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
export class Notes {
  constructor(state) { this.state = state; }
  async fetch() {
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
