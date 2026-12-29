/**
 * Which runner takes a thread (`packages/shared/src/texContract/nodeRunner.cjs`, SUPA-367,
 * docs/decisions/app-and-console/runners.md). A known no is never overruled, what is not known comes after what is, and
 * starts made at the same moment spread out. Every value is synthetic.
 *
 * Sabotage record (Dec 24 2026): with the thread count left out of the sort, a known no let through, "not known" ranked
 * with known, or a pick made a moment ago not counted against the room, the test named for it fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import engineChoice from "../../../packages/shared/src/texContract/engineChoice.cjs";
import nodeRunner from "../../../packages/shared/src/texContract/nodeRunner.cjs";

const { LASTING, NEEDS, pickRunner, runnerOf, runnerOrder, runnersOf } = nodeRunner;

const computer = (id, over = {}) => runnerOf({ place: "computer", computer: id, name: id, engines: ["claude-code"], machine: true, internet: "full", repos: null, pays: "computer", memoryMb: 16_384, resumes: true, online: true, room: 2, closed: null, ...over });
const environment = (over = {}) => runnerOf({ place: "environment", engines: ["claude-code", "codex"], machine: true, internet: "listed", repos: ["acme/site"], pays: "environment", memoryMb: 4096, resumes: true, online: true, room: null, closed: null, ...over });
const worker = (over = {}) => runnerOf({ place: "worker", engines: ["pi"], machine: false, internet: "none", repos: [], pays: "us", memoryMb: null, resumes: false, online: true, room: null, closed: null, ...over });

const lines = (props) => engineChoice.engineLinesOf({ system: "tex", ...props }, "bot");
const ON_COMPUTERS = runnerOrder(lines({ harness: "claude-code", runs_on: "computer" }));
const CODE = { machine: true };
const NOTES = { machine: false };
const picked = (answer) => answer.runner?.id ?? null;
const why = (answer) => Object.fromEntries(answer.dropped.map(({ id, lacks, waits }) => [id, [...lacks, ...waits]]));

test("a card's lines say which places are tried, in what order and with which engine", () => {
  const order = (props) => runnerOrder(lines(props)).map(({ place, computer: on, engine }) => [place, on, engine]);
  assert.deepEqual(order({ harness: "codex", runs_on: "computer" }), [["computer", "any", "codex"], ["environment", null, "codex"], ["worker", null, "pi"]]);
  assert.deepEqual(order({ harness: "codex", runs_on: "computer", computer: "mac_1", only_my_computers: "on" }), [["computer", "mac_1", "codex"]]);
  assert.deepEqual(order({ harness: "claude-code", runs_on: "cloudflare" }), [["environment", null, "claude-code"], ["worker", null, "pi"]]);
  // Our own models run no commands, so a bot on them has its coding done by a tool in its environment.
  assert.deepEqual(order({ harness: "pi" }), [["worker", null, "pi"], ["environment", null, "claude-code"]]);
  // One that names a computer for its helpers has it done there first, and in the environment when that can't take it.
  assert.deepEqual(order({ harness: "pi", computer: "mac_1" }), [["worker", null, "pi"], ["computer", "mac_1", "claude-code"], ["environment", null, "claude-code"]]);
  // A card that chooses nothing, or can't be read, is no place: never a guess. `only_my_computers` holds even then.
  for (const props of [{}, { harness: "codex" }, { harness: "codex", runs_on: "laptop" }, { harness: "codex", runs_on: "cloudflare", only_my_computers: "on" }, { harness: "pi", only_my_computers: "maybe" }]) assert.deepEqual(order(props), [], JSON.stringify(props));
  assert.deepEqual(runnerOrder(undefined), []);
  assert.deepEqual(runnerOrder({ choice: { engine: "pi", place: "worker" }, onlyMine: true }), []);
  assert.equal(runnerOrder(lines({ harness: "pi" }), { cloud: "box" })[1].place, "box");
});

test("five threads go to five different computers when five have room", () => {
  const five = ["mac_1", "mac_2", "mac_3", "mac_4", "mac_5"].map((id) => computer(id, { room: 5 }));
  const held = {};
  const went = [];
  // All five start before any computer reports the first: each pick is counted as it is made.
  for (let n = 0; n < 5; n += 1) {
    const { runner } = pickRunner(CODE, [...five, environment()], ON_COMPUTERS, { held });
    went.push(runner.computer);
    const was = held[runner.id] ?? { threads: 0, pending: 0 };
    held[runner.id] = { threads: was.threads + 1, pending: was.pending + 1 };
  }
  assert.deepEqual([...went].sort(), ["mac_1", "mac_2", "mac_3", "mac_4", "mac_5"]);
  // The sixth goes back to a computer rather than on to the environment: the card's order holds while there is room.
  assert.equal(pickRunner(CODE, [...five, environment()], ON_COMPUTERS, { held }).runner.place, "computer");
});

test("with as many threads on each, the one with the most room is next, and a full one is never picked", () => {
  assert.equal(picked(pickRunner(CODE, [computer("a", { room: 1 }), computer("b", { room: 3 })], ON_COMPUTERS)), "computer:b");
  // Picked a moment ago and not counted by its room yet: its last slot is taken.
  const held = { "computer:a": { threads: 0, pending: 1 } };
  const full = pickRunner(CODE, [computer("a", { room: 1 })], ON_COMPUTERS, { held });
  assert.deepEqual([picked(full), full.wait, why(full)], [null, true, { "computer:a": ["room"] }]);
});

test("fewest threads comes before most room, so one big computer doesn't take them all", () => {
  const two = [computer("big", { room: 9 }), computer("small", { room: 1 })];
  assert.equal(picked(pickRunner(CODE, two, ON_COMPUTERS, { held: { "computer:big": { threads: 1, pending: 0 } } })), "computer:small");
});

test("a runner known to lack a need is never picked, whatever the card asks", () => {
  const cases = [
    ["engine", CODE, { engines: ["codex"] }],
    ["machine", CODE, { machine: false }],
    ["internet", { ...CODE, internet: true }, { internet: "none" }],
    ["repo", { repo: "acme/api" }, { repos: ["acme/site"] }],
    ["memory", { ...CODE, memoryMb: 8192 }, { memoryMb: 4096 }],
    ["conversation", { ...CODE, conversation: { place: "computer", computer: "b" } }, {}],
    ["conversation", { ...CODE, conversation: { place: "computer", computer: "a" } }, { resumes: false }],
  ];
  for (const [need, needs, over] of cases) {
    const answer = pickRunner(needs, [computer("a", over)], ON_COMPUTERS);
    assert.deepEqual([picked(answer), answer.wait, answer.missing, why(answer)], [null, false, [need], { "computer:a": [need] }], need);
  }
  assert.deepEqual([...new Set(cases.map(([need]) => need))].sort(), [...NEEDS].sort(), "every need has its case");
  // It is dropped for good even while it is also full or away: waiting would not help.
  const away = pickRunner(CODE, [computer("a", { engines: [], online: false, room: 0 })], ON_COMPUTERS);
  assert.deepEqual([picked(away), away.wait], [null, false]);
});

test("not known comes after known, and is not a no", () => {
  const onEither = { repo: "Acme/Site" };
  // The computer is first on the card, but only the environment is known to have the repository.
  assert.equal(picked(pickRunner(onEither, [computer("a"), environment()], ON_COMPUTERS)), "environment");
  assert.equal(picked(pickRunner(onEither, [computer("a", { repos: ["acme/site"] }), environment()], ON_COMPUTERS)), "computer:a");
  assert.equal(picked(pickRunner(onEither, [computer("a"), environment({ repos: ["acme/api"] })], ON_COMPUTERS)), "computer:a");
  assert.equal(picked(pickRunner({ ...CODE, internet: true }, [computer("a", { internet: null }), computer("b", { room: 1 })], ON_COMPUTERS)), "computer:b");
});

test("work that needs no machine goes where the card says first, and to our models only as it allows", () => {
  const all = [worker(), environment(), computer("a")];
  const on = (props, needs, runners = all) => picked(pickRunner(needs, runners, runnerOrder(lines(props))));
  // Whoever pays today still pays: a card on the person's plan keeps its notes threads on that plan's runners.
  assert.equal(on({ harness: "claude-code", runs_on: "computer" }, NOTES), "computer:a");
  assert.equal(on({ harness: "claude-code", runs_on: "cloudflare" }, NOTES), "environment");
  assert.equal(on({ harness: "pi" }, NOTES), "worker");
  assert.equal(on({ harness: "pi" }, CODE), "environment");
  assert.deepEqual([on({ harness: "pi", computer: "any" }, CODE), on({ harness: "pi", computer: "any" }, NOTES)], ["computer:a", "worker"]);
  assert.equal(on({ harness: "pi", computer: "any" }, CODE, [worker(), environment(), computer("a", { closed: "runnerTooOld" })]), "environment");
  // As the last backup, and never with only_my_computers on.
  const away = [worker(), environment({ online: false }), computer("a", { online: false })];
  assert.equal(on({ harness: "claude-code", runs_on: "computer" }, NOTES, away), "worker");
  assert.equal(on({ harness: "claude-code", runs_on: "computer" }, CODE, away), null);
  const mine = pickRunner(NOTES, away, runnerOrder(lines({ harness: "claude-code", runs_on: "computer", only_my_computers: "on" })));
  assert.deepEqual([picked(mine), mine.wait, why(mine)], [null, true, { worker: ["not_chosen"], environment: ["not_chosen"], "computer:a": ["offline"] }]);
});

test("a named computer is the only one, and every runner that was passed over says why", () => {
  const order = runnerOrder(lines({ harness: "claude-code", runs_on: "computer", computer: "b" }));
  assert.equal(picked(pickRunner(CODE, [computer("a"), computer("b")], order)), "computer:b");
  const none = pickRunner(CODE, [computer("a"), computer("b", { closed: "limit_day" }), environment({ closed: "badEnvironment" }), worker()], order);
  assert.deepEqual([picked(none), none.wait], [null, true]);
  assert.deepEqual(why(none), { "computer:a": ["not_chosen"], "computer:b": ["closed"], environment: ["closed"], worker: ["machine"] });
  assert.equal(none.dropped.find(({ id }) => id === "computer:b").closed, "limit_day");
  // Closed for good is not waited for.
  for (const closed of LASTING) assert.equal(pickRunner(CODE, [computer("b", { closed })], order).wait, false, closed);
  // One that just refused is passed over, and tried again only when nothing else can take it.
  assert.equal(picked(pickRunner(CODE, [computer("b"), environment()], order, { refused: ["computer:b"] })), "environment");
  // No runner at all is not a missing need.
  assert.deepEqual(pickRunner(CODE, [], order), { runner: null, engine: null, wait: false, dropped: [], missing: [] });
});

test("missing names only what no allowed runner has", () => {
  const answer = pickRunner({ repo: "acme/api" }, [computer("a", { repos: [], engines: [] }), environment(), worker()], ON_COMPUTERS);
  assert.deepEqual([picked(answer), answer.wait, answer.missing], [null, false, ["repo"]]);
  const mixed = pickRunner({ repo: "acme/api" }, [computer("a", { engines: [] }), environment()], ON_COMPUTERS);
  assert.deepEqual([mixed.missing, why(mixed)], [[], { "computer:a": ["engine"], environment: ["repo"] }]);
});

test("runner readings a computer reported survive the contract and unsafe values are dropped", () => {
  const health = { state: "fresh", stale: false, reason: null, sampledAtMs: 1000, receivedAtMs: 2000, sampleIntervalMs: 30000, units: { time: "ms", percent: "%", memory: "MiB", disk: "MiB", processRss: "MiB" }, available: true, cpu: { available: true, percent: 12.5 }, memory: { available: true, totalMiB: 8192, availableMiB: 4200, usedPercent: 48.73 }, rootDisk: { available: true, totalMiB: 51200, availableMiB: 18200, usedPercent: 64.45 }, processes: { available: true, items: [{ pid: 42, name: "node", cpuPercent: 8.25, rssMiB: 512 }] } };
  const got = runnerOf({ place: "computer", computer: "a", name: "a", engines: ["claude-code"], machine: true, internet: "full", repos: null, pays: "computer", memoryMb: 16384, resumes: true, online: true, room: 2, freeMb: null, closed: null, load: 0.42, freeDiskMb: 18200, health });
  assert.equal(got.load, 0.42);
  assert.equal(got.freeDiskMb, 18200);
  assert.deepEqual(got.health, health);
  const without = runnerOf({ place: "environment", engines: ["claude-code"], machine: true, internet: "listed", repos: null, pays: "environment", memoryMb: 4096, resumes: true, online: true, room: null, freeMb: null, closed: null });
  assert.deepEqual(Object.keys(without).sort(), ["closed", "computer", "engines", "freeMb", "id", "internet", "machine", "memoryMb", "name", "online", "pays", "place", "repos", "resumes", "room"]);
  const bad = runnerOf({ place: "computer", computer: "a", engines: ["claude-code"], machine: true, internet: "full", repos: null, pays: "computer", memoryMb: 1, resumes: true, online: true, room: 0, freeMb: 0, closed: null, load: -1, freeDiskMb: "big", health: { state: "fresh", stale: 0, available: true, cpu: { available: true, percent: 200 }, memory: { available: true, totalMiB: -1, availableMiB: null, usedPercent: 150 }, processes: { available: true, items: [{ pid: 0, name: "x" }, { pid: 2, name: "y".repeat(40), cpuPercent: 5, rssMiB: 1 }] } } });
  assert.equal(bad.load, null);
  assert.equal(bad.freeDiskMb, null);
  assert.deepEqual(bad.health.cpu, { available: true, percent: null });
  assert.equal(bad.health.memory.totalMiB, null);
  assert.equal(bad.health.memory.usedPercent, null);
  assert.deepEqual(bad.health.processes.items, [{ pid: 2, name: "y".repeat(32), cpuPercent: 5, rssMiB: 1 }]);
  assert.equal(runnerOf({ place: "computer", computer: "a", health: { state: "weird" } }).health, null);
});

test("a runner that can't be read says nothing it might not have", () => {
  for (const bad of [null, "x", [], {}, { place: "laptop" }, { place: "computer" }, { place: "computer", computer: "../x" }]) assert.equal(runnerOf(bad), null);
  assert.deepEqual(runnerOf({ place: "environment", engines: ["pi", "bash", 3], machine: "yes", internet: "some", repos: ["acme/site", "../x", 4], pays: "them", memoryMb: -1, room: "2", online: 1, closed: {} }), {
    id: "environment", place: "environment", computer: null, name: "", engines: ["pi"], machine: false, internet: null, repos: ["acme/site"], pays: null, memoryMb: null, resumes: false, online: false, room: null, freeMb: null, closed: "closed",
  });
  // The id is made from the place, never taken from the answer, and one runner is listed once.
  assert.deepEqual(runnersOf([{ place: "computer", computer: "a", id: "worker" }, { place: "computer", computer: "a", online: true }, null]).map(({ id, online }) => [id, online]), [["computer:a", false]]);
  assert.deepEqual(runnersOf({}), []);
});
