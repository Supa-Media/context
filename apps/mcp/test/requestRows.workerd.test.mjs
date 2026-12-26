// What the common requests read in a workspace the size of a busy real one, on the Workers runtime, where a cursor says
// how many rows it read. On 2026-12-25 a permission lookup made once a project took a bot's check-in from about 22,000
// rows to 590,000 in production, then to a million. Every test passed, because their workspaces hold a dozen notes, and
// `scripts/check-do-sqlite-scans.mjs` passed too: it finds a new full scan, not an old one run more often. This counts
// what a whole request reads, so either fails here. Fake values only.
//
// The sizes matter: 172 projects of which 40 have nobody, 30 bots of 4 people, 1,200 asks in mail, 24,000 notes and
// 16,000 access rows, with 60,000 bot events and 40,000 obligation events. Each request is measured right after a note is saved, as it would be in a busy workspace.
//
// Not covered: text search (its engine is WebAssembly, which this bundle leaves out), saves, alarms and open sockets.
// `context_calls` counts those in production.
//
// Sabotage, confirmed: `readers` in `projectLadder.js` keyed by the bot, not its person, fails "a bot checks in".
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MCP = join(dirname(fileURLToPath(import.meta.url)), "..");
const fromWrangler = createRequire(createRequire(join(MCP, "package.json")).resolve("wrangler/package.json"));
const { build } = fromWrangler("esbuild");
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");

/**
 * The most rows each request may read, about a quarter over what it reads today. A request over its limit fails with the
 * statements that read most. Raise one only with the reason, in the same pull request; lower it when a request gets cheaper.
 */
const MOST_ROWS = {
  "a bot checks in": 90_000,
  "what waits for a bot": 1_200,
  "opening the workspace": 50,
  "opening a note": 50,
  "opening a folder": 500,
  "a page of the file list": 6_500,
  "the file tree": 50,
  "the project list": 3_000,
  "one note's facts": 50,
  "the lifecycle check": 50,
  "a search": 1_000,
  "the bots page": 1_200,
  "the bots' work log": 1_700,
  "the list of asks": 12_500,
  "the live office": 8_000,
};

const WORKER = `
import { WorkspaceStore as Real } from "./src/workspaceStore.js";
import { workspaceClient } from "./src/workspaceStore/api.js";
import mail from "../../packages/shared/src/mail.cjs";
import { indexPositionLine } from "./src/workspaceStore/positionMail.js";
import { commentPings } from "./src/workspaceStore/commentPings.js";

const BOTS = 30, PEOPLE = 4, PROJECTS = 172, UNASSIGNED = 40, PROJECT_FILES = 6_000, NOTES = 18_000, ACCESS_ROWS = 16_000, MAIL_NOTES = 60, ASKS_EACH = 20, OLD_EVENTS = 40_000, BOT_EVENTS = 60_000, OBLIGATION_EVENTS = 40_000;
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
    const who = { scope: "team", groups: [], audience: "member", userId: "acct-p0" };
    const requests = {
      "a bot checks in": () => client.botsCheck({ bot: "bot0", once: true, work: true, ...who }),
      "what waits for a bot": () => client.mail.waiting({ bot: "bot0", ...who }),
      "opening the workspace": () => client.open("acct-p0"),
      "opening a note": () => client.rows.lookup({ paths: ["projects/p3/about.md"], withBody: true, ...who }),
      "opening a folder": () => client.rows.manifest({ folder: "projects", depth: 1, ...who }),
      "a page of the file list": () => client.rows.files({ limit: 1000 }),
      "the file tree": () => client.rows.tree({ ...who }),
      "the project list": () => client.facts({ ask: "projectList", index: "serve", ...who }),
      "one note's facts": () => client.facts({ ask: "props", paths: ["projects/p3/about.md"], ...who }),
      "the lifecycle check": () => client.lifecycle.stale({ ...who }),
      "a search": () => client.search([{ table: "notes_team_fts", match: '"note"', prefix: "", limit: 20 }]),
      "the bots page": () => client.botsState({ ...who, scorecards: true }),
      "the bots' work log": () => client.obligationLog({ window: "7d", ...who }),
      "the list of asks": () => client.asks.list({ ...who, handles: ["p0"] }),
      "the live office": () => client.orgLive({ ...who }),
    };
    // The word index is built, as it is in a workspace in use. Rows alone have no words, so they don't wait for it.
    await client.searchBuild();
    this.ready().sql.exec("DELETE FROM ws_search_dirty_rows WHERE id LIKE 'projects/%' OR id LIKE 'notes/%'");
    while ((await client.searchBuild()).waiting > 0);
    const answers = {};
    for (const [name, ask] of Object.entries(requests)) {
      await ask();
      // Something is always being saved in a busy workspace, so nothing kept from the last call may be counted on.
      await this.put("projects/p" + (PROJECTS - 1) + "/about.md", "title: Saved before " + name, "status: in progress", "owner: bot1", "assignee: bot2");
      seen = [];
      const answer = await ask();
      const heaviest = new Map();
      let rows = 0;
      for (const [query, cursor] of seen) {
        rows += cursor.rowsRead;
        const kept = heaviest.get(query) ?? { times: 0, rows: 0 };
        heaviest.set(query, { times: kept.times + 1, rows: kept.rows + cursor.rowsRead });
      }
      seen = null;
      const top = [...heaviest].sort((a, b) => b[1].rows - a[1].rows).slice(0, 3).map(([query, { times, rows }]) => rows + " rows in " + times + " runs of " + query.replace(/\\s+/g, " ").slice(0, 120));
      answers[name] = { rows, top, size: JSON.stringify(answer ?? null).length };
    }
    return Response.json(answers);
  }
  async fill() {
    const { rows, members, access, objects, sql, areaRoutines } = this.ready();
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
    const ids = new Map();
    let at = 1;
    const put = this.put = async (path, ...front) => {
      const parts = path.split("/").slice(0, -1);
      for (let depth = 1; depth <= parts.length; depth++) {
        const folder = parts.slice(0, depth).join("/");
        if (!folders.has(folder)) rows.put([{ id: "folder-" + folders.add(folder).size, path: folder, kind: "folder", at: 1 }]);
      }
      at += 1;
      if (!ids.has(path)) ids.set(path, "0199a000-0000-7000-8000-" + String(ids.size + 1).padStart(12, "0"));
      const noteId = ids.get(path);
      const storageKey = "notes/" + noteId + ".md";
      const body = typeof front[0] === "object" ? front[0].body : ["---", ...front, "---", "# Note"].join("\\n");
      const { etag } = await objects.put(storageKey, body);
      rows.put([{ id: "row-" + noteId, path, noteId, storageKey, uploaded: 1, size: body.length, kind: "file", etag, at }]);
      return noteId;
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
      await put("projects/p" + index + "/about.md", "id: BIG-" + (index + 1), "title: P" + index, "status: " + (free ? "backlog" : "in progress"), "owner: " + bots[index % BOTS], ...(free ? [] : ["assignee: " + bots[(index + 1) % BOTS]]));
    }
    let minute = Date.now() - 86_400_000;
    for (let index = 0; index < MAIL_NOTES; index++) {
      let text = "# Mail\\n";
      for (let n = 0; n < ASKS_EACH; n++) {
        const made = mail.appendMail(text, { from: bots[(index + 1) % BOTS], to: "role:pos-" + (index % 2 === 0 ? 1 : 2), at: new Date((minute += 30_000)).toISOString(), mailKind: "ask", text: "[topic: T" + n + "] Is BIG-" + (n + 1) + " done?" });
        for (const change of made.changes) text = text.slice(0, change.from) + change.insert + text.slice(change.to);
      }
      const path = "bots/p0/bot0/mail/n" + index + ".md";
      const noteId = await put(path, { body: text });
      for (const line of mail.parseMail(text).events) indexPositionLine(sql, areaRoutines.bots, noteId, line, { orgCore: { hold: [] }, path });
    }
    // The rest of the tree and its access rows, as rows alone: a check-in walks past them and opens none.
    const many = "WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x + 1 FROM n WHERE x < ? - 1) ";
    const notes = (folder, count) => sql.exec(many + "INSERT INTO ws_rows (id, note_id, path, kind, storage_key, etag, size, uploaded, at) SELECT ? || x, ? || x, ? || x || '.md', 'file', 'notes/' || ? || x || '.md', 'e', 1, 1, 1 FROM n", count, folder, folder, folder, folder);
    notes("projects/p0/n", PROJECT_FILES);
    notes("notes/n", NOTES);
    // What each bot read and answered over the last year, none of it recent.
    sql.exec(many + "INSERT INTO ws_bot_events (bot, event, note_key, note, at) SELECT 'bot' || (x % ?), CASE x % 2 WHEN 0 THEN 'read' ELSE 'answered' END, 'notes/n' || x || '.md', 'notes/n' || x || '.md', ? + x FROM n", OLD_EVENTS, BOTS, Date.now() - 200 * 86_400_000);
    // A month of the bots' mail events and a week of their obligations, more than @supa wrote (2026-12-26).
    const day = 86_400_000;
    sql.exec(many + "INSERT INTO ws_bot_events (bot, event, note_key, note, mail_kind, addressed, at) SELECT 'bot' || (x % " + BOTS + "), CASE x % 2 WHEN 0 THEN 'asked' ELSE 'answered' END, 'ev' || (x / 2), 'projects/p1/about.md', 'ask', 'one', ? + x * 40000 FROM n", BOT_EVENTS, Date.now() - 29 * day);
    sql.exec(many + "INSERT INTO ws_obligation_events (event, obligation_id, obligation_kind, bot, source_path, at) SELECT CASE x % 2 WHEN 0 THEN 'opened' ELSE 'fulfilled' END, 'ob' || (x / 2), 'mail', 'bot' || (x % " + BOTS + "), 'projects/p1/about.md', ? + x * 14000 FROM n", OBLIGATION_EVENTS, Date.now() - 6.9 * day);
    sql.exec(many + "INSERT INTO ws_access (token, kind, path, base, grantees) SELECT 'notes/n' || x, 'file', 'notes/n' || x || '.md', 'team', '[]' FROM n", ACCESS_ROWS);
  }
}
export default { fetch: (request, env) => env.WORKSPACE_STORE.get(env.WORKSPACE_STORE.idFromName("ws_big")).fetch(request) };
`;

test("each common request in a big workspace reads a bounded number of rows", async (t) => {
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
  const answers = await (await mf.dispatchFetch("https://local.invalid/measure")).json();
  if (process.env.SHOW) for (const [name, { rows, size, top }] of Object.entries(answers)) console.log(`${name}: ${rows} rows, ${size} characters\n  ${top.join("\n  ")}`);
  assert.deepEqual(Object.keys(answers).sort(), Object.keys(MOST_ROWS).sort(), "every request measured has a limit, and every limit a request");
  const over = Object.entries(answers).filter(([name, { rows }]) => rows > MOST_ROWS[name]);
  assert.equal(over.length, 0, over.map(([name, { rows, top }]) => `${name}: ${rows} rows, over its ${MOST_ROWS[name]}. Most of them:\n  ${top.join("\n  ")}`).join("\n"));
});
