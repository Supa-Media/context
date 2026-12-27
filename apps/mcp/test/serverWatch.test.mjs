/**
 * Whether the bots' server is up, looked at every five minutes (`src/workspaceStore/serverWatch.js`), the routines that
 * wait for it (`areaRoutines.js` `happened`), and the hourly sheet (`src/data/sync/runServer.js`). Seyi, 2026-12-27: "it
 * doesn't have to notify me, just update the metric and alert torvalds maybe".
 */

import test from "node:test";
import assert from "node:assert/strict";

import { FACTS, machineWorld, sqlite } from "./machineWorld.mjs";
import { arm, dataObject, NOW, noteId, RULES, skip, world } from "./dataSyncWorld.mjs";
import { areaRoutinesWatch } from "../src/workspaceStore/areaRoutines.js";
import { LOOK_MS, serverWatch } from "../src/workspaceStore/serverWatch.js";
import { keptForAll } from "../src/workspaceStore/machineRoom.js";
import { parseSheet } from "../src/sheets/csv.js";
import worker from "../src/index.js";
import { createWorkerCtx } from "./workerCtx.mjs";
import areaRoutinesLib from "../../../packages/shared/src/areaRoutines.cjs";

import { addRun, addUse } from "../src/workspaceStore/projectUse.js";
import { durableSqlite } from "./durableSqlite.mjs";
const { areaRoutineNext, areaRoutineOf, areaRoutineWhen } = areaRoutinesLib;
const MINUTE = 60_000;
const READY = { type: "status", ready: true, busy: 0, freeMemoryMb: 4096 };

/** A server kept for every bot, connected, and a watch on it whose word is kept in `told`. */
async function watched({ dedicated = true } = {}) {
  const w = machineWorld({ clock: { at: Date.parse("2026-12-27T14:00:00Z") } });
  const machine = await w.add("mch_1");
  const hello = { facts: { ...FACTS, sizedRuns: true, environments: true } };
  const server = await w.connect(machine, { hello });
  if (dedicated) w.machines.set("mch_1", { bots: "workspace", dedicated: true });
  const told = [];
  let broken = false;
  const watch = serverWatch(w.sql, {
    servers: () => w.machines.list().filter(keptForAll),
    happened: (event) => {
      if (broken) throw new Error("no routines");
      told.push(event);
      return [{ outcome: "sent" }];
    },
    now: () => w.clock.at,
  });
  /** One look, `status` said just before it, or nothing said when null. */
  const look = async (socket, status = READY) => {
    w.clock.at += LOOK_MS;
    if (status !== null) await w.frame(socket, status);
    watch.run();
  };
  return { ...w, w, machine, server, hello, told, watch, look, breakIt: (value) => (broken = value) };
}

test("a stop is told once when two looks in a row agree, and again when it is over", async () => {
  const s = await watched();
  s.watch.run();
  await s.look(s.server);
  assert.deepEqual(s.told, []);
  // It lost its power: its socket stays, and it says nothing.
  await s.look(s.server, null);
  assert.deepEqual(s.told, [], "one bad look tells nobody");
  await s.look(s.server, null);
  await s.look(s.server, null);
  assert.deepEqual(s.told, ["server-down"]);
  await s.look(s.server);
  assert.deepEqual(s.told, ["server-down"], "one good look is not over yet");
  await s.look(s.server);
  await s.look(s.server);
  assert.deepEqual(s.told, ["server-down", "server-back"]);
  assert.deepEqual(s.watch.days(), [{ day: "2026-12-27", minutes: 40, up: 25 }]);
});

test("a server that says it is not ready, or whose socket closed, is down", async () => {
  const s = await watched();
  await s.look(s.server, { ...READY, ready: false, notReady: "memory" });
  await s.look(s.server, { ...READY, ready: false, notReady: "memory" });
  assert.deepEqual(s.told, ["server-down"]);
  await s.look(s.server);
  await s.look(s.server);
  s.server.readyState = 3;
  await s.w.sockets.closed(s.server);
  await s.look(s.server, null);
  await s.look(s.server, null);
  assert.deepEqual(s.told, ["server-down", "server-back", "server-down"]);
});

test("a release that cuts its connection for some seconds takes nothing off the day", async () => {
  const s = await watched();
  s.watch.run();
  s.clock.at += LOOK_MS;
  await s.w.frame(s.server, READY);
  s.server.readyState = 3;
  await s.w.sockets.closed(s.server);
  s.watch.run();
  assert.equal(s.w.sockets.online("mch_1"), false);
  assert.deepEqual(s.watch.days(), [{ day: "2026-12-27", minutes: 10, up: 10 }]);
});

test("word that could not be sent is tried again at the next look", async () => {
  const s = await watched();
  s.breakIt(true);
  await s.look(s.server, null);
  await s.look(s.server, null);
  assert.deepEqual(s.told, []);
  s.breakIt(false);
  await s.look(s.server, null);
  assert.deepEqual(s.told, ["server-down"]);
});

test("a look comes every five minutes, once, and minutes fall in the Eastern day", async () => {
  const s = await watched();
  assert.equal(s.watch.wake(), s.clock.at);
  s.watch.run();
  assert.equal(s.watch.wake(), s.clock.at + LOOK_MS);
  s.clock.at += MINUTE;
  s.watch.run();
  assert.equal(s.watch.days()[0].minutes, 5, "a look that is not due counts nothing");
  // Eleven at night in New York is the next day in UTC.
  s.clock.at = Date.parse("2026-12-28T04:00:00Z");
  s.watch.run();
  assert.deepEqual(s.watch.days(), [{ day: "2026-12-27", minutes: 10, up: 5 }], "the hours nobody looked are not counted");
  s.clock.at = Date.parse("2027-02-10T15:00:00Z");
  s.watch.run();
  assert.deepEqual(s.watch.days().map(({ day }) => day), ["2027-02-10"], "old days go");
});

test("somebody's own computer is never watched, and a server given up leaves nothing to tell", async () => {
  const own = await watched({ dedicated: false });
  assert.equal(own.watch.wake(), null);
  own.watch.run();
  assert.deepEqual(own.watch.days(), []);
  const s = await watched();
  await s.look(s.server, null);
  s.machines.remove("mch_1");
  await s.look(s.server, null);
  assert.deepEqual(s.told, []);
  assert.equal(s.watch.wake(), null);
});

const SEATS = "organization/positions";
const DOWN = `${SEATS}/cto/routines/when-server-down/look.md`;

test("a routine can wait for the server instead of a time", () => {
  const routine = areaRoutineOf(DOWN, SEATS);
  assert.deepEqual(routine, { area: `${SEATS}/cto`, folder: "when-server-down", name: "look", cadence: { unit: "event", every: 1, event: "server-down" } });
  assert.deepEqual({ ...areaRoutineNext(routine, "Look.\n", 0), settings: null }, { at: null, problems: [], settings: null });
  assert.equal(areaRoutineWhen(routine, "Look.\n"), "When the bots' server goes down");
  for (const odd of ["when-it-rains", "constructor"]) assert.equal(areaRoutineOf(`${SEATS}/cto/routines/${odd}/x.md`, SEATS).cadence, null);
});

test("what waits for the server goes to whoever holds the seats now, and nothing else does", () => {
  const notes = new Map([
    ["n1", { path: DOWN, text: "Look.\n" }],
    ["n2", { path: `${SEATS}/server-lead/routines/when-server-down/look.md`, text: "Find the cause.\n" }],
    ["n3", { path: `${SEATS}/server-lead/routines/when-server-back/over.md`, text: "Write it down.\n" }],
    ["n4", { path: `${SEATS}/server-lead/routines/when-server-down/old.md`, text: "---\npaused: true\n---\nOld.\n" }],
    ["n5", { path: `${SEATS}/ceo/routines/when-server-down/look.md`, text: "A person's seat.\n" }],
  ]);
  const seats = new Map([
    [`${SEATS}/cto/about.md`, { kind: "bot", holder: "Ada", actor: "ada" }],
    [`${SEATS}/server-lead/about.md`, { kind: "bot", holder: "Bo", actor: "bo" }],
    [`${SEATS}/ceo/about.md`, { kind: "human", holder: "@lin", actor: "lin" }],
  ]);
  const told = [];
  const routines = areaRoutinesWatch(sqlite(), {
    rows: { filesUnder: (prefix) => [...notes].filter(([, note]) => note.path.startsWith(prefix)).map(([id, note]) => ({ path: note.path, noteId: id })), byNoteId: (id) => notes.get(id) ?? null },
    objects: { get: (key) => ({ body: new TextEncoder().encode(notes.get(/^notes\/(.+)\.md$/.exec(key)[1]).text) }) },
    facts: { props: ({ paths }) => ({ served: true, props: paths.filter((path) => seats.has(path)).map((path) => ({ path, sealed: false, props: JSON.stringify({ properties: seats.get(path) }) })) }) },
    findAreasRoot: () => null,
    tell: (message) => told.push(message),
    defer: (work) => work(),
    now: () => NOW,
  });
  assert.deepEqual(routines.run(), [], "never by the clock");
  assert.deepEqual(routines.happened("server-down").map(({ outcome }) => outcome).sort(), ["no_bot", "sent", "sent"]);
  assert.deepEqual(told.map(({ bot, note }) => [bot, note]).sort(), [["ada", DOWN], ["bo", `${SEATS}/server-lead/routines/when-server-down/look.md`]]);
  told.length = 0;
  seats.set(`${SEATS}/server-lead/about.md`, { kind: "bot", holder: "Cy", actor: "cy" });
  routines.happened("server-back");
  assert.deepEqual(told.map(({ bot }) => bot), ["cy"]);
  assert.equal(routines.state().routines.find(({ path }) => path === DOWN).problem, undefined);
});

/** The workspace's own project label, as its counter keeps it once it has handed a number out. */
const sqlLabel = (store) => store.facts.projectIdNext({ label: "ALICE" });

/** Alice's workspace with the bots' server source, and a sheet somebody already keeps two columns of. */
async function sheetWorld() {
  const w = await world();
  const ids = { about: noteId(50), days: noteId(51) };
  const { object, bucket } = w.alice;
  object.store.rows.put([
    { id: "d-bots", path: "data/bots", kind: "folder", at: 1 },
    { id: "f-babout", path: "data/bots/about.md", kind: "file", at: 2, storageKey: `notes/${ids.about}.md`, noteId: ids.about, etag: "e-b" },
    { id: "f-bdays", path: "data/bots/server-days.csv", kind: "file", at: 3, storageKey: `files/${ids.days}.csv`, noteId: ids.days, etag: "e-d" },
  ]);
  await object.store.objects.put(`notes/${ids.about}.md`, "---\nsource: server\nname: Bots\n---\n\nThe bots' server.\n");
  await bucket.put(`files/${ids.days}.csv`, "day,turns,answered,minutes,up\n2026-11-24,100,99,1440,1340\n");
  object.store.serverWatch = { days: () => [{ day: "2026-11-25", minutes: 60, up: 55 }] };
  object.store.machines ??= {};
  object.store.machineSockets ??= {};
  return { w, ids, sheet: async () => parseSheet(await (await bucket.get(`files/${ids.days}.csv`)).text()).rows.map((row) => ({ ...row })) };
}

test("the sheet takes each day's minutes, and the columns somebody else keeps stay theirs", { skip }, async () => {
  const { w, sheet } = await sheetWorld();
  const armed = await arm(w, w.alice, "data/bots/about.md");
  assert.equal(armed.body.last?.outcome, "ok", JSON.stringify(armed.body));
  assert.deepEqual(await sheet(), [
    { day: "2026-11-24", turns: "100", answered: "99", minutes: "1440", up: "1340" },
    { day: "2026-11-25", turns: "", answered: "", minutes: "60", up: "55" },
  ]);
  const key = `files/${noteId(51)}.csv`;
  await w.alice.bucket.put(key, (await (await w.alice.bucket.get(key)).text()).replace("2026-11-25,,", "2026-11-25,10,9"));
  w.alice.object.store.serverWatch = { days: () => [{ day: "2026-11-25", minutes: 120, up: 115 }] };
  w.clock.now += 60 * MINUTE;
  await dataObject(w, w.alice.pwid).instance.alarm();
  assert.deepEqual((await sheet())[1], { day: "2026-11-25", turns: "10", answered: "9", minutes: "120", up: "115" });
});

test("what each project used goes into the sheet beside it, once somebody makes that sheet", { skip }, async () => {
  const { w } = await sheetWorld();
  const { object, bucket } = w.alice;
  const sql = durableSqlite().sql;
  addRun(sql, { kind: "helper", projects: ["org-app"] }, w.clock.now);
  addUse(sql, { projects: ["org-app"], part: "helper", fresh: 10, cacheWrite: 5, cacheRead: 100, output: 3 }, 2_000_000, w.clock.now);
  const asked = [];
  const real = object.store.sql;
  // The object's own rows stay; only the count is read from here.
  object.store.sql = new Proxy(real, { get: (target, name) => (name === "exec" ? (text, ...values) => (text.includes("ws_project_use") ? (asked.push(text), sql.exec(text, ...values)) : target.exec(text, ...values)) : target[name]) });
  assert.equal((await arm(w, w.alice, "data/bots/about.md")).body.last?.outcome, "ok");
  assert.deepEqual(asked, [], "a workspace with no such sheet is asked nothing");
  const id = noteId(52);
  // Two names of one project everybody sees, and one only its owner does.
  addUse(sql, { projects: ["ALICE-7"], part: "helper", fresh: 1, cacheWrite: 0, cacheRead: 0, output: 0 }, 0, w.clock.now);
  addUse(sql, { projects: ["secret-deal"], part: "helper", fresh: 4, cacheWrite: 0, cacheRead: 0, output: 0 }, 0, w.clock.now);
  addUse(sql, { projects: ["group-deal"], part: "helper", fresh: 2, cacheWrite: 0, cacheRead: 0, output: 0 }, 0, w.clock.now);
  addUse(sql, { projects: [], part: "turn", fresh: 6, cacheWrite: 0, cacheRead: 0, output: 0 }, 0, w.clock.now);
  const project = async (n, slug, held) => {
    object.store.rows.put([{ id: `f-${slug}`, path: `projects/${slug}/about.md`, kind: "file", at: 2, storageKey: `notes/${noteId(n)}.md`, noteId: noteId(n), etag: `e-${n}` }]);
    await object.store.objects.put(`notes/${noteId(n)}.md`, `---\nid: ${held}\nstatus: in progress\n---\n\nA project.\n`);
  };
  await project(60, "org-app", "ALICE-7");
  await project(61, "secret-deal", "ALICE-8");
  await project(62, "group-deal", "ALICE-9");
  // The person who started the sync is in the group, and most who read the sheet are not.
  object.store.members.put("members", [{ userId: w.alice.user, personalWorkspaceId: w.alice.pwid, role: "owner", groups: ["deals"], at: 2 }]);
  const rules = (version, ...hidden) => object.store.rows.putRules({ ...RULES, etag: `m.${version}`, accessVersion: version, folders: [...RULES.folders, { prefix: "projects", visibility: "team" }], notes: [...RULES.notes, { path: "projects/group-deal/about.md", visibility: "@deals" }, ...hidden.map((slug) => ({ path: `projects/${slug}/about.md`, visibility: "private" }))] });
  rules(2, "secret-deal");
  sqlLabel(object.store);
  object.store.rows.put([{ id: "f-pdays", path: "data/bots/project-days.csv", kind: "file", at: 4, storageKey: `files/${id}.csv`, noteId: id, etag: "e-p" }]);
  await bucket.put(`files/${id}.csv`, "row,day,project,part,runs,answers,new_tokens,cached_tokens,output_tokens,list_usd\n2026-10-01 org-app helper,2026-10-01,org-app,helper,1,1,7,0,0,1.1\n2026-10-01 not listed helper,2026-10-01,not listed,helper,1,1,3,0,0,0.2\n");
  const synced = async () => {
    w.clock.now += 60 * MINUTE;
    await dataObject(w, w.alice.pwid).instance.alarm();
    const text = await (await bucket.get(`files/${id}.csv`)).text();
    return { text, all: parseSheet(text).rows.map((row) => ({ ...row })) };
  };
  const { text, all } = await synced();
  const [older, rows] = [all.filter(({ day }) => day === "2026-10-01"), all.filter(({ day }) => day !== "2026-10-01")];
  assert.deepEqual(older.map(({ project, new_tokens }) => [project, new_tokens]), [["org-app", "7"], ["not listed", "3"]]);
  assert.ok(!rows.some((row) => Object.values(row).some((value) => /secret-deal|group-deal/.test(value))));
  assert.deepEqual(rows.map(({ project, part, new_tokens }) => [project, part, new_tokens]).sort(), [["none", "turn", "6"], ["not listed", "helper", "6"], ["org-app", "helper", "16"]]);
  const { row, day, ...counts } = { ...rows.find((each) => each.project === "org-app") };
  assert.equal(row, `${day} org-app helper`);
  assert.deepEqual(counts, { project: "org-app", part: "helper", runs: "1", answers: "2", new_tokens: "16", cached_tokens: "100", output_tokens: "3", list_usd: "2" });
  assert.equal((await synced()).text, text, "nothing new is written as it was");

  // Hidden since: its name goes from every day, and nothing it used is there twice.
  rules(3, "secret-deal", "org-app");
  const hidden = await synced();
  assert.doesNotMatch(hidden.text, /org-app/);
  assert.deepEqual(hidden.all.map(({ project, new_tokens, list_usd }) => [project, new_tokens, list_usd]).sort(), [["none", "6", "0"], ["not listed", "10", "1.3"], ["not listed", "22", "2"]]);

  // Everything shown: the days still held have no `not listed` row left behind.
  object.store.rows.putRules({ ...RULES, etag: "m.4", accessVersion: 4, folders: [...RULES.folders, { prefix: "projects", visibility: "team" }] });
  const shown = (await synced()).all.filter(({ day }) => day !== "2026-10-01").map(({ project, new_tokens }) => [project, new_tokens]).sort();
  assert.deepEqual(shown, [["group-deal", "2"], ["none", "6"], ["org-app", "16"], ["secret-deal", "4"]]);

  // A sheet somebody changed by hand is left alone, and said, with the server's own still written.
  await bucket.put(`files/${id}.csv`, "day,project\n2026-10-01,mine\n");
  w.clock.now += 60 * MINUTE;
  await dataObject(w, w.alice.pwid).instance.alarm();
  const { last } = (await arm(w, w.alice, "data/bots/about.md")).body;
  assert.deepEqual([last.outcome, /project-days\.csv is missing the column/.test(last.said)], ["partial", true], JSON.stringify(last));
});

test("when Context can't say how the server was, nothing is written", { skip }, async () => {
  const { w, sheet } = await sheetWorld();
  delete w.alice.object.store.machines;
  const armed = await arm(w, w.alice, "data/bots/about.md");
  assert.equal(armed.body.last?.outcome, "failed", JSON.stringify(armed.body));
  assert.equal((await sheet()).length, 1);
});

test("an agent may start this source, never one of Context's own usage", { skip }, async () => {
  const { w, ids } = await sheetWorld();
  const ask = async () => {
    const response = await worker.fetch(
      new Request("https://gateway.test/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${w.alice.aiToken}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "manage", arguments: { action: "data_sync", args: { op: "arm", about: "data/bots/about.md" } } } }),
      }),
      w.env,
      createWorkerCtx(),
    );
    const text = await response.text();
    const line = text.split("\n").find((entry) => entry.startsWith("data:"));
    return JSON.parse(line ? line.slice("data:".length) : text).result;
  };
  assert.match((await ask()).content[0].text, /^Started syncing data\/bots\/about\.md hourly\. Last run: ok/);
  await w.alice.object.store.objects.put(`notes/${ids.about}.md`, "---\nsource: usage\n---\n");
  assert.equal((await ask()).isError, true);
});
