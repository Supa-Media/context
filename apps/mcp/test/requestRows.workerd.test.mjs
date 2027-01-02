// What the common requests read in a workspace the size of a busy real one, on the Workers runtime, where a cursor says
// how many rows it read. On 2026-12-25 a permission lookup made once a project took a bot's check-in from about 22,000
// rows to 590,000 in production, then to a million. Every test passed, because their workspaces hold a dozen notes, and
// `scripts/check-do-sqlite-scans.mjs` passed too: it finds a new full scan, not an old one run more often. This counts
// what a whole request reads, so either fails here. Fake values only.
//
// The sizes matter: 172 projects of which 40 have nobody, 300 more inside them, 30 bots of 4 people, 400 areas, 1,200 asks in
// mail, 24,000 notes and 16,000 access rows. Each request is measured right after a note is saved, as it would be in a busy workspace.
//
// Not covered: text search (its engine is WebAssembly, which this bundle leaves out), saves, other alarms and open sockets.
// `context_calls` counts those in production.
//
// The live office is asked for once a minute by every open window, so it is measured with a month of history: 45,000 bot
// lines, 40,000 lines of asks and a check-in every five minutes. It read 73,000 rows a refresh and a replay 582,000
// before (SUPA-460, SUPA-474) (Seyi, 2026-12-26: "make sure you arent blowing up the DO").
//
// Sabotage, confirmed: `readers` in `projectLadder.js` keyed by the bot, not its person, fails "a bot checks in". Reading the org
// chart from its notes each time (`orgTables.js`) fails "a bot checks in" and "the list of asks".
// `sentBy` in `askStates.js` reading every open ask, as it did, fails "a bot checks in"; so does a check-in outside `askedOnce`.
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
  "a bot checks in": 24_500,
  "what waits for a bot": 1_400,
  "opening the workspace": 50,
  "opening a note": 50,
  "opening a folder": 800,
  "a page of the file list": 6_500,
  "the file tree": 50,
  "the project list": 3_000,
  "one area's projects": 4_000,
  "one note's facts": 50,
  "the lifecycle check": 50,
  "a moved project's links": 1_500,
  "a search": 1_400,
  "the bots page": 1_300,
  // The week's events are held in memory; what is left is where each of 3,000 notes is now, 3 rows a note.
  "the bots' work log": 13_000,
  "the list of asks": 11_000,
  "the stall alerts": 5_000,
  "the organization page's areas": 600,
  "the organization page's bot cards": 100,
  "the live office": 9_000,
  "the live office, the week counted again": 33_000,
  "the office replayed, the last day": 22_000,
  "the office replayed, 29 days ago": 66_000,
};

const WORKER = `
import { WorkspaceStore as Real } from "./src/workspaceStore.js";
import { workspaceClient } from "./src/workspaceStore/api.js";
import mail from "../../packages/shared/src/mail.cjs";
import { appsOff } from "./src/workspaceStore/appsOff.js";
import { logCheck } from "./src/workspaceStore/botCheckLog.js";
import { indexPositionLine } from "./src/workspaceStore/positionMail.js";
import { commentPings } from "./src/workspaceStore/commentPings.js";

const BOTS = 30, PEOPLE = 4, PROJECTS = 172, UNASSIGNED = 40, PARTS = 300, PROJECT_FILES = 6_000, AREAS = 400, NOTES = 18_000, ACCESS_ROWS = 16_000, MAIL_NOTES = 60, ASKS_EACH = 20, OLD_EVENTS = 40_000, OPEN_ASKS = 3_000;
const DAY = 86_400_000, OFFICE_DAYS = 30, BOT_LINES = 45_000, ASK_LINES = 40_000;
let seen = null, later = 0, ahead = 0;
// What the object keeps for a moment (the bots' cards, 2 seconds) is past it at every count, never only on a slow machine.
const clock = Date.now;
Date.now = () => clock() + ahead;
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
      "a bot checks in": () => client.botsCheck({ bot: "bot0", work: true, ...who }),
      "what waits for a bot": () => client.mail.waiting({ bot: "bot0", ...who }),
      "opening the workspace": () => client.open("acct-p0"),
      "opening a note": () => client.rows.lookup({ paths: ["projects/p3/about.md"], withBody: true, ...who }),
      "opening a folder": () => client.rows.manifest({ folder: "projects", depth: 1, ...who }),
      "a page of the file list": () => client.rows.files({ limit: 1000 }),
      "the file tree": () => client.rows.tree({ ...who }),
      "the project list": () => client.facts({ ask: "projectList", index: "serve", ...who }),
      "one area's projects": () => client.facts({ ask: "areaProjects", area: "areas/a0", ...who }),
      "one note's facts": () => client.facts({ ask: "props", paths: ["projects/p3/about.md"], ...who }),
      "the lifecycle check": () => client.lifecycle.stale({ ...who }),
      "a moved project's links": () => client.factRows({ ask: "moveLinks", sources: ["projects/p3/about.md"], names: ["about"], shared: ["about"], folders: ["projects/p3"] }),
      "a search": () => client.search([{ table: "notes_team_fts", match: '"note"', prefix: "", limit: 20 }]),
      "the bots page": () => client.botsState({ ...who, scorecards: true }),
      "the bots' work log": () => client.obligationLog({ window: "7d", ...who }),
      "the list of asks": () => client.asks.list({ ...who, handles: ["p0"] }),
      // Not a request: the object's own alarm, after every save of a project's page.
      "the stall alerts": () => this.ready().apps.of("projects").app.projectStalls.run(),
      // What the page asks the object for besides each position's own note.
      "the organization page's areas": () => client.facts({ ask: "orgAreas", ...who }),
      "the organization page's bot cards": () => client.rows.manifest({ folder: "bots", only: "abouts", ...who }),
      "the live office": () => client.orgLive({ ...who }),
      "the live office, the week counted again": async () => {
        const now = Date.now;
        Date.now = () => now() + (later += 11 * 60_000);
        try {
          return await client.orgLive({ ...who });
        } finally {
          Date.now = now;
        }
      },
      "the office replayed, the last day": () => client.orgLive({ ...who, from: Date.now() - DAY, to: Date.now() }),
      "the office replayed, 29 days ago": () => client.orgLive({ ...who, from: Date.now() - 29 * DAY, to: Date.now() - 28 * DAY }),
    };
    // The word index is built, as it is in a workspace in use. Rows alone have no words, so they don't wait for it.
    await client.searchBuild();
    this.ready().sql.exec("DELETE FROM ws_search_dirty_rows WHERE id LIKE 'projects/%' OR id LIKE 'notes/%'");
    while ((await client.searchBuild()).waiting > 0);
    const answers = {};
    for (const [name, ask] of Object.entries(requests)) {
      if (name === "the bots page") this.fillOffice();
      await ask();
      // Something is always being saved in a busy workspace, so nothing kept from the last call may be counted on.
      await this.put("projects/p" + (PROJECTS - 1) + "/about.md", "title: Saved before " + name, "status: in progress", "owner: bot1", "assignee: bot2");
      ahead += 3_000;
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
  // Filled in only when the bots page and the office are measured, so the other requests keep their own numbers.
  fillOffice() {
    const { sql } = this.ready();
    const many = "WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x + 1 FROM n WHERE x < ? - 1) ";
    // A month of the office's history: every bot's lines and check-ins (one every five minutes), and each ask opened and
    // answered. Real names repeat, so the notes they sit in do too.
    const month = OFFICE_DAYS * DAY, start = Date.now() - month;
    sql.exec(many + "INSERT INTO ws_bot_events (bot, event, note_key, note, mail_kind, sender, at) SELECT 'bot' || (x % 30), CASE x % 4 WHEN 0 THEN 'read' WHEN 1 THEN 'answered' ELSE 'asked' END, 'notes/n' || (x % 3000), 'notes/n' || (x % 3000) || '.md', 'ask', 'bot' || ((x + 1) % 30), ? + x * ? FROM n", BOT_LINES, start, Math.floor(month / BOT_LINES));
    logCheck(sql, "bot0", start);
    sql.exec(many + "INSERT OR IGNORE INTO ws_bot_check_log (bot, at) SELECT 'bot' || (x % 30), ? + (x / 30) * 300000 FROM n", 30 * OFFICE_DAYS * 288, start);
    const between = Math.floor(month / (ASK_LINES / 2));
    sql.exec(many + "INSERT INTO ws_obligation_events (event, obligation_id, obligation_kind, bot, note_id, source_path, opened_at, at) SELECT CASE x % 2 WHEN 0 THEN 'opened' ELSE 'fulfilled' END, 'ask' || (x / 2), 'mail', 'bot' || (x / 2 % 30), 'notes/n' || (x / 2 % 3000), 'notes/n' || (x / 2 % 3000) || '.md', ? + (x / 2) * ?, ? + (x / 2) * ? + (x % 2) * 3600000 FROM n", ASK_LINES, start, between, start, between);
  }
  async fill() {
    const { rows, members, access, objects, sql, areaRoutines } = this.ready();
    appsOff(sql, { offAtFirst: () => false }).told([], ["projects"]);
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
    // Projects inside projects: most rows of the projects table, and none of them listed at a check-in.
    for (let index = 0; index < PARTS; index++) await put("projects/p" + (index % PROJECTS) + "/part" + index + "/about.md", "title: Part " + index, "status: in progress", "owner: " + bots[index % BOTS]);
    let minute = Date.now() - 86_400_000;
    for (let index = 0; index < MAIL_NOTES; index++) {
      let text = "# Mail\\n";
      for (let n = 0; n < ASKS_EACH; n++) {
        const made = mail.appendMail(text, { from: bots[(index + 1) % BOTS], to: "role:pos-" + (index % 2 === 0 ? 1 : 2), at: new Date((minute += 30_000)).toISOString(), mailKind: "ask", text: "[topic: BIG-" + (n + 1) + " T" + n + "] Is BIG-" + (n + 1) + " done?" });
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
    // More areas, each with a page the org chart is read from.
    sql.exec(many + "INSERT INTO ws_rows (id, note_id, path, kind, storage_key, etag, size, uploaded, at) SELECT 'area' || x, 'area' || x, 'areas/a' || x || '/about.md', 'file', 'notes/area' || x || '.md', 'e', 1, 1, 1 FROM n", AREAS);
    // What each bot read and answered over the last year, none of it recent.
    sql.exec(many + "INSERT INTO ws_bot_events (bot, event, note_key, note, at) SELECT 'bot' || (x % ?), CASE x % 2 WHEN 0 THEN 'read' ELSE 'answered' END, 'notes/n' || x || '.md', 'notes/n' || x || '.md', ? + x FROM n", OLD_EVENTS, BOTS, Date.now() - 200 * 86_400_000);
    // Asks still open that other bots sent, a third of them handed up: one bot's list reads its own names' alone (SUPA-476).
    sql.exec(many + "INSERT INTO ws_ask_states (bot, note_key, thread_key, note_id, note, sender, kind, sent_at, limit_at, seen_at, escalated_at, escalated_to) SELECT 'bot' || (x % ?), 'notes/n' || x, 't' || x, 'n' || x, 'notes/n' || x || '.md', 'bot' || (x % ? + 1), 'mail', 1, 1, 2, CASE x % 3 WHEN 0 THEN 3 END, CASE x % 3 WHEN 0 THEN 'bot' || (x % ? + 1) END FROM n", OPEN_ASKS, BOTS, BOTS - 1, BOTS - 1);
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
