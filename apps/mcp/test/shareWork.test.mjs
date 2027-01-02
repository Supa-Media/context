// A project that waits on an overloaded bot is shown to its manager with who is free (`packages/projects/object/shareWork.js`,
// SUPA-473; Seyi, 2026-12-25: "Yes, managers move it"). Made-up bots and projects.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `STEADY_MS` made 0 → "waits half an hour" fails.
//  2. `bot === holder` not skipped in `managerOf`, or its `up` not asked → "the first bot up its ladder" fails.
//  3. `holderOf` not asked in `rowsFor` → "handed over" fails.
//  4. `touched` not asked in `waitingIn`, or only the project's own row looked for → "a thread is on" fails.
//  5. `movable` not asked of a free bot, or `notFree` not asked in `loadOf` → "who is free" fails.
//  6. `overloaded` not read in `wakePlan.js`, or not carried by `workList.js` → "starts its manager once" fails.
//  7. `room` put into the row's version → "starts its manager once" fails.
//  8. The `wasFull` slack removed from `loadOf` → "one helper between two threads" fails.
//  9. `silent` made always false → "no answer once" fails.
// 10. A failed thread counted as being on its project → "a thread is on" fails.
// 11. `shared` not handed over in `projectStalls.js`, or `heldBy` always null → "the workspace's own list" fails.
// 12. `shared` or `shareWork` not wired in `projectObject.js` → "the real object" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { cardText, objectOf } from "./texBotsWorld.mjs";
import { workTasks } from "../src/orient/workList.js";
import { objectPeople } from "../src/apps/objectPeople.js";
import { appDb } from "../src/apps/objectDb.js";
import { projectStallWatch } from "../src/projects/objectRules.js";
import { SHARE_LOOK_MS as LOOK_MS, MAX_SHOWN, loadOf, shareAsk, shareWork, shareWorkOn, waitingIn } from "../src/projects/objectRules.js";
import { projectsOnHere } from "./helpers/projectsOn.mjs";
import { kindOf, planOf } from "../src/workspaceStore/wakePlan.js";
import { movable, notFree, stuck, wakesFor } from "../src/workspaceStore/workWake.js";

/** The watch with the people its own bots and facts say. */
const stallWatch = (db, given) => projectStallWatch(db, { ...given, people: objectPeople(given).people });

const T0 = Date.parse("2026-12-26T18:00:00Z");
const card = (helpers) => ({ props: { runs_on: "cloudflare", harness: "claude-code", helper_limit: String(helpers) } });
const about = (name) => `projects/${name}/about.md`;
const project = (name, more = {}) => ({ id: `id-${name}`, version: "v1", kind: "project", note: about(name), disposition: "actionable", holds: true, priority: "P2", ...more });
const running = (busy, claims = [], limit = 4) => ({ state: "running", spentUsd: 1, helpers: { limit, running: busy, details: claims.map((claim) => ({ status: "running", claims: [`${claim}:v1`] })) } });
const idle = { state: "idle", spentUsd: 1 };

/** Bots `lead` over `builder` (full, `a` in hand, `b` waiting) and `helper` (idle); each can be changed between looks. */
function world() {
  const w = {
    status: { builder: running(4, ["id-a"]), helper: idle, lead: idle }, tasks: { builder: [project("a"), project("b")] },
    holders: { [about("a")]: "builder", [about("b")]: "builder" }, ladder: ["builder", "lead", "chief"], checks: {}, woken: [], read: [], at: T0, on: true,
  };
  const make = (sql) => shareWork(appDb(sql), {
    movable, notFree,
    bots: () => Object.keys(w.status), cardOf: (bot) => (w.status[bot] === "gone" ? null : card(4)), statusOf: async (bot) => w.status[bot],
    tasksOf: async (bot) => (w.read.push(bot), w.tasks[bot] ?? []), holderOf: (path) => w.holders[path] ?? null, ladder: () => w.ladder,
    lastCheck: (bot) => w.checks[bot] ?? null, soon: (bot) => w.woken.push(bot), enabled: () => w.on, now: () => w.at,
  });
  const { sql } = durableSqlite();
  let share = make(sql);
  w.look = async (times = 1) => {
    for (let i = 0; i < times; i += 1) {
      await share.run(w.at);
      w.at += LOOK_MS;
    }
    w.at -= LOOK_MS;
    return w.shown();
  };
  w.next = () => (w.at += LOOK_MS, w.look());
  w.rows = (bot, sees = () => true, room = (free) => free.map((each) => ({ bot: each, positions: [], room: 3 }))) => share.rowsFor(bot, sees, room, w.at);
  w.shown = (bot = "lead") => w.rows(bot).map((row) => row.path);
  w.restart = () => (share = make(sql));
  w.wake = () => share.wake(w.at);
  return w;
}

test("a project waits half an hour on a full bot before its manager is shown it, with who is free", async () => {
  const w = world();
  assert.deepEqual(await w.look(3), [], "20 minutes is too soon");
  assert.deepEqual(w.read, ["builder", "builder", "builder"], "a free bot's list is not read while nothing waits long enough");
  w.restart();
  assert.deepEqual(await w.next(), [about("b")], "counted across a restart");
  const [row] = w.rows("lead");
  assert.deepEqual([row.overloaded, row.since, row.priority, row.ask], ["builder", T0, "P2", shareAsk("builder")]);
  assert.deepEqual(row.room.map((each) => each.bot), ["helper", "lead"]);
  assert.deepEqual(w.woken, ["lead"]);
  assert.deepEqual([w.shown("builder"), w.shown("helper"), w.rows("lead", () => false)], [[], [], []], "nobody else, and no note the reader may not open");
  await w.next();
  assert.deepEqual(w.woken, ["lead"], "told once");
});

test("it goes to the first bot up its ladder that can take it up, never the overloaded one", async () => {
  const w = world();
  w.status.lead = { state: "paused" };
  await w.look(4);
  assert.deepEqual([w.shown("lead"), w.shown("chief")], [[], [about("b")]]);
  w.checks.chief = T0 - 3 * 60 * 60 * 1000;
  w.ladder = ["builder", "chief"];
  const other = world();
  Object.assign(other, { ladder: w.ladder, checks: w.checks });
  await other.look(4);
  assert.deepEqual([other.shown("chief"), other.woken], [[], []], "one that has not checked in for hours, and that no runner answers for");
});

test("handed over, taken by a helper, or its holder has helpers again: the row goes", async () => {
  const w = world();
  assert.deepEqual(await w.look(4), [about("b")]);
  w.holders[about("b")] = "helper";
  assert.deepEqual(w.shown(), [], "at once, not at the next look");
  w.holders[about("b")] = "builder";
  w.status.builder = running(4, ["id-a", "id-b"]);
  assert.deepEqual(await w.next(), []);
  w.status.builder = running(4, ["id-a"]);
  assert.deepEqual(await w.next(), [], "its half hour starts again");
  const free = world();
  await free.look(4);
  free.status.builder = running(2, ["id-a"]);
  assert.deepEqual(await free.next(), []);
});

test("who is free: two idle helpers for half an hour, able to start, under its limit, and nothing left to do", async () => {
  const after = async (change) => {
    const w = world();
    w.status.lead = running(3, ["id-z"]);
    change(w);
    return w.look(4);
  };
  assert.deepEqual(await after(() => {}), [about("b")]);
  assert.deepEqual(await after((w) => (w.status.helper = running(2))), [about("b")]);
  assert.deepEqual(await after((w) => (w.status.helper = running(3))), []);
  assert.deepEqual(await after((w) => (w.status.helper = { ...idle, spentUsd: 1e6 })), []);
  assert.deepEqual(await after((w) => (w.status.helper = { state: "waiting" })), []);
  assert.deepEqual(await after((w) => (w.status.helper = { state: "running" })), [], "its helpers not known");
  assert.deepEqual(await after((w) => (w.tasks.helper = [project("own")])), []);
  assert.deepEqual(await after((w) => Object.assign(w, { tasks: { ...w.tasks, helper: [project("own")] } }, { status: { ...w.status, helper: running(1, ["id-own"]) } })), [about("b")], "its one project is in hand");
  const w = world();
  await w.look(4);
  assert.deepEqual(w.rows("lead", () => true, () => []), [], "free, but none has room");
});

test("one helper between two threads does not end a full bot's wait, and no answer once does not either", async () => {
  assert.deepEqual([loadOf(running(3), card(4), notFree).full, loadOf(running(3), card(4), notFree, true).full, loadOf(running(2), card(4), notFree, true).full], [false, true, false]);
  assert.equal(loadOf(running(0, [], 1), card(1), notFree, true).full, false);
  const w = world();
  await w.look(2);
  w.status.builder = running(3, ["id-a"]);
  await w.next();
  w.status.builder = null;
  assert.deepEqual(await w.next(), [about("b")]);
  w.status.builder = "gone";
  assert.deepEqual(await w.next(), []);
});

test("a project a thread is on does not wait, by its own row or one of its steps, unless that thread failed", async () => {
  const step = { id: "id-step", kind: "doc", note: "projects/b/lifecycle.csv", disposition: "actionable" };
  const tasks = [project("a"), project("b"), step, project("ab"), project("theirs", { holds: false, disposition: "waiting" }), project("new", { unassigned: true })];
  const names = (touched) => waitingIn(tasks, new Set(touched), T0, movable).map((task) => task.id);
  assert.deepEqual(names(["id-a"]), ["id-b", "id-ab"]);
  assert.deepEqual(names(["id-a", "id-step"]), ["id-ab"]);
  const w = world();
  w.status.builder.helpers.details.push({ status: "failed", claims: ["id-b:v1"] });
  assert.deepEqual(await w.look(4), [about("b")]);
});

test("the row starts its manager once, is never one to build, and who is free changing brings nothing back", async () => {
  const w = world();
  await w.look(4);
  const rows = w.rows("lead");
  const task = async (item) => (await workTasks("lead", { items: [], projects: [item] }))[0];
  const one = await task(rows[0]);
  assert.deepEqual([one.disposition, movable(one, w.at), stuck(one, w.at), kindOf(one), planOf([one]).yours.count], ["review", false, true, "yours", 1]);
  assert.deepEqual([one.overloaded, one.ask, one.room.length], ["builder", shareAsk("builder"), 2]);
  const two = await task({ ...rows[0], room: [] });
  assert.equal(one.version, two.version);
  assert.notEqual(one.id, (await task({ path: about("b"), status: "in progress" })).id, "beside the manager's own row of the same project");
  assert.equal(wakesFor([[one.id, one.version]], {}, w.at).wake, true);
});

test("one manager is shown the most urgent few", async () => {
  const w = world();
  w.tasks.builder = [...Array.from({ length: MAX_SHOWN }, (_, i) => project(`p${i}`)), project("zz", { priority: "P0" }), project("due", { due: T0 })];
  for (const task of w.tasks.builder) w.holders[task.note] = "builder";
  const shown = await w.look(4);
  assert.deepEqual([shown.length, shown[0], shown[1]], [MAX_SHOWN, about("due"), about("zz")]);
});

test("the switch: off, nothing is asked and nothing is shown", async () => {
  assert.deepEqual([undefined, "on", "off", " OFF ", "0", "no"].map((value) => shareWorkOn({ CONTEXT_SHARE_WORK: value })), [false, true, false, false, false, false]);
  const w = world();
  await w.look(4);
  w.on = false;
  assert.deepEqual([w.shown(), w.wake()], [[], null]);
  w.on = true;
  assert.equal(w.wake(), w.at + LOOK_MS);
});

test("the workspace's own list: added after the bot's own projects, with only free bots that have room", () => {
  const { sql } = durableSqlite();
  const props = { [about("mine")]: { status: "in progress", assignee: "Lead" }, [about("b")]: { status: "in progress", assignee: "Builder" }, [about("over")]: { status: "done", assignee: "Builder" }, [about("person")]: { status: "in progress", assignee: "@nora" } };
  const byName = (name) => (["lead", "builder", "helper"].includes(String(name).toLowerCase()) ? { ...card(4), slug: String(name).toLowerCase(), props: { ...card(4).props, mail_name: String(name).toLowerCase() } } : null);
  const asked = [];
  const watch = stallWatch(appDb(sql), {
    rows: { filesUnder: () => Object.keys(props).map((path, i) => ({ path, noteId: `n${i}` })), byNoteId: () => null }, noteText: () => null,
    facts: { props: ({ paths }) => ({ props: paths.map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: props[path] }) })) }) },
    bots: () => ({ cardOf: byName, cardOfMail: byName }), inbox: () => null, sees: () => true, tell() {}, projectsRoot: () => "projects", areasRoot: () => "areas",
    seats: () => ["builder", "helper"].map((actor, i) => ({ id: `pos-${i}`, title: `Seat ${i}`, kind: "bot", actor })), now: () => T0,
    shared: (bot, sees, roomFor, at) => (asked.push([bot, at]), [{ path: about("b"), room: roomFor(["helper", "nobody"]) }]),
  });
  const rows = watch.owned("lead", () => true, T0);
  assert.deepEqual(rows.map((row) => row.path), [about("mine"), about("b")]);
  assert.deepEqual(rows[1].room, [{ bot: "helper", positions: ["Seat 1"], room: 4 }]);
  assert.deepEqual(asked, [["lead", T0]]);
  assert.deepEqual(Object.keys(props).map((path) => watch.heldBy(path)), ["lead", "builder", null, null]);
});

test("the real object: its cards, projects and runner give the manager the row, and its own check-in shows it", async () => {
  const claims = [];
  const states = { builder: () => ({ ok: true, ...running(4, claims) }), helper: () => ({ ok: true, ...idle }), lead: () => ({ ok: true, ...idle }), spent: () => ({ ok: true, ...idle, spentUsd: 1e6 }) };
  const env = { CONTEXT_SHARE_WORK: "on", CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "on", BOT_RUNNER: { fetch: async (url, init) => Response.json(url.endsWith("/status") ? states[JSON.parse(init.body).bot]() : { ok: true }) } };
  const { store, put } = await objectOf("ws_fake", { env });
  projectsOnHere(store.sql);
  store.rows.runnerWorkspace("fake");
  store.members.setMeta("identity", { kind: "personal", slug: "nora" });
  const bot = (name) => cardText({ holder: name, mail_name: name, bot: name, system: null, runs_on: "cloudflare", harness: "claude-code", helper_limit: 4 });
  store.rows.put(["projects", "projects/a", "projects/b", "organization", "organization/positions", "organization/positions/helping", ...["builder", "helper", "lead", "spent"].flatMap((name) => [`bots/nora/${name}`])].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  await Promise.all(["builder", "helper", "lead", "spent"].map((name, i) => put(10 + i, `bots/nora/${name}/about.md`, bot(name))));
  await put(15, "organization/positions/helping/about.md", "---\nid: helping\nkind: bot\nholder: Helper\nactor: helper\n---\n");
  const text = (assignee) => `---\nstatus: in progress\nowner: Lead\nassignee: ${assignee}\npriority: P1\n---\n\n# Fake\n`;
  await put(20, about("a"), text("Builder"));
  await put(21, about("b"), text("Builder"));
  assert.equal(store.apps.of("projects").app.projectStalls.heldBy(about("b")), "builder");
  for (const name of Object.keys(states)) store.workWake.noted(name);
  assert.equal(typeof store.apps.of("projects").app.shareWork.wake(), "number");
  const rows = await store.apps.of("projects").app.projectStalls.owned("builder", () => true);
  const [a] = await workTasks("builder", { items: [], projects: rows.filter((row) => row.path === about("a")) });
  claims.push(a.id);
  const start = Date.now();
  let seen;
  for (let i = 0; i < 4; i += 1) seen = await store.apps.of("projects").app.shareWork.run(start + i * LOOK_MS);
  assert.deepEqual(seen, { full: 1, waiting: 1, free: 2, told: 1 }, "one past today's limit is not free");
  const shown = store.apps.of("projects").app.projectStalls.owned("lead", () => true, start + 3 * LOOK_MS).filter((row) => row.overloaded);
  assert.deepEqual(shown.map((row) => [row.path, row.overloaded, row.priority]), [[about("b"), "builder", "P1"]]);
  assert.deepEqual(shown[0].room.map((each) => [each.bot, each.room]), [["helper", 4]], "lead sits in no seat");
  const ran = [];
  await store.apps.run(async (kind, failed, work) => void ran.push([kind, failed, typeof work]));
  // `objectApps.test.mjs` proves the alarm runs what is registered.
  assert.ok(ran.some(([kind, failed]) => kind === "sharework" && failed === "share_work_failed"), "it is registered as a job");
  assert.ok(Object.hasOwn(store.due.held(), "sharework"), "and the object asks when it is due");
});

test("a busy bot's projects are left with it unless the switch is on", async () => {
  const asked = [];
  const env = { CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "on", BOT_RUNNER: { fetch: async (url) => (asked.push(url), Response.json({ ok: true })) } };
  const wakeWith = async (extra) => {
    const { store, put } = await objectOf("ws_fake", { env: { ...env, ...extra } });
    projectsOnHere(store.sql);
    store.rows.runnerWorkspace("fake");
    store.members.setMeta("identity", { kind: "personal", slug: "nora" });
    store.rows.put([{ id: "g-0", path: "bots/nora/builder", kind: "folder", at: 1 }]);
    await put(10, "bots/nora/builder/about.md", cardText({ holder: "builder", mail_name: "builder", bot: "builder", system: null, runs_on: "cloudflare", harness: "claude-code", helper_limit: 4 }));
    store.workWake.noted("builder");
    return store.apps.of("projects").app.shareWork;
  };
  const off = await wakeWith({});
  assert.equal(off.wake(), null);
  assert.equal(await off.run(), null);
  assert.deepEqual(asked, [], "no runner is asked");
  assert.equal(typeof (await wakeWith({ CONTEXT_SHARE_WORK: "on" })).wake(), "number");
});
