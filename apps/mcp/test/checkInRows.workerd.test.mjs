// What one bot's check-in reads in a workspace the size of a busy real one, on the Workers runtime, where a cursor says
// how many rows it read (2026-12-25: a permission lookup made once a project took a check-in from about 22,000 rows to
// 590,000 in production, and every test passed, because their workspaces hold a dozen notes). Fake values only.
//
// The sizes matter: 172 projects of which 40 have nobody, 30 bots of 4 people, 24,000 notes and 16,000 access rows.
// One person's grants cost a read of every access row, so four people are most of what is left.
//
// Sabotage, confirmed: `readers` in `projectLadder.js` keyed by the bot, not its person → 489,000 rows, and this fails.
// Before context#2180 (a reader a project) it was 19.9 million.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MCP = join(dirname(fileURLToPath(import.meta.url)), "..");
const fromWrangler = createRequire(createRequire(join(MCP, "package.json")).resolve("wrangler/package.json"));
const { build } = fromWrangler("esbuild");
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");

/** Rows one check-in may read. It reads about 73,000; raise this only with the reason, in the same pull request. */
const MOST_ROWS = 90_000;

const WORKER = `
import { WorkspaceStore as Real } from "./src/workspaceStore.js";
import { workspaceClient } from "./src/workspaceStore/api.js";
import { commentPings } from "./src/workspaceStore/commentPings.js";

const BOTS = 30, PEOPLE = 4, PROJECTS = 172, UNASSIGNED = 40, PROJECT_FILES = 6_000, NOTES = 18_000, ACCESS_ROWS = 16_000;
let seen = null;
const over = (target, own) => new Proxy(target, {
  get(of, key) {
    if (key in own) return own[key];
    const value = Reflect.get(of, key, of);
    return typeof value === "function" ? value.bind(of) : value;
  },
});
export class WorkspaceStore extends Real {
  constructor(state, env) {
    const real = state.storage.sql;
    const sql = over(real, { exec: (query, ...binds) => {
      const cursor = real.exec(query, ...binds);
      seen?.push([query, cursor]);
      return cursor;
    } });
    super(over(state, { storage: over(state.storage, { sql }) }), env);
  }
  async fetch(request) {
    if (new URL(request.url).pathname !== "/measure") return await super.fetch(request);
    await this.fill();
    const client = workspaceClient({ WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: (each) => super.fetch(each) }) } }, "ws_big");
    const check = () => client.botsCheck({ bot: "bot0", once: true, work: true, scope: "team", groups: [], audience: "member", userId: "acct-p0" });
    await check();
    seen = [];
    const answer = await check();
    const heaviest = new Map();
    let rows = 0;
    for (const [query, cursor] of seen) {
      rows += cursor.rowsRead;
      const kept = heaviest.get(query) ?? { times: 0, rows: 0 };
      heaviest.set(query, { times: kept.times + 1, rows: kept.rows + cursor.rowsRead });
    }
    seen = null;
    const top = [...heaviest].sort((a, b) => b[1].rows - a[1].rows).slice(0, 3).map(([query, { times, rows }]) => rows + " rows in " + times + " runs of " + query.replace(/\\s+/g, " ").slice(0, 120));
    return Response.json({ rows, top, unassigned: answer.projects.filter((project) => project.unassigned).length });
  }
  async fill() {
    const { rows, members, access, objects, sql } = this.ready();
    const bots = Array.from({ length: BOTS }, (_, index) => "bot" + index);
    const people = Array.from({ length: PEOPLE }, (_, index) => "p" + index);
    rows.pinWorkspace("ws_big");
    rows.setHome("object");
    rows.setEncryption("none");
    rows.markBackfilled(1);
    rows.putRules({ etag: "m.1", accessVersion: 1, folders: ["areas", "organization", "projects", "bots", "notes"].map((prefix) => ({ prefix, visibility: "team" })), notes: [] }, "member");
    members.setHome("object");
    members.put("members", people.map((person, index) => ({ userId: "acct-" + person, personalWorkspaceId: "ws_" + person, role: index === 0 ? "owner" : "editor", groups: [], at: 1 })));
    const pings = commentPings(sql);
    for (const person of people) pings.learn("@" + person, "acct-" + person);
    access.put({ version: 1, rows: [], pending: [] });
    const folders = new Set();
    let at = 1;
    const put = async (path, ...front) => {
      const parts = path.split("/").slice(0, -1);
      for (let depth = 1; depth <= parts.length; depth++) {
        const folder = parts.slice(0, depth).join("/");
        if (!folders.has(folder)) rows.put([{ id: "folder-" + folders.add(folder).size, path: folder, kind: "folder", at: 1 }]);
      }
      const noteId = "0199a000-0000-7000-8000-" + String((at += 1)).padStart(12, "0");
      const storageKey = "notes/" + noteId + ".md";
      const body = ["---", ...front, "---", "# Note"].join("\\n");
      const { etag } = await objects.put(storageKey, body);
      rows.put([{ id: "row-" + noteId, path, noteId, storageKey, uploaded: 1, size: body.length, kind: "file", etag, at }]);
    };
    await put("areas/about.md", "role: areas");
    for (const [index, person] of people.entries()) await put("areas/people/" + person + ".md", "kind: person", 'handle: "@' + person + '"', "delegate: bot" + index);
    await put("organization/positions/lead/about.md", "kind: human", "actor: acct-p0", "pos: pos-1", "title: Lead");
    for (const [index, bot] of bots.entries()) {
      const owner = people[index % PEOPLE];
      await put("organization/positions/seat-" + bot + "/about.md", "kind: bot", "actor: " + bot, "pos: pos-" + (index + 2), "reports_to: pos-1", "title: Seat " + bot);
      await put("bots/" + owner + "/" + bot + "/about.md", "holder: " + bot, "kind: agent", "bot: " + bot, "mail_name: " + bot, 'belongs_to: "@' + owner + '"');
    }
    for (let index = 0; index < PROJECTS; index++) {
      const free = index < UNASSIGNED;
      await put("projects/p" + index + "/about.md", "title: P" + index, "status: " + (free ? "backlog" : "in progress"), "owner: " + bots[index % BOTS], ...(free ? [] : ["assignee: " + bots[(index + 1) % BOTS]]));
    }
    // The rest of the tree and its access rows, as rows alone: a check-in walks past them and opens none.
    const many = "WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x + 1 FROM n WHERE x < ? - 1) ";
    const notes = (folder, count) => sql.exec(many + "INSERT INTO ws_rows (id, note_id, path, kind, storage_key, etag, size, uploaded, at) SELECT ? || x, ? || x, ? || x || '.md', 'file', 'notes/' || ? || x || '.md', 'e', 1, 1, 1 FROM n", count, folder, folder, folder, folder);
    notes("projects/p0/n", PROJECT_FILES);
    notes("notes/n", NOTES);
    sql.exec(many + "INSERT INTO ws_access (token, kind, path, base, grantees) SELECT 'notes/n' || x, 'file', 'notes/n' || x || '.md', 'team', '[]' FROM n", ACCESS_ROWS);
  }
}
export default { fetch: (request, env) => env.WORKSPACE_STORE.get(env.WORKSPACE_STORE.idFromName("ws_big")).fetch(request) };
`;

test("a check-in in a big workspace reads a bounded number of rows", async (t) => {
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
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-08-01",
      compatibilityFlags: ["nodejs_compat"],
      bindings: { GATEWAY_SECRET: "a".repeat(32), CONTEXT_MAIL_ROWS: "on", CONTEXT_UNIFIED_INBOX: "on", CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_ACTOR_LINKS: "on", CONTEXT_POSITION_NUMBERS: "on", CONTEXT_PROJECT_INDEX: "serve" },
      durableObjects: { WORKSPACE_STORE: { className: "WorkspaceStore", useSQLite: true } },
    }),
  );
  t.after(() => mf.dispose());
  const { rows, top, unassigned } = await (await mf.dispatchFetch("https://local.invalid/measure")).json();
  if (process.env.SHOW) console.log(rows, top);
  assert.ok(unassigned > 0, "the bot is asked to assign some, so their ladders were read");
  assert.ok(rows < MOST_ROWS, `a check-in read ${rows} rows, over ${MOST_ROWS}. Most of them:\n${top.join("\n")}`);
});
