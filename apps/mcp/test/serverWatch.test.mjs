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

import { addRun, addUse, projectsOf } from "../src/workspaceStore/projectUse.js";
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
  const use = (projects, fresh, part = "helper", bot = null) => addUse(sql, { projects, part, fresh, cacheWrite: 0, cacheRead: 100, output: 3 }, 2_000_000, w.clock.now, bot);
  const asked = [];
  const real = object.store.sql;
  // The object's own rows stay; only the count is read from here.
  object.store.sql = new Proxy(real, { get: (target, name) => (name === "exec" ? (text, ...values) => (text.includes("ws_project_use") ? (asked.push(text), sql.exec(text, ...values)) : target.exec(text, ...values)) : target[name]) });
  assert.equal((await arm(w, w.alice, "data/bots/about.md")).body.last?.outcome, "ok");
  assert.deepEqual(asked, [], "a workspace with no such sheet is asked nothing");

  const project = async (n, slug, held) => {
    object.store.rows.put([{ id: `f-${n}`, path: `projects/${slug}/about.md`, kind: "file", at: w.clock.now, storageKey: `notes/${noteId(n)}.md`, noteId: noteId(n), etag: `e-${n}` }]);
    await object.store.objects.put(`notes/${noteId(n)}.md`, `---\nid: ${held}\nstatus: in progress\n---\n\nA project.\n`);
  };
  await project(60, "org-app", "ALICE-7");
  await project(61, "secret-deal", "ALICE-8");
  await project(62, "group-deal", "ALICE-9");
  // The person who started the sync is in the group, and most who read the sheet are not.
  object.store.members.put("members", [{ userId: w.alice.user, personalWorkspaceId: w.alice.pwid, role: "owner", groups: ["deals"], at: 2 }]);
  const rules = (version, ...hidden) => object.store.rows.putRules({ ...RULES, etag: `m.${version}`, accessVersion: version, folders: [...RULES.folders, { prefix: "projects", visibility: "team" }], notes: [...RULES.notes, { path: "projects/group-deal/about.md", visibility: "@deals" }, { path: "projects/secret-deal/hidden-bot/about.md", visibility: "@deals" }, ...hidden.map((slug) => ({ path: `projects/${slug}/about.md`, visibility: "private" }))] });
  rules(2, "secret-deal");
  sqlLabel(object.store);
  // A start's folder names are looked up in the object's own projects, and it answers nobody with them.
  assert.deepEqual(projectsOf(object.store.facts, ["org-app", "secret-deal", "nowhere"]), ["ALICE-7", "ALICE-8", "?"]);
  addRun(sql, { kind: "helper", projects: ["ALICE-7"] }, w.clock.now);
  use(["ALICE-7"], 16);
  use(["ALICE-8"], 4);
  use(["ALICE-9"], 2);
  use(["?"], 1);
  use([], 6);
  // Two bots' own turns: one the team sees, one it doesn't.
  const card = (n, slug) => object.store.rows.put([{ id: `f-${n}`, path: `projects/${slug}/about.md`, kind: "file", at: w.clock.now, storageKey: `notes/${noteId(n)}.md`, noteId: noteId(n), etag: `e-${n}` }]);
  card(70, "helpful-bot");
  card(71, "secret-deal/hidden-bot");

  const id = noteId(52);
  object.store.rows.put([{ id: "f-pdays", path: "data/bots/project-days.csv", kind: "file", at: 4, storageKey: `files/${id}.csv`, noteId: id, etag: "e-p" }]);
  // `note` is a column somebody added, and the last row is theirs.
  await bucket.put(`files/${id}.csv`, "row,day,id,project,part,runs,answers,new_tokens,cached_tokens,output_tokens,list_usd,note\n2026-10-01 ALICE-7 helper,2026-10-01,ALICE-7,org-app,helper,1,1,7,0,0,1.1,launch\n,2026-10-01,,mine,,,,,,,,total\n");
  let puts = 0;
  const put = bucket.put.bind(bucket);
  bucket.put = async (...args) => ((puts += String(args[0]).includes(id) ? 1 : 0), await put(...args));
  const synced = async () => {
    w.clock.now += 60 * MINUTE;
    await dataObject(w, w.alice.pwid).instance.alarm();
    const text = await (await bucket.get(`files/${id}.csv`)).text();
    return { text, rows: parseSheet(text).rows.map((row) => ({ ...row })) };
  };
  const said = (rows) => rows.map(({ day, id: held, project: name, new_tokens, note }) => [day === "2026-10-01" ? "old" : "new", held, name, new_tokens, note].join("|")).sort();
  assert.ok((await synced()).rows.some(({ new_tokens }) => new_tokens === "16"), "a day with no bot's own turns is written as well");
  puts = 0;
  use(["ALICE-7"], 30, "turn", noteId(70));
  use([], 31, "turn", noteId(71));
  const first = await synced();
  const turns = (rows) => rows.filter(({ part }) => part === "turn").map(({ id: held, project: name, bot, new_tokens }) => [held, name, bot, new_tokens].join("|")).sort();
  assert.deepEqual(turns(first.rows), ["|none|helpful-bot|30", "|none|not listed|31"], "a bot's own turns are its cost and no project's");
  assert.deepEqual(said(first.rows.filter(({ part }) => part !== "turn")), ["new||no id|1|", "new||none|6|", "new|ALICE-7|org-app|16|", "new|ALICE-8|not listed|4|", "new|ALICE-9|not listed|2|", "old|ALICE-7|org-app|7|launch", "old||mine||total"].sort());
  const { row, day, ...counts } = first.rows.find((each) => each.new_tokens === "16");
  assert.equal(row, `${day} ALICE-7 helper`);
  assert.deepEqual(counts, { id: "ALICE-7", project: "org-app", part: "helper", bot: "", runs: "1", answers: "1", new_tokens: "16", cached_tokens: "100", output_tokens: "3", list_usd: "2", note: "" });
  assert.deepEqual([puts, (await synced()).text, puts], [1, first.text, 1], "nothing new is not written");

  // Renamed: every row of it, old ones too, goes by the new name, and what somebody wrote beside it stays.
  await put(`files/${id}.csv`, first.text.replace(/(ALICE-7 helper.*,2),/, "$1,mine"));
  await project(60, "org-suite", "ALICE-7");
  assert.deepEqual(said((await synced()).rows).filter((each) => each.includes("ALICE-7")), ["new|ALICE-7|org-suite|16|mine", "old|ALICE-7|org-suite|7|launch"]);
  card(70, "renamed-bot");
  // A row from before the days the object still holds is named anew as well, of a bot with no turn since.
  card(72, "quiet-bot");
  const old = (await (await bucket.get(`files/${id}.csv`)).text()).split("\n").find((line) => line.includes("helpful-bot"));
  await put(`files/${id}.csv`, `${(await (await bucket.get(`files/${id}.csv`)).text()).trimEnd()}\n${old.replaceAll(day, "2026-10-01").replace(noteId(70), noteId(72))}\n`);
  assert.deepEqual(turns((await synced()).rows), ["|none|not listed|31", "|none|quiet-bot|30", "|none|renamed-bot|30"]);
  // Hidden: its name goes from every row and its history stays. Shown again, so does its name.
  rules(3, "secret-deal", "org-suite");
  const hidden = await synced();
  assert.doesNotMatch(hidden.text, /org-|secret-deal|group-deal/);
  assert.deepEqual(said(hidden.rows).filter((each) => each.includes("ALICE-7")), ["new|ALICE-7|not listed|16|mine", "old|ALICE-7|not listed|7|launch"]);
  rules(4, "secret-deal");
  assert.equal((await synced()).rows.filter(({ project: name }) => name === "org-suite").length, 2);

  // When the projects or the counts can't be read, the sheet stays as it is, and the run says so.
  const kept = await (await bucket.get(`files/${id}.csv`)).text();
  const outcome = async () => {
    const { text } = await synced();
    assert.equal(text, kept);
    const { last } = (await arm(w, w.alice, "data/bots/about.md")).body;
    return [last.outcome, last.said];
  };
  const { projectList } = object.store.facts;
  object.store.facts.projectList = () => ({ served: false });
  assert.match((await outcome()).join(" "), /^partial server-days\.csv is up to date, but .*couldn't read this workspace's projects/);
  object.store.facts.projectList = projectList;
  const { byNoteId } = object.store.rows;
  object.store.rows.byNoteId = (value) => { if (value === noteId(70)) throw new Error("no"); return byNoteId(value); };
  assert.match((await outcome()).join(" "), /^partial .*couldn't read this workspace's bots/);
  object.store.rows.byNoteId = byNoteId;
  const counting = object.store.sql;
  object.store.sql = new Proxy(real, { get: (target, name) => (name === "exec" ? (text, ...values) => { if (text.includes("ws_project_use")) throw new Error("no"); return target.exec(text, ...values); } : target[name]) });
  assert.match((await outcome()).join(" "), /^partial .*couldn't read what each project used/);
  object.store.sql = counting;
  // So does one somebody changed by hand.
  await put(`files/${id}.csv`, "day,project\n2026-10-01,mine\n");
  await synced();
  assert.match((await arm(w, w.alice, "data/bots/about.md")).body.last.said, /project-days\.csv is missing the column/);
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

test("the hourly cache sheet counts closed hours once across projects, with writes as new input", { skip }, async () => {
  const { w } = await sheetWorld();
  const { object, bucket } = w.alice;
  const sql = durableSqlite().sql;
  const real = object.store.sql;
  object.store.sql = new Proxy(real, { get: (target, name) => name === "exec" ? (text, ...values) => {
    if (text.includes("ws_project_use ")) throw new Error("daily storage unavailable");
    const hourly = text.includes("ws_project_use_hours") || values.includes("ws_project_use_hours");
    return (hourly ? sql : target).exec(text, ...values);
  } : target[name] });
  const id = noteId(53);
  const key = "files/" + id + ".csv";
  object.store.rows.put([{ id: "f-cache", path: "data/bots/cache-hours.csv", kind: "file", at: 5, storageKey: key, noteId: id, etag: "e-c" }]);
  await bucket.put(key, "hour:date,new_tokens:number,cached_tokens:number\n");
  const hour = Math.floor(w.clock.now / 3600000) * 3600000;
  const add = (at, part) => addUse(sql, { projects: ["A-1", "A-2"], part, fresh: 10, cacheWrite: 5, cacheRead: 85, output: 7 }, 100, at);
  // An empty workspace has no hours yet. Reading never needs the daily project table.
  const first = await arm(w, w.alice, "data/bots/about.md");
  assert.equal(first.body.last?.outcome, "ok");
  w.clock.now += 2 * MINUTE;
  add(hour - 1, "helper");
  add(hour - 2, "turn");
  add(hour, "turn");
  const read = async () => parseSheet(await (await bucket.get(key)).text()).rows.map((row) => ({ ...row }));
  const prev = { hour: new Date(hour - 3600000).toISOString(), new_tokens: "30", cached_tokens: "170" };
  assert.equal((await arm(w, w.alice, "data/bots/about.md")).body.last?.outcome, "ok");
  assert.deepEqual(await read(), [prev]);
  w.clock.now += 3600000;
  await dataObject(w, w.alice.pwid).instance.alarm();
  assert.deepEqual(await read(), [prev, { hour: new Date(hour).toISOString(), new_tokens: "15", cached_tokens: "85" }]);
});
