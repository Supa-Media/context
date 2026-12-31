// Whether a table exists, asked without reading the schema (SUPA-399, `src/workspaceStore/hasTable.js`): the same answer
// as the by-name lookup in `sqlite_master` it replaced, at no rows read on the Workers runtime.
//
// Sabotage, confirmed: with `hasTable` asking `sqlite_master` again, the runtime case and the source check fail; with a
// remembered answer, the dropped table and the rolled-back one fail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { gatewayFolders } from "../../../scripts/gatewayFolders.mjs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hasTable } from "../src/workspaceStore/hasTable.js";
import { durableSqlite } from "./durableSqlite.mjs";

const MCP = join(dirname(fileURLToPath(import.meta.url)), "..");
const byName = (sql, name) => sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", name).toArray().length > 0;

test("answers as the schema does, through every way a table comes and goes", () => {
  const { sql, transact } = durableSqlite();
  const both = (name, expected, when) => {
    assert.equal(byName(sql, name), expected, `${name}, ${when}: the schema`);
    assert.equal(hasTable(sql, name), expected, `${name}, ${when}`);
  };
  both("ws_decisions", false, "never made");
  sql.exec("CREATE TABLE ws_decisions (id TEXT PRIMARY KEY, record TEXT)");
  sql.exec("CREATE INDEX ws_decisions_record ON ws_decisions (record)");
  both("ws_decisions", true, "made, with no rows");
  both("ws_decisions_record", false, "an index is not a table");
  both("ws_decision", false, "part of a name");
  both("ws_decisions'; --", false, "a name with a quote");
  sql.exec("DROP TABLE ws_decisions");
  both("ws_decisions", false, "dropped");
  assert.throws(() =>
    transact(() => {
      sql.exec("CREATE TABLE ws_card_left (path TEXT PRIMARY KEY)");
      both("ws_card_left", true, "inside the transaction");
      throw new Error("undo");
    }),
  );
  both("ws_card_left", false, "rolled back");
  sql.exec("CREATE VIRTUAL TABLE ws_words USING fts5(body)");
  both("ws_words", true, "a word table");
});

test("no gateway code looks a table up by name in the schema", () => {
  const files = gatewayFolders().flatMap((folder) => readdirSync(join(MCP, "../..", folder), { recursive: true }).filter((file) => file.endsWith(".js")).map((file) => join(folder, file)));
  assert.ok(files.length > 500, "the source was found");
  const lookups = files.filter((file) => /sqlite_master WHERE type = 'table' AND name =/.test(readFileSync(join(MCP, "../..", file), "utf8")));
  assert.deepEqual(lookups, [], "use hasTable (workspaceStore/hasTable.js)");
});

const WORKER = `
import { hasTable } from "./src/workspaceStore/hasTable.js";
export class Store {
  constructor(state) { this.sql = state.storage.sql; }
  async fetch() {
    for (let i = 0; i < 100; i += 1) this.sql.exec("CREATE TABLE IF NOT EXISTS t" + i + " (id TEXT PRIMARY KEY, a, b)");
    let read = 0;
    const cursors = [];
    const counted = { exec: (...args) => { const cursor = this.sql.exec(...args); cursors.push(cursor); return cursor; } };
    const answers = [hasTable(counted, "t0"), hasTable(counted, "t99"), hasTable(counted, "none")];
    for (const cursor of cursors) read += cursor.rowsRead;
    const old = this.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", "t99");
    old.toArray();
    return Response.json({ answers, read, before: old.rowsRead });
  }
}
export default { fetch: (request, env) => env.STORE.get(env.STORE.idFromName("one")).fetch(request) };
`;

test("on the Workers runtime it reads no rows, where the lookup by name read the whole schema", async () => {
  const fromWrangler = createRequire(createRequire(join(MCP, "package.json")).resolve("wrangler/package.json"));
  const { build } = fromWrangler("esbuild");
  const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");
  const built = await build({ stdin: { contents: WORKER, resolveDir: MCP, loader: "js" }, bundle: true, write: false, format: "esm", target: "es2022" });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: built.outputFiles[0].text,
      compatibilityDate: "2026-08-01",
      durableObjects: { STORE: { className: "Store", useSQLite: true } },
    }),
  );
  try {
    const seen = await (await mf.dispatchFetch("http://store/")).json();
    assert.deepEqual(seen.answers, [true, true, false]);
    assert.equal(seen.read, 0);
    assert.ok(seen.before >= 100, `the lookup by name read ${seen.before}`);
  } finally {
    await mf.dispose();
  }
});
