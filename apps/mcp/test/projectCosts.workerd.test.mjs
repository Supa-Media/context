// What the Projects app reads and writes in the workspace's database, on the Workers runtime, where a cursor counts both.
// It is the baseline for moving Projects out of Context (SUPA-542, docs/decisions/app-and-console/app-removal.md): each
// step of the move runs it again, so a move that makes the database work harder fails here before it reaches anybody.
//
// Every step is a real call: the gateway's own Worker over a bench world's objects, through `/mcp` or the app's routes, one
// call a request. Reads and writes are every statement both objects ran for it, with what the call left running behind it.
// Alarms run only when a step says so, so background work has numbers of its own. Fake values only.
//
// Covered: reads, saves, numbering, a first and a repeated index build, the object's alarm, stall alerts looked for and
// sent, refused and repeated calls, and the app turned off. An ordinary note's save is beside a project's, so what
// Projects adds to one can be told apart.
// Not covered: text search (its engine is WebAssembly, left out here), open sockets, and the backup copy in the bucket.
// `requestRows.workerd.test.mjs` measures the reads of other requests in a larger workspace.
//
// `SHOW=1` prints every number and the three heaviest statements of each step.
//
// Sabotage, confirmed (applied, run, named steps failing, reverted): the project list read twice in `readWorkspaceIndex` fails
// "the index, warm"; every note marked for the index again at each save (`noted` in `projectIndex.js`) fails every save here,
// on what it writes; `toolOpenProject` refusing fails "open a project" on its answer, never as a cheap one.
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
 * Each step in order: the most rows it may read and write, and what its answer must say. The limits are about a quarter
 * over the baseline. Lower one when a step gets cheaper; raise one only with the reason, in the same pull request.
 */
const STEPS = {
  // Two reads of the list since both apps offer a column to be found by: one takes in 500 notes of a little more here, and
  // the notes are walked for its answer meanwhile. The second takes in the rest.
  "the index, first build": { read: 32_000, written: 3_000, says: /^172 projects/ },
  "the index, the rest of a first build": { read: 5_700, written: 190, says: /^172 projects/ },
  "the index, warm": { read: 5_500, written: 10, says: /^172 projects/ },
  "the projects page, first": { read: 4_700, written: 0, says: /^172 projects/ },
  "the projects page, warm": { read: 2_400, written: 0, says: /^172 projects/ },
  "the list's columns": { read: 2_100, written: 0, says: /^172 projects/ },
  "open a project": { read: 3_400, written: 280, says: /opened project: projects\/fresh/ },
  "the alarm after it, every job due": { read: 35_500, written: 1_450, says: /^ran/ },
  "the stall alerts": { read: 6_000, written: 10, says: /^0 told/ },
  "the index after a save": { read: 5_500, written: 10, says: /^174 projects/ },
  "open the same project again": { read: 100, written: 0, says: /^already exists/ },
  "open one with a bad field": { read: 50, written: 0, says: /must be one of: P0/ },
  "count what has no number": { read: 6_500, written: 0, says: /300 would be numbered/ },
  // The app's own limit for one call stops it part way: 18 of the 32 it takes up.
  // Held close: looking up all 32 numbers ahead for each one given is about 3,400 rows more, and goes over.
  "number one pass": { read: 19_500, written: 2_050, says: /^Numbered 18 projects/ },
  "find a project by number": { read: 4_500, written: 150, says: /title: P2/ },
  "read a project": { read: 80, written: 10, says: /title: P3/ },
  "edit a project": { read: 630, written: 90, says: /^written/ },
  "edit it from an old version": { read: 150, written: 0, says: /^conflict/ },
  "set one field": { read: 650, written: 80, says: /^written/ },
  "finish a lifecycle step": { read: 360, written: 40, says: /^written/ },
  "finish one without evidence": { read: 80, written: 0, says: /^nothing was written/ },
  // Beside a project's, to tell what Projects adds. Most of the first is a check that no name in the folder is taken.
  "a new ordinary note": { read: 8_500, written: 160, says: /^written/ },
  // Into a folder that is there: only its own names are looked at, never the 170 projects beside it.
  "another note in a project": { read: 560, written: 160, says: /^written/ },
  "edit an ordinary note": { read: 470, written: 80, says: /^written/ },
  "the index, built again": { read: 32_000, written: 5_000, says: /^192 projects/ },
  "the index, the rest of building it again": { read: 5_700, written: 370, says: /^192 projects/ },
  // Three projects past their next dated step: their owner's bot is told of each.
  "three stall alerts sent": { read: 7_500, written: 120, says: /^3 told/ },
  // Steps come from the row index, a row a step.
  "the index, every lifecycle read": { read: 6_400, written: 10, says: /^192 projects with 61 sheets/ },
  "the projects page, every lifecycle read": { read: 3_700, written: 0, says: /^174 projects/ },
  // What a save of a lifecycle leaves: its rows, whom it asks and that it was read.
  "a lifecycle first read": { read: 400, written: 60, says: /^"?true/ },
  "a step that moves on": { read: 160, written: 5, says: /^"?true/ },
  "off: the index": { read: 50, written: 0, says: /^app_disabled/ },
  // The first call after the switch also tells the object, which keeps it, keeps when that was and the last
  // number given out by then (three rows, `projectsOff.js`), and asks its alarm again. Once only.
  // It also looks at each lifecycle the row index holds, so one edited while Projects is off is read as new after.
  // And the workspace's log (`activity.md`) is a note here too, so the saves before it left a few more rows to count.
  // And it lets go of whoever was asked for a step, and of a project they were given: a few rows each (2027-01-02).
  "off: open a project": { read: 1_260, written: 175, says: /turned off/ },
  // Turned off, an edit still keeps the project's ID and its lifecycle's history.
  "off: edit a project": { read: 660, written: 90, says: /^written/ },
  "off: the stall alerts": { read: 20, written: 0, says: /^3 told/ },
  // The heaviest step of a first build too long for one call, without the walk of the notes that answers meanwhile.
  // Twice: with every note's text still to read, then with its facts kept. Each thing the index
  // looks notes up by takes its share of a step: `type: meeting`, Meetings' offered `project` and Projects' offered `id`
  // make the second 8 steps where it was 2, each well under half the reads (24,100 rows to 10,000).
  "a step of a longer first build": { read: 13_000, written: 5_000, says: /^built in 8 steps, then in 8$/ },
};

const WORKER = `
import worker from "./src/index.js";
import { WorkspaceStore as Real } from "./src/workspaceStore.js";
import { commentPings } from "./src/workspaceStore/commentPings.js";
import { appsOff } from "./src/workspaceStore/appsOff.js";
import { BenchStore } from "./src/searchBench/store.js";
import { worldEnvOf } from "./src/benchWorld/controlPlane.js";
import { checkPlan, worldWorkspaceId } from "./src/benchWorld/world.js";
import { setUpWorldPerson, setUpWorldWorkspace } from "./src/benchWorld/objects.js";
import { benchBindingAnswer } from "./src/searchBench/world.js";
import { sealBinding } from "./src/workspaceStore/bindingSeal.js";
import { queryNotes } from "../../packages/sdk/queryNotes.js";
import { queryProjects } from "../../packages/projects/queryDirectory.js";
import { WORLD_BUCKETS } from "./src/store/factory.js";
import { INDEX_PATH } from "../../packages/sdk/workspaceIndex.js";

const WORLD = "0123456789abcdef0123456789abcdef", TEAM = worldWorkspaceId(WORLD, "club");
const PROJECTS = 172, PARTS = 300, SHEETS = 40, NOTES = 6_000, DAY = 86_400_000;
let seen = null, ahead = 0;
const clock = Date.now;
Date.now = () => clock() + ahead;
const over = (target, own) => new Proxy(target, {
  get(of, key) {
    if (key in own) return own[key];
    const value = Reflect.get(of, key, of);
    return typeof value === "function" ? value.bind(of) : value;
  },
});
// What a call armed on a timer or left for after its answer: given its turn, so it is counted with the call that left it.
const later = () => new Promise((done) => setTimeout(done, 25));
const settled = async (list) => { while (list.length) await list.shift().catch(() => {}); };

/** The real object, every statement counted. Its own alarm, not the bench's, runs only when the test says, so it is counted alone. */
export class WorkspaceStore extends BenchStore {
  constructor(state, env) {
    const real = state.storage.sql, behind = [];
    const sql = over(real, { exec: (query, ...binds) => {
      const cursor = real.exec(query, ...binds);
      seen?.push([query, cursor]);
      return cursor;
    } });
    const storage = over(state.storage, { sql, setAlarm: async () => {}, getAlarm: async () => null, deleteAlarm: async () => {} });
    super(over(state, { storage, waitUntil: (work) => void behind.push(Promise.resolve(work)) }), { ...env, BENCH_WORLD: true, SEARCH_BENCH: env.WORKSPACE_STORE });
    this.behind = behind;
    this.uncounted = real;
  }
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/test/alarm") {
      // Every job in its list due at once: the most one alarm does, and the same on a slow machine as on a fast one.
      const store = this.ready(), due = store.due;
      store.due = over(due, { isDue: () => true });
      try { await Real.prototype.runAlarm.call(this); } finally { store.due = due; }
      await settled(this.behind);
      return Response.json("ran");
    }
    if (path === "/test/stalls") return (await this.ready().apps.of("projects").app.projectStalls.run(), await settled(this.behind), Response.json(this.uncounted.exec("SELECT count(owner_bot) AS n FROM ws_project_stalls WHERE cleared_at IS NULL").one().n + " told"));
    if (path === "/test/build") return Response.json(await this.longBuild());
    if (path === "/test/fill") return Response.json(this.fill());
    if (path === "/test/sheets") {
      const store = this.ready(), text = await request.text();
      for (const { path, etag } of store.sql.exec("SELECT path, etag FROM ws_rows WHERE gone = 0 AND path LIKE '%/lifecycle.csv'").toArray()) store.sheets.saved({ path, text, etag });
      return Response.json({});
    }
    // One sheet's save handed over, as projectOps.js does it, with the sheet's row as it is.
    if (path === "/test/sheet") {
      const store = this.ready(), text = await request.text(), { etag } = store.rows.byPath("projects/p4/lifecycle.csv");
      store.sheets.saved({ path: "projects/p4/lifecycle.csv", text, etag });
      const { lifecycleAsks } = store.apps.of("projects").app;
      const { watched, added, dropped } = lifecycleAsks.saved({ path: "projects/p4/lifecycle.csv", text });
      return Response.json(watched + " " + (added + dropped > 0));
    }
    if (path === "/test/looked") return Response.json(this.ready().sheets.stale());
    if (path === "/test/sql") return Response.json(this.ready().sql.exec(await request.text()).toArray());
    const answer = await super.fetch(request);
    await settled(this.behind);
    return answer;
  }
  /** A bench binding claims conditional saves only; real storage also has conditional creates, which shared editing needs. */
  async setUp(input) {
    const answer = await super.setUp(input);
    const { binding, rows } = this.ready();
    rows.markBackfilled(1);
    const claims = benchBindingAnswer(input);
    claims.binding.notesBackfilledAt = 1;
    claims.binding.capabilities = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true };
    binding.put({ sealed: await sealBinding(claims, { secret: this.env.GATEWAY_SECRET, workspaceId: input.workspaceId }), at: Date.now(), epoch: binding.get().epoch });
    return answer;
  }
  /** The index built from nothing with 3,000 more notes, one saved before each step. Leaves the heaviest step counted. */
  async longBuild() {
    const { sql, objects, facts, rows } = this.ready(), counts = [], keyOf = (i) => "0199a000-0000-7000-8000-" + String(i).padStart(12, "0");
    const put = async (i, more = "") => (await objects.put("notes/" + keyOf(i) + ".md", note("title: More", "status: open") + more)).etag;
    for (let i = 0; i < 3_000; i++) rows.put([{ id: "more" + i, noteId: keyOf(i), path: "notes/more" + i + ".md", kind: "file", etag: await put(i), at: 1 }]);
    let heaviest = [], most = 0;
    for (let build = 0; build < 2; build++) {
      for (const table of ["ws_project_index", "ws_project_dirty", "ws_project_index_state"]) sql.exec("DELETE FROM " + table);
      let steps = 0;
      for (let found = null; found === null && steps < 40; steps++) {
        await put(2_999 - steps, "Saved " + build);
        ahead += 700_000;
        seen = [];
        found = facts.projectRows({ page: () => false }, () => true);
        const read = seen.reduce((sum, [, cursor]) => sum + cursor.rowsRead, 0);
        if (read > most) [heaviest, most] = [seen, read];
      }
      counts.push(steps);
    }
    seen = heaviest;
    return "built in " + counts[0] + " steps, then in " + counts[1];
  }
  // The rest of the tree, as rows alone, and a counter past every number already written.
  fill() {
    commentPings(this.ready().sql).learn("@maya", "user_" + worldWorkspaceId(WORLD, "maya"));
    this.ready().sql.exec("CREATE TABLE IF NOT EXISTS ws_project_ids (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
    this.ready().sql.exec("INSERT INTO ws_project_ids (k, v) VALUES ('last', ?), ('label:CLUB', 1)", PROJECTS);
    this.ready().sql.exec("WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x + 1 FROM n WHERE x < ? - 1) INSERT INTO ws_rows (id, note_id, path, kind, storage_key, etag, size, uploaded, at) SELECT 'b' || x, 'b' || x, 'notes/n' || x || '.md', 'file', 'notes/b' || x || '.md', 'e', 1, 1, 1 FROM n", NOTES);
    appsOff(this.ready().sql).told([], ["projects"]);
    return {};
  }
}

const note = (...front) => ["---", ...front, "---", "", "# Note", "", "Some words."].join("\\n");
const TEMPLATE = ["id:text,step:text,type:text,owner:text,approvers:text,done when:text", "brief,Write the brief,blocking,project owner,,the brief is written", "build,Build it,blocking,project owner,,merged", "live,Live,blocking,project owner,,deployed", ""].join("\\n");

const project = (i, status) => note("id: CLUB-" + (i + 1), "title: P" + i, "status: " + status, "owner: maya", "priority: P2");
const sheet = (brief, build) => ["id:text,step:text,type:text,owner:text,approvers:text,done when:text,state:text,by:text,at:text,link:text,approved:text", "brief,Write the brief,blocking,maya,,written," + brief + ",maya,2026-01-01,https://example.com/run/1,", "build,Build it,blocking,maya,,merged," + build + ",maya,2026-01-02,https://example.com/run/2,", "live,Live,blocking,maya,,deployed,,,,,", ""].join("\\n");

function plan() {
  const notes = { "projects/about.md": note("title: Projects"), "notes/plain.md": note("status: open") };
  for (let i = 0; i < PROJECTS; i++) notes["projects/p" + i + "/about.md"] = project(i, "in progress");
  const made = checkPlan(WORLD, {
    workspaces: [{ name: "maya", kind: "personal", notes: {} }, { name: "club", kind: "shared", notes }],
    people: [{ name: "maya", personal: "maya", memberships: [{ workspace: "club", role: "owner" }], grants: [{ clientId: "bench-claude" }, { clientId: "context_console" }] }],
  });
  const club = made.workspaces.find((w) => w.name === "club");
  for (let i = 0; i < PARTS; i++) club.notes["projects/p" + (i % PROJECTS) + "/part" + i + "/about.md"] = note("title: Part " + i, "status: in progress", "owner: maya");
  club.notes["projects/lifecycle.csv"] = TEMPLATE;
  // Three with a dated step two days off, held by a bot, so they can stall.
  const due = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10);
  club.notes["bots/maya/forge/about.md"] = note("holder: forge", "kind: agent", "bot: forge", "mail_name: forge", 'belongs_to: "@maya"');
  club.notes["areas/about.md"] = note("role: areas");
  club.notes["areas/people/maya.md"] = note("kind: person", 'handle: "@maya"', "delegate: forge");
  for (const i of [8, 9, 10]) club.notes["projects/p" + i + "/about.md"] = project(i, "in progress").replace("owner: maya", "owner: forge") + "\\n\\n## Timeline\\n~~~csv\\nstep,owner,due\\nBuild,forge,".replaceAll("~", String.fromCharCode(96)) + due + "\\n" + "~~~".replaceAll("~", String.fromCharCode(96)) + "\\n";
  for (let i = 0; i < SHEETS; i++) club.notes["projects/p" + i + "/lifecycle.csv"] = sheet("active", "");
  return made;
}

let world = null;
/** The world's calls for one request: a stub belongs to the request that made it, so they are made again each time. */
async function calls(real) {
  const env = worldEnvOf({ ...real, BENCH_WORLD: true, SEARCH_BENCH: real.WORKSPACE_STORE });
  const club = env.WORKSPACE_STORE.get(env.WORKSPACE_STORE.idFromName("workspace:" + TEAM));
  const inside = async (path, body) => await (await club.fetch(new Request("https://test.invalid" + path, { method: "POST", body }))).json();
  if (world === null) {
    const { workspaces, people } = plan();
    for (const w of workspaces) await setUpWorldWorkspace(env, w, Date.now());
    // Projects is in use here: chosen on, and the object told.
    await env[WORLD_BUCKETS](TEAM).put(".context/plugins/enabled.json", JSON.stringify({ version: 1, enabled: ["context-app-projects"], disabled: [] }));
    const grants = await setUpWorldPerson(env, people[0], { at: Date.now(), expiresAt: Date.now() + 90 * 86_400_000 });
    world = { token: (clientId) => grants.find((g) => g.clientId === clientId).token };
    await inside("/test/fill");
  }
  const send = async (path, client, body) => {
    const behind = [];
    const response = await worker.fetch(new Request("https://mcp.example.test" + path, { method: "POST", headers: { Authorization: "Bearer " + world.token(client), "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify(body) }), env, { waitUntil: (work) => void behind.push(Promise.resolve(work)), passThroughOnException() {} });
    const text = await response.text();
    await settled(behind);
    return text;
  };
  const tool = async (name, args) => {
    const text = await send("/mcp", "bench-claude", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { context: "@club", ...args } } });
    const body = JSON.parse(text.includes("data: ") && !text.startsWith("{") ? text.split("data: ")[1] : text);
    return (body?.result?.content ?? []).map((part) => part.text ?? "").join("\\n") || JSON.stringify(body);
  };
  const index = async () => {
    const answer = JSON.parse(await send("/@club" + INDEX_PATH, "context_console", { app: "projects", index: "workspace", version: 1 }));
    return answer.error ?? answer.notes.length + " projects";
  };
  const page = async (view) => (await queryProjects((input) => queryNotes.call(async (path, body) => JSON.parse(await send("/@club" + path, "context_console", body)), input), "projects", view)).length + " projects";
  const etagOf = async (path) => /etag: (\\S+)/.exec(await tool("read_note", { path }))?.[1];
  const save = (path, content, expected_etag) => tool("write_note", { path, content, ...(expected_etag ? { expected_etag } : {}) });
  const open = (slug, more = {}) => tool("write", { action: "open_project", args: { slug, title: "New " + slug, priority: "P2", builder: "maya", ...more } });
  // A step that needs a note's version, or anything else first, does that before it is counted.
  const fresh = (path, run) => ({ before: () => etagOf(path), run });
  const PLAIN = "notes/plain.md", front = (i) => "projects/p" + i + "/about.md";
  return { inside, steps: {
    // The row index of CSV files looks its own up by an index made as an object starts to use it, not by Projects.
    "the index, first build": { before: () => inside("/test/looked"), run: index },
    "the index, the rest of a first build": { run: index },
    "the index, warm": { run: index },
    "the projects page, first": { run: () => page("controller") },
    "the projects page, warm": { run: () => page("controller") },
    "the list's columns": { run: () => page("list") },
    "open a project": { before: async () => (await open("warm"), await inside("/test/alarm")), run: () => open("fresh") },
    "the alarm after it, every job due": { run: () => inside("/test/alarm") },
    "the stall alerts": { run: () => inside("/test/stalls") },
    "the index after a save": { run: index },
    "open the same project again": { run: () => open("fresh") },
    "open one with a bad field": { run: () => open("bad", { priority: "P9" }) },
    "count what has no number": { run: () => tool("project_ids", { dry_run: true }) },
    "number one pass": { run: () => tool("project_ids", {}) },
    "find a project by number": { run: () => tool("read_note", { path: "CLUB-3" }) },
    "read a project": { run: () => tool("read_note", { path: front(3) }) },
    "edit a project": fresh(front(3), (etag) => (world.old = etag, save(front(3), project(3, "done"), etag))),
    "edit it from an old version": { run: () => save(front(3), project(3, "in progress"), world.old) },
    "set one field": fresh(front(5), (expected_etag) => tool("write_note", { path: front(5), properties: [{ key: "priority", value: "P1" }], expected_etag })),
    "finish a lifecycle step": fresh("projects/p4/lifecycle.csv", (etag) => save("projects/p4/lifecycle.csv", sheet("done", "active"), etag)),
    "finish one without evidence": fresh("projects/p7/lifecycle.csv", (etag) => save("projects/p7/lifecycle.csv", sheet("done", "active").replaceAll("https://example.com/run/", ""), etag)),
    "a new ordinary note": { before: () => save("notes/first.md", note("state: open")), run: () => save("notes/new.md", note("state: open")) },
    "another note in a project": { before: () => save("projects/p8/first.md", note("state: open")), run: () => save("projects/p8/second.md", note("state: open")) },
    "edit an ordinary note": fresh(PLAIN, (etag) => save(PLAIN, note("state: closed"), etag)),
    // What "forget" in projectIndex.js does, as an upgrade that starts the index over would.
    "the index, built again": { before: async () => { for (const table of ["ws_project_index", "ws_project_dirty", "ws_project_index_state"]) await inside("/test/sql", "DELETE FROM " + table); }, run: index },
    "the index, the rest of building it again": { run: index },
    "three stall alerts sent": { before: () => void (ahead += 4 * DAY), run: () => inside("/test/stalls") },
    // A check-in's sweep has handed over every sheet by then, so the object tells each project's steps itself.
    "the index, every lifecycle read": { before: async () => (await inside("/test/sheets", sheet("done", "active")), await index()), run: async () => (await index()).replace("projects", "projects with " + (await inside("/test/sql", "SELECT count(*) AS n FROM ws_sheet_files"))[0].n + " sheets") },
    "the projects page, every lifecycle read": { run: () => page("controller") },
    "a lifecycle first read": { run: () => inside("/test/sheet", sheet("done", "active")) },
    "a step that moves on": { run: () => inside("/test/sheet", sheet("done", "done")) },
    "off: the index": { before: () => env[WORLD_BUCKETS](TEAM).put(".context/plugins/enabled.json", JSON.stringify({ version: 1, enabled: [], disabled: ["context-app-projects", "context-projects"] })), run: index },
    "off: open a project": { run: () => open("off") },
    "off: edit a project": fresh(front(6), (etag) => save(front(6), project(6, "done"), etag)),
    "off: the stall alerts": { run: () => inside("/test/stalls") },
    "a step of a longer first build": { run: () => inside("/test/build") },
  } };
}

async function measure(real, name) {
  const { steps } = await calls(real);
  if (name === null) return Object.keys(steps);
  const { before, run } = steps[name];
  const given = await before?.();
  await later();
  // Past every short cache and the minute's budget, so a step's number never depends on the one before it.
  ahead += 90_000;
  seen = [];
  const answer = await run(given);
  await later();
  const heaviest = new Map();
  let read = 0, written = 0;
  for (const [query, cursor] of seen) {
    read += cursor.rowsRead;
    written += cursor.rowsWritten;
    const kept = heaviest.get(query) ?? { runs: 0, rows: 0 };
    heaviest.set(query, { runs: kept.runs + 1, rows: kept.rows + cursor.rowsRead + cursor.rowsWritten });
  }
  const statements = seen.length;
  seen = null;
  const top = [...heaviest].sort((a, b) => b[1].rows - a[1].rows).slice(0, 3).map(([query, { runs, rows }]) => rows + " rows in " + runs + " runs of " + query.replace(/\\s+/g, " ").slice(0, 120));
  return { read, written, statements, top, said: typeof answer === "string" ? answer.slice(0, 300) : JSON.stringify(answer) };
}
export default { fetch: async (request, env) => {
  try {
    return Response.json(await measure(env, new URL(request.url).searchParams.get("step")));
  } catch (error) {
    seen = null;
    return Response.json({ failed: String(error?.stack ?? error) });
  }
} };
`;

test("each thing the Projects app does reads and writes a bounded number of rows", async (t) => {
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
  const on = Object.fromEntries(["MAIL_ROWS", "UNIFIED_INBOX", "ORG_CORE", "POSITION_ACTOR_LINKS", "POSITION_NUMBERS"].map((flag) => ["CONTEXT_" + flag, "on"]));
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-08-01",
      compatibilityFlags: ["nodejs_compat"],
      bindings: { GATEWAY_SECRET: "a".repeat(32), CONTROL_PLANE_URL: "https://control.example.invalid", CONTROL_PLANE_SECRET: "c".repeat(40), SEARCH_SUBREQUEST_BUDGET: "600", CONTEXT_PROJECT_INDEX: "serve", ...on },
      durableObjects: { WORKSPACE_STORE: { className: "WorkspaceStore", useSQLite: true } },
      handleRuntimeStdio: (stdout, stderr) => (stdout.resume(), stderr.resume()),
    }),
  );
  t.after(() => mf.dispose());
  const ask = async (query = "") => await (await mf.dispatchFetch(`https://local.invalid/${query}`)).json();
  assert.deepEqual(await ask(), Object.keys(STEPS), "every step measured has its limits, and every limit a step, in order");
  const wrong = [];
  for (const [name, { read, written, says }] of Object.entries(STEPS)) {
    const got = await ask(`?step=${encodeURIComponent(name)}`);
    if (process.env.SHOW) console.log(`${name}: ${got.read} read, ${got.written} written, ${got.statements} statements\n  ${got.top?.join("\n  ")}`);
    if (got.failed || !says.test(got.said)) wrong.push(`${name}: answered ${got.failed ?? got.said}`);
    else if (got.read > read || got.written > written) wrong.push(`${name}: ${got.read} rows read and ${got.written} written, over its ${read} and ${written}. Most of them:\n  ${got.top.join("\n  ")}`);
  }
  assert.equal(wrong.length, 0, wrong.join("\n"));
});
