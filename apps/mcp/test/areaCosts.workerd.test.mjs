// What the Areas app reads and writes in the workspace's database, on the Workers runtime, where a cursor counts both.
// The baseline for taking Areas apart from Bots and Organization (SUPA-553, docs/decisions/app-and-console/areas-apart.md):
// each step of that work runs it again, so code moved from one owner to another never costs a person's request more.
//
// Every step is a real call, one a request: the gateway's own Worker over a bench world's objects, through `/mcp` or the
// app's route, with what the call left running behind it. The world is made as `projectCosts.workerd.test.mjs` makes its
// own: 60 areas held by people and by bots, 40 routines in them, a chart of positions, and 6,000 other notes. Fake values only.
//
// Covered: orienting in an area, as a bot and by roster, each half of `manage area` (an area's settings, a bot's card),
// refused calls, the routines' alarm, Run now and what the app's panel asks for.
// Not covered: a webhook (the control plane's, never the object's), text search, and the backup copy in the bucket.
//
// `SHOW=1` prints every number and the three heaviest statements of each step.
//
// Sabotage, confirmed: `areaAnswer` (`areas/area.js`) reading the front matter of 200 more notes fails "orient in an area
// inside another".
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
  "the alarm, first": { read: 46_500, written: 36_500, says: /^\d+ sent$/ },
  "orient in an area": { read: 17_000, written: 10, says: /^# Area: A2 / },
  "orient in an area inside another": { read: 950, written: 0, says: /^# Area: A3 / },
  "orient as a bot": { read: 860, written: 0, says: /^# Areas forge1 holds/ },
  "orient as a person": { read: 620, written: 0, says: /^# Areas @maya holds/ },
  "the roster": { read: 2_500, written: 10, says: /^Who holds each area:/ },
  "set an area's rules": { read: 2_150, written: 1_150, says: /^- areas\/a1: set modes, approvals/ },
  "set an area's metric": { read: 2_050, written: 1_100, says: /^- areas\/a1: set metrics/ },
  "give an area to a bot": { read: 2_050, written: 1_100, says: /^- areas\/a1: set owner, delegate/ },
  "refuse a person as delegate": { read: 90, written: 0, says: /^refused: only a bot or Tex acts/ },
  "change a bot's card": { read: 4_350, written: 2_300, says: /^- forge3: Grok bot, working in areas\/a2 · 20%/ },
  // Most of it is a check that no name in the folder is taken.
  "make a new bot": { read: 13_000, written: 2_400, says: /^- Anvil: Grok bot \(card bots\/maya\/anvil/ },
  "an area and its bot in one call": { read: 6_500, written: 3_400, says: /^- areas\/a5: set modes\n- forge4: Grok bot, reached by checking its mail/ },
  "attach a project": { read: 580, written: 80, says: /^- projects\/p9: now serves areas\/a5/ },
  "turn on an area's pulse checks": { read: 1_450, written: 470, says: /manager-loop\.md: written/ },
  "the alarm after those": { read: 13_500, written: 800, says: /^\d+ sent$/ },
  // One to each of the six bots: a bot is sent one at a time.
  "the alarm, every routine due": { read: 14_500, written: 830, says: /^[6-9] sent$/ },
  "run a routine now": { read: 140, written: 30, says: /^- sent areas\/a1\/routines/ },
  "what the area panel asks": { read: 310, written: 0, says: /^\{"served":true/ },
  "a bot checks in": { read: 3_200, written: 40, says: /^# Areas forge1 holds/ },
  "save an area's note": { read: 2_250, written: 1_150, says: /^written/ },
};

const WORKER = `
import worker from "./src/index.js";
import { WorkspaceStore as Real } from "./src/workspaceStore.js";
import { commentPings } from "./src/workspaceStore/commentPings.js";
import { BenchStore } from "./src/searchBench/store.js";
import { worldEnvOf } from "./src/benchWorld/controlPlane.js";
import { checkPlan, worldWorkspaceId } from "./src/benchWorld/world.js";
import { setUpWorldPerson, setUpWorldWorkspace } from "./src/benchWorld/objects.js";
import { benchBindingAnswer } from "./src/searchBench/world.js";
import { sealBinding } from "./src/workspaceStore/bindingSeal.js";
import { WORLD_BUCKETS } from "./src/store/factory.js";
import { appsOff } from "./src/workspaceStore/appsOff.js";
import { AREA_ROUTINES_PATH } from "./src/http/areaRoutinesRoute.js";

const WORLD = "0123456789abcdef0123456789abcdef", TEAM = worldWorkspaceId(WORLD, "club");
const AREAS = 60, BOTS = 6, ROUTINES = 40, NOTES = 6_000, DAY = 86_400_000;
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
    if (path === "/test/fill") return Response.json(this.fill());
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
    // The rest of the tree, as rows alone.
  fill() {
    appsOff(this.ready().sql, { offAtFirst: () => false }).told([], ["areas"]);
    commentPings(this.ready().sql).learn("@maya", "user_" + worldWorkspaceId(WORLD, "maya"));
    this.ready().sql.exec("WITH RECURSIVE n(x) AS (SELECT 0 UNION ALL SELECT x + 1 FROM n WHERE x < ? - 1) INSERT INTO ws_rows (id, note_id, path, kind, storage_key, etag, size, uploaded, at) SELECT 'b' || x, 'b' || x, 'notes/n' || x || '.md', 'file', 'notes/b' || x || '.md', 'e', 1, 1, 1 FROM n", NOTES);
    return {};
  }
}

const note = (...front) => ["---", ...front, "---", "", "# Note", "", "Some words."].join("\\n");
const seatName = (i) => "forge" + (i % BOTS);

function plan() {
  const made = checkPlan(WORLD, {
    workspaces: [{ name: "maya", kind: "personal", notes: {} }, { name: "club", kind: "shared", notes: { "areas/about.md": note("role: areas") } }],
    people: [{ name: "maya", personal: "maya", memberships: [{ workspace: "club", role: "owner" }], grants: [{ clientId: "bench-claude" }, { clientId: "context_console" }] }],
  });
  const { notes } = made.workspaces.find((w) => w.name === "club");
  notes["areas/people/maya.md"] = note("kind: person", 'handle: "@maya"', "delegate: forge0");
  // One in three is a bot's outright; the rest are a person's, a bot acting for them. One in four is inside another.
  const area = (i) => (i % 4 === 3 ? "areas/a" + (i - 1) + "/a" + i : "areas/a" + i);
  for (let i = 0; i < AREAS; i++) {
    notes[area(i) + "/about.md"] = note(...(i % 3 === 0 ? ["owner: " + seatName(i)] : ['owner: "@maya"', "delegate: " + seatName(i)]), "metrics: [Signups · target 5]", "modes: [Doer]");
    notes[area(i) + "/plan.md"] = note("state: open");
    if (i < ROUTINES) notes[area(i) + "/routines/daily/check.md"] = note('time: "09:00"');
  }
  notes["data/metrics/signups.md"] = note("metric: Signups", "unit: people");
  for (let i = 0; i < BOTS; i++) {
    notes["bots/maya/" + seatName(i) + "/about.md"] = note("holder: " + seatName(i), "kind: agent", "bot: grok", "mail_name: " + seatName(i), 'belongs_to: "@maya"');
    notes["organization/positions/seat" + i + "/about.md"] = note("kind: bot", "actor: " + seatName(i), "pos: pos-" + (i + 1), "title: Seat " + i);
    notes["organization/positions/seat" + i + "/routines/daily/round.md"] = note('time: "10:00"');
  }
  notes["organization/policies/house.md"] = note("title: House rules");
  for (let i = 0; i < 40; i++) notes["projects/p" + i + "/about.md"] = note("title: P" + i, "status: in progress", "area: " + area(i % 8));
  return made;
}

let world = null;
/** The world's calls for one request: a stub belongs to the request that made it, so they are made again each time. */
async function calls(real) {
  const env = worldEnvOf({ ...real, BENCH_WORLD: true, SEARCH_BENCH: real.WORKSPACE_STORE });
  const club = env.WORKSPACE_STORE.get(env.WORKSPACE_STORE.idFromName("workspace:" + TEAM));
  const inside = async (path, body) => await (await club.fetch(new Request("https://test.invalid" + path, { method: "POST", body }))).json();
  if (world === null) {
    // Always 18:00 UTC: between about 12:30 and 13:00, before the morning's routines, twice as many were due at once.
    // Read inside a request: workerd's clock says 0 outside one.
    ahead = 18 * 3_600_000 - (clock() % DAY);
    const { workspaces, people } = plan();
    for (const w of workspaces) await setUpWorldWorkspace(env, w, Date.now());
    const grants = await setUpWorldPerson(env, people[0], { at: Date.now(), expiresAt: Date.now() + 90 * 86_400_000 });
    world = { token: (clientId) => grants.find((g) => g.clientId === clientId).token };
    await inside("/test/fill");
    // Areas starts off, so a workspace that uses it has chosen it on.
    await env[WORLD_BUCKETS](TEAM).put(".context/plugins/enabled.json", JSON.stringify({ version: 1, enabled: ["context-app-areas"], disabled: [] }));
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
  const etagOf = async (path) => /etag: (\\S+)/.exec(await tool("read_note", { path }))?.[1];
  const area = (args) => tool("manage", { action: "area", args });
  const orient = (args) => tool("orient", args);
  // The index of front matter is made on its first read, which is no step here (Projects, off here, read it first until 2027-01-02).
  if (!world.read) await orient({ area: "areas/a1" });
  world.read = true;
  // Past each routine's next time, so the alarm has one to send.
  const pass = (days) => void (ahead += days * DAY);
  // The alarm, and how many routines have been sent by it: a clock that stopped is never a cheap one.
  const alarm = async () => (await inside("/test/alarm"), (await inside("/test/sql", "SELECT count(*) AS n FROM ws_area_routines WHERE last_at IS NOT NULL"))[0].n + " sent");
  return { inside, steps: {
    "the alarm, first": { run: alarm },
    "orient in an area": { run: () => orient({ area: "areas/a2" }) },
    "orient in an area inside another": { run: () => orient({ area: "areas/a2/a3" }) },
    "orient as a bot": { run: () => orient({ for: "forge1" }) },
    "orient as a person": { run: () => orient({ for: "@maya" }) },
    "the roster": { run: () => orient({ about: "roster" }) },
    "set an area's rules": { run: () => area({ area: "areas/a1", modes: ["Manager"], approvals: ["spending over $50"] }) },
    "set an area's metric": { run: () => area({ area: "areas/a1", metric: { name: "Signups", target: "9" } }) },
    "give an area to a bot": { run: () => area({ area: "areas/a1", owner: "forge2" }) },
    "refuse a person as delegate": { run: () => area({ area: "areas/a2", delegate: "@maya" }) },
    "change a bot's card": { run: () => area({ area: "areas/a2", bot: { name: "forge3", works_in: [{ area: "areas/a2", cap: 20 }] } }) },
    "make a new bot": { run: () => area({ area: "areas/a2", bot: { name: "Anvil" } }) },
    "an area and its bot in one call": { run: () => area({ area: "areas/a5", modes: ["Manager", "Doer"], bot: { name: "forge4", reach: "mail" } }) },
    "attach a project": { run: () => area({ area: "areas/a5", attach: "projects/p9" }) },
    "turn on an area's pulse checks": { run: () => area({ area: "areas/a5", pulse: true }) },
    "the alarm after those": { run: alarm },
    "the alarm, every routine due": { before: () => pass(1), run: alarm },
    "run a routine now": { run: () => area({ run_routine: "areas/a1/routines/daily/check.md" }) },
    "what the area panel asks": { run: () => send("/@club" + AREA_ROUTINES_PATH, "context_console", { workspaceId: TEAM }) },
    "a bot checks in": { before: () => area({ bind_bot: "forge1" }), run: () => orient({ for: "forge1", check: true }) },
    "save an area's note": { before: () => etagOf("areas/a2/about.md"), run: (expected_etag) => tool("write_note", { path: "areas/a2/about.md", properties: [{ key: "owner", value: "forge5" }], expected_etag }) },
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

test("each thing the Areas app does reads and writes a bounded number of rows", async (t) => {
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
      bindings: { GATEWAY_SECRET: "a".repeat(32), CONTROL_PLANE_URL: "https://control.example.invalid", CONTROL_PLANE_SECRET: "c".repeat(40), SEARCH_SUBREQUEST_BUDGET: "600", ...on },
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
