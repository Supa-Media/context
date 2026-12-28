/**
 * Room on a computer kept for its owner's bots is counted by memory (`src/workspaceStore/machineRoom.js`, SUPA-367,
 * docs/decisions/app-and-console/runners.md): by task and never by bot, with room for quick turns that long work can't
 * take, and nothing changed on any other computer. Every value is synthetic.
 */
import assert from "node:assert/strict";
import test from "node:test";
import nodeRunner from "../../../packages/shared/src/texContract/nodeRunner.cjs";
import { fitsMemory, memoryOf, memoryRoom } from "../src/workspaceStore/machineRoom.js";
import { machineRunners } from "../src/workspaceStore/machineRunners.js";
import { FACTS, machineWorld } from "./machineWorld.mjs";

const GB = 1024;
const OWNER = "user_owner";
const server = (gb, more = {}) => ({ ownerId: OWNER, bots: "mine", dedicated: true, service: true, facts: { memoryMb: gb * GB - 700 }, ...more });
const heavy = { memoryMb: 6144 };
const turn = { kind: "turn", memoryMb: 2048 };
const fill = (machine, ask) => {
  const live = [];
  while (fitsMemory(machine, live, ask) && live.length < 200) live.push({ kind: ask.kind, memoryMb: memoryOf(ask) });
  return live;
};

test("a server takes the long work the design says, and still has room for its quick turns", () => {
  for (const [gb, long, turns] of [[64, 8, 4], [128, 17, 8], [192, 28, 8]]) {
    const live = fill(server(gb), { kind: "helper" });
    assert.equal(live.length, long, `${gb} GB`);
    assert.equal(fitsMemory(server(gb), live, { kind: "helper", weight: "light" }), memoryRoom(server(gb), live).threads >= 2048);
    for (let n = 0; n < turns; n += 1) {
      assert.equal(fitsMemory(server(gb), live, turn), true, `turn ${n + 1} on ${gb} GB`);
      live.push(turn);
    }
    assert.equal(fitsMemory(server(gb), live, { kind: "helper" }), false);
  }
});

const byUse = (gb, more = {}) => server(gb, { facts: { memoryMb: gb * GB - 700, sizedRuns: true, keepsMb: 2048 }, ...more });

test("where the runner keeps less than a run's most, a server holds what its runner says it does", () => {
  // The same numbers as `apps/machine-runner/src/boxes/room.rs`.
  for (const [gb, long, turns] of [[64, 24, 4], [128, 52, 8], [192, 84, 8], [256, 116, 8]]) {
    for (const weight of ["heavy", "light"]) {
      const live = fill(byUse(gb), { kind: "helper", weight });
      assert.equal(live.length, long, `${weight} on ${gb} GB`);
      for (let n = 0; n < turns; n += 1) {
        assert.equal(fitsMemory(byUse(gb), live, turn), true, `turn ${n + 1} on ${gb} GB`);
        live.push(turn);
      }
      assert.equal(fitsMemory(byUse(gb), live, turn), false);
    }
  }
  // Only a runner that keeps runs to a size may keep less for them, and a number that is none is not counted with.
  for (const facts of [{ keepsMb: 2048 }, { sizedRuns: true, keepsMb: 0 }, { sizedRuns: true, keepsMb: "2048" }]) {
    assert.equal(fill(server(128, { facts: { memoryMb: 128 * GB, ...facts } }), { kind: "helper" }).length, 17);
  }
});

test("long work stops at three for every four threads, light or heavy, and quick turns still get in", () => {
  for (const keeps of [true, false]) {
    const at = (cores) => (keeps ? byUse(128, { facts: { memoryMb: 128 * GB - 700, sizedRuns: true, keepsMb: 2048, cores } }) : server(256, { facts: { memoryMb: 256 * GB, cores } }));
    for (const [cores, long] of [[16, 12], [8, 6], [4, 3], [1, 1]]) {
      for (const weight of ["heavy", "light"]) {
        const live = fill(at(cores), { kind: "helper", weight });
        assert.equal(live.length, long, `${weight} on ${cores} threads`);
        assert.equal(memoryRoom(at(cores), live).threads, 0);
        // A run of a bot that is no turn is long work too.
        assert.equal(fitsMemory(at(cores), live, {}), false);
        for (let n = 0; n < 8; n += 1) {
          assert.equal(fitsMemory(at(cores), live, turn), true, `turn ${n + 1} on ${cores} threads`);
          live.push(turn);
        }
        // Turns take none of long work's places: one is free again as soon as a long one ends.
        live.shift();
        assert.equal(fitsMemory(at(cores), live, { weight }), true);
      }
    }
    // More than its most, from before there was one: nothing is ended, and nothing more starts.
    assert.equal(fitsMemory(at(16), Array(20).fill({ kind: "helper", ...heavy }), { weight: "light" }), false);
  }
});

test("a bot's own turn, kept as a helper with the turn it answers, has the turns' room when memory is full too", () => {
  const own = { kind: "helper", turn: { id: "bot_1" }, memoryMb: 6144 };
  const live = fill(byUse(64), { kind: "helper" });
  for (let n = 0; n < 4; n += 1) {
    assert.equal(fitsMemory(byUse(64), live, own), true, `own turn ${n + 1}`);
    live.push(own);
  }
  assert.equal(fitsMemory(byUse(64), live, own), false);
  live.shift();
  assert.equal(fitsMemory(byUse(64), live, { kind: "helper" }), true);
});

test("there, heavy work starts only where its whole size is free beside the system's share", () => {
  const at = (freeMemoryMb) => byUse(128, { status: { freeMemoryMb } });
  const fits = (free, ask) => fitsMemory(at(free), [heavy], ask);
  assert.deepEqual([fits(14 * GB, {}), fits(14 * GB - 1, {})], [true, false]);
  assert.deepEqual([fits(2048, { weight: "light" }), fits(2047, { weight: "light" })], [true, false]);
  assert.deepEqual([fits(2048, turn), fits(2047, turn)], [true, false]);
  assert.equal(fitsMemory(byUse(8), [], {}), true);
  assert.equal(fitsMemory(byUse(8, { status: { freeMemoryMb: 5000 } }), [heavy], {}), false);
});

test("work that says nothing is heavy, a turn is light whatever it says, and what is really free holds when it is less", () => {
  assert.deepEqual([memoryOf(), memoryOf({ kind: "helper", weight: "tiny" }), memoryOf({ weight: "light" }), memoryOf({ kind: "turn", weight: "heavy" })], [6144, 6144, 2048, 2048]);
  // A run kept before sizes were is heavy too.
  assert.equal(memoryRoom(server(64), [{}]).threads, memoryRoom(server(64), [heavy]).threads);
  assert.deepEqual(memoryRoom(server(64, { status: { freeMemoryMb: 12_000 } }), [heavy]), { turns: 12_000, threads: 12_000 - 8192 });
  assert.equal(fitsMemory(server(64, { status: { freeMemoryMb: 12_000 } }), [heavy], {}), false);
});

test("a small computer takes one heavy run while it does nothing, and only then", () => {
  assert.equal(fitsMemory(server(8), [], {}), true);
  assert.equal(fitsMemory(server(8), [turn], {}), false);
  assert.equal(fitsMemory(server(8), [turn], turn), true);
});

test("any other computer is not counted by memory", () => {
  for (const more of [{ dedicated: false }, { bots: "workspace" }, { facts: {} }]) {
    assert.equal(memoryRoom(server(64, more), [heavy]), null);
    assert.equal(fitsMemory(server(64, more), Array(50).fill(heavy), {}), true);
  }
});

const NODE_FACTS = { ...FACTS, memoryMb: 32 * GB, cores: 16, whenRule: true, botRuns: true, turnRuns: true, helperRuns: true, messageAcks: true, runChecks: true };
async function paired(facts = {}, settings = { bots: "mine", dedicated: true, limits: { slots: 8 } }) {
  const w = machineWorld({ workspaceId: "ws_team" });
  const machine = await w.add("mch_1");
  const runner = await w.connect(machine, { hello: { facts: { ...NODE_FACTS, ...facts }, slots: { recommended: 8, most: 8 } } });
  w.machines.set("mch_1", settings);
  let n = 0;
  const start = async (more = {}) => {
    const { chat: _chat, fromOwner: _from, askerId: _asker, ...rest } = w.assignment("mch_1", { jobId: `t-${(n += 1)}`, folder: "@work", kind: "helper", bot: { ownerId: OWNER, name: "triage" }, runId: undefined, ...more });
    return await w.call("ws.machine.assign", rest);
  };
  const listed = () => machineRunners(w.machines, () => true, { ownerId: OWNER, name: "triage" })[0];
  return { w, runner, start, listed };
}

test("a start that doesn't fit is refused as busy, by task and not by bot, and what is listed says the same", async () => {
  // 32 GB: 8 for the system, 4 for two turns, so three heavy runs.
  const { w, start, listed } = await paired();
  assert.deepEqual([listed().freeMb, listed().room], [20 * GB, 8]);
  for (let n = 0; n < 3; n += 1) assert.equal((await start({ bot: { ownerId: OWNER, name: `bot${n}` } })).ok, true);
  assert.deepEqual([(await start()).code, listed().freeMb], ["busy", 2 * GB]);
  // The memory a run holds is what was asked for it, and light work still fits.
  assert.equal((await start({ weight: "light" })).ok, true);
  assert.deepEqual([(await start({ weight: "light" })).code, listed().freeMb], ["busy", 0]);
  assert.deepEqual(w.machines.liveRuns("mch_1").map((run) => run.memoryMb).sort(), [2048, 6144, 6144, 6144]);
  // Room is back when one ends.
  w.machines.end(w.machines.liveRuns("mch_1").find((run) => run.memoryMb === 6144).runId, { outcome: "finished" });
  assert.equal((await start()).ok, true);
});

test("only a runner that keeps runs to a size is told one, and memory alone holds it", async () => {
  const plain = await paired();
  await plain.start();
  assert.equal("memoryMb" in plain.runner.last(), false);
  const sized = await paired({ sizedRuns: true, memoryMb: 128 * GB, cores: 128 });
  assert.equal(sized.listed().room, null);
  for (let n = 0; n < 17; n += 1) assert.equal((await sized.start()).ok, true, `heavy ${n + 1}`);
  assert.equal((await sized.start()).code, "busy");
  assert.equal(sized.runner.last().memoryMb, 6144);
  // One that keeps less for each run takes as many as it says, and says it has room until then.
  const more = await paired({ sizedRuns: true, keepsMb: 2048, memoryMb: 128 * GB, cores: 128 });
  for (let n = 0; n < 52; n += 1) {
    assert.equal(more.listed().freeMb >= 6144, true, `listed before ${n + 1}`);
    assert.equal((await more.start()).ok, true, `heavy ${n + 1}`);
  }
  assert.deepEqual([(await more.start()).code, more.listed().freeMb], ["busy", 0]);
  assert.equal(more.runner.last().memoryMb, 6144);
  // Sixteen threads stop long work long before that memory does, whichever bot asks, until one ends.
  const busy = await paired({ sizedRuns: true, keepsMb: 2048, memoryMb: 128 * GB });
  for (let n = 0; n < 12; n += 1) assert.equal((await busy.start({ bot: { ownerId: OWNER, name: `bot${n % 3}` } })).ok, true, `long ${n + 1}`);
  assert.deepEqual([(await busy.start()).code, (await busy.start({ weight: "light" })).code, busy.listed().freeMb], ["busy", "busy", 0]);
  // Each start it had no room for is said once in the log, in counts.
  const said = [];
  const log = console.log;
  console.log = (line) => said.push(JSON.parse(line));
  try { await busy.start(); } finally { console.log = log; }
  assert.equal(said.length, 1);
  assert.deepEqual(Object.keys(said[0]).sort(), ["event", "freeMb", "jobId", "long", "machineId", "own", "turns"]);
  assert.deepEqual([said[0].event, said[0].own, said[0].long, said[0].turns], ["computer_full", false, 12, 0]);
  busy.w.machines.end(busy.w.machines.liveRuns("mch_1")[0].runId, { outcome: "finished" });
  assert.equal(busy.listed().freeMb >= 6144, true);
  assert.equal((await busy.start()).ok, true);
  // A computer that isn't kept for bots keeps its slots, whatever its runner says.
  const own = await paired({ sizedRuns: true, memoryMb: 128 * GB }, { bots: "mine", limits: { slots: 2 } });
  assert.deepEqual([own.listed().room, own.listed().freeMb], [2, null]);
  assert.deepEqual([(await own.start()).ok, (await own.start()).ok, (await own.start()).code], [true, true, "busy"]);
});

test("the usual day of run time doesn't stop a server held by memory, and one its owner set does", async () => {
  const worked = async (facts, limits = {}) => {
    const { w, start } = await paired({ memoryMb: 64 * GB, ...facts }, { bots: "mine", dedicated: true, limits: { slots: 8, ...limits } });
    const { runId } = await start();
    w.machines.end(runId, { outcome: "finished", wallMs: 21 * 3_600_000 });
    // What the computer's own page is told agrees with what starts.
    assert.equal(w.machines.used("mch_1").dayCounts, facts.sizedRuns !== true || limits.dayMs !== undefined);
    return (await start()).code ?? "started";
  };
  assert.deepEqual([await worked({ sizedRuns: true }), await worked({})], ["started", "limit_day"]);
  assert.equal(await worked({ sizedRuns: true }, { dayMs: 6 * 3_600_000 }), "limit_day");
  assert.equal(await worked({ sizedRuns: true }, { weekMs: 10 * 3_600_000 }), "limit_week");
});

test("a thread goes where its bot already works while there is room, and to another server when there isn't", () => {
  const { pickRunner, runnerOf } = nodeRunner;
  const on = (id, freeMb, more = {}) => runnerOf({ place: "computer", computer: id, engines: ["claude-code"], machine: true, internet: "full", repos: null, pays: "computer", memoryMb: 65_536, resumes: true, online: true, room: null, freeMb, ...more });
  const order = [{ place: "computer", computer: "any", engine: "claude-code" }];
  const pick = (needs, runners, held) => { const { runner, wait } = pickRunner({ machine: true, ...needs }, runners, order, { held }); return runner?.computer ?? (wait ? "wait" : null); };
  const two = [on("a", 40_000), on("b", 20_000)];
  assert.equal(pick({}, two), "a");
  assert.equal(pick({}, two, { "computer:b": { threads: 2 } }), "b");
  assert.equal(pick({}, two, { "computer:b": { threads: 2, pending: 2, pendingMb: 16_000 } }), "a");
  assert.equal(pick({ weight: "light" }, two, { "computer:b": { threads: 2, pending: 2, pendingMb: 16_000 } }), "b");
  assert.equal(pick({}, [on("a", 6143), on("b", 0)]), "wait");
  assert.equal(pick({ weight: "light" }, [on("a", 6143), on("b", 0)]), "a");
  // A server comes before a person's own computer, whose threads still spread out.
  const own = (id) => on(id, null, { room: 4 });
  assert.equal(pick({}, [own("m1"), on("z", 8000)]), "z");
  assert.equal(pick({}, [own("m1"), own("m2"), on("z", 100)], { "computer:m1": { threads: 1 } }), "m2");
});
