// The simulator's token estimate (`sim/tokens.mjs`): how one conversation is counted, that it lands near a real day, and
// that a day at the real pace (`sim/load.mjs`) comes out near what the real bots made of it.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { REAL, realDay, realWords } from "../sim/load.mjs";
import { scoreOf } from "../sim/score.mjs";
import { CACHE_MS, MEASURED, Meter, READING_IN, deepseekUsd, settingsWith, tokenAssumptions, tokenWords, tokensOf, totalOf } from "../sim/tokens.mjs";
import { loadCode } from "../sim/world.mjs";

const SHAPE = { shared: 100, own: 50, reads: 10, grows: 10, writes: 5, resumed: 0, from: 0, trim: 1_000, requests: 1, skips: 0 };
const meterOf = (helper = {}) => new Meter({ "claude-code": { helper: { ...SHAPE, ...helper } } });
const open = (meter, key = null, model = "m") => meter.open({ engine: "claude-code", kind: "helper", model, key });

test("a conversation is read again whole on every request, and only what is new is written to the cache", () => {
  const meter = meterOf();
  assert.deepEqual(meter.ask(open(meter), 3, 0), { requests: 3, conversations: 1, fresh: 0, cacheWrite: 150 + 10 + 10, cacheRead: 150 + 160, output: 15 });
  // The next one alike finds the shared start in the cache; one on another model does not.
  assert.deepEqual(meter.ask(open(meter), 1, 1), { requests: 1, conversations: 1, fresh: 0, cacheWrite: 50, cacheRead: 100, output: 5 });
  assert.equal(meter.ask(open(meter, null, "other"), 1, 1).cacheWrite, 150);
});

test("a conversation left for longer than the cache keeps it is written again, and a long one is trimmed", () => {
  const meter = meterOf();
  meter.ask(open(meter, "a"), 1, 0);
  assert.deepEqual(meter.ask(open(meter, "a"), 1, CACHE_MS), { requests: 1, conversations: 0, fresh: 0, cacheWrite: 160, cacheRead: 0, output: 5 });
  // The trim is a request of its own: it reads all there was and writes the summary the conversation goes on with.
  const short = meterOf({ trim: 165 });
  const talk = open(short);
  short.ask(talk, 2, 0);
  assert.deepEqual(short.ask(talk, 1, 0), { requests: 2, conversations: 0, fresh: 0, cacheWrite: 10_050 + 10, cacheRead: 160 + 100, output: 10_005 });
});

test("a conversation grows faster while it reads itself in, and one gone on with starts large and mostly cached", () => {
  const meter = meterOf({ reads: 20, grows: 1 });
  const talk = open(meter);
  meter.ask(talk, 1, 0);
  assert.equal(meter.ask(talk, READING_IN, 0).cacheWrite, 20 * READING_IN);
  assert.equal(meter.ask(talk, 2, 0).cacheWrite, 2);
  const older = meterOf({ reads: 20, grows: 1, resumed: 0.5, from: 1_000, trim: 2_000 });
  older.ask(open(older), 1, 0);
  assert.deepEqual(older.ask(open(older), 2, 0), { requests: 2, conversations: 1, fresh: 0, cacheWrite: 50 + 1, cacheRead: 950 + 1_000, output: 10 });
});

test("parts of requests are carried over, never lost", () => {
  const meter = meterOf();
  const talk = open(meter);
  assert.equal(meter.ask(talk, 0.6, 0).requests, 0);
  assert.equal(meter.ask(talk, 0.6, 0).requests, 1);
  assert.equal(meter.ask(talk, 0.8, 0).requests, 1);
});

test("the share of conversations that needs no model uses nothing, spread evenly", () => {
  const meter = meterOf({ skips: 0.25 });
  assert.deepEqual(Array.from({ length: 8 }, () => meter.ask(open(meter), 1, 0).requests), [1, 1, 1, 0, 1, 1, 1, 0]);
});

test("--tokens changes the number it names, and says so when it names none", () => {
  assert.equal(settingsWith({ "helper.own": "1" }).codex.helper.own, 1);
  const one = settingsWith({ "codex.turn.requests": "2" });
  assert.deepEqual([one.codex.turn.requests, one["claude-code"].turn.requests], [2, MEASURED["claude-code"].turn.requests]);
  for (const wrong of [{ "helper.size": "1" }, { helper: "1" }, { "nobody.own": "1" }, { "helper.own": "" }, { "helper.own": "-1" }, { "helper.resumed": "2" }, { "helper.own": "Infinity" }]) assert.throws(() => settingsWith(wrong), /no number the token model/);
  assert.throws(() => settingsWith({ "helper.trim": "50000" }), /helper is trimmed at 50000/);
  assert.throws(() => settingsWith({ "helper.from": "300000" }), /codex.helper is trimmed at 250000/);
  assert.deepEqual(Object.keys(MEASURED.codex).sort(), Object.keys(MEASURED["claude-code"]).sort());
});

test("a report with changed numbers doesn't call them fitted", () => {
  assert.match(tokenAssumptions(settingsWith())[0], /these numbers are fitted/);
  assert.match(tokenAssumptions(settingsWith({ "helper.own": "1" }))[0], /changed some of these numbers/);
});

test("days add up by engine and kind, and are priced as DeepSeek does", () => {
  const use = { requests: 1, conversations: 1, fresh: 1e6, cacheWrite: 1e6, cacheRead: 1e6, output: 1e6 };
  const both = tokensOf([[["codex turn codex", use]], [["codex turn codex", use], ["claude-code helper m", use]]]);
  assert.equal(both.parts["codex turn"].fresh, 2e6);
  assert.equal(totalOf(both.all), 12e6);
  assert.ok(Math.abs(deepseekUsd("DeepSeek Flash", use) - 0.903) < 1e-9);
  assert.match(tokenWords(both, 1, { all: { ...both.all, cacheRead: 15e6 } })[0], /was 24\.0M, -50%/);
});

/** Half an hour of the real bots, Dec 27, 2026: the tokens the provider counted, and the runs by requests, `[requests, how many]`. */
const COUNTED = {
  "claude-code helper": { used: { cacheWrite: 5.17e6, cacheRead: 84.42e6, output: 0.83e6 }, runs: [[2, 5], [3, 9], [4, 9], [5, 6], [6, 5], [7, 2], [8, 3], [9, 1], [10, 1], [11, 8], [12, 3], [13, 6], [14, 4], [15, 1], [16, 3], [17, 3], [19, 2], [21, 2], [24, 1], [25, 3], [26, 1], [27, 1], [29, 1], [36, 1], [43, 1], [79, 1]] },
  "claude-code turn": { used: { cacheWrite: 2.48e6, cacheRead: 22.98e6, output: 0.31e6 }, runs: [[1, 1], [3, 19], [4, 20], [5, 9], [6, 7], [7, 3], [8, 4], [9, 7], [10, 2], [11, 1], [13, 4], [14, 1], [15, 1], [16, 1], [17, 2], [20, 1]] },
  "codex helper": { used: { cacheWrite: 1.64e6, cacheRead: 39.26e6, output: 0.09e6 }, runs: [[2, 3], [3, 6], [4, 5], [5, 2], [6, 7], [7, 1], [8, 1], [9, 2], [10, 1], [11, 2], [12, 2], [13, 1], [16, 2], [19, 1], [20, 1], [21, 1], [22, 2], [26, 2], [31, 1], [32, 1], [56, 1]] },
  "codex turn": { used: { cacheWrite: 1.1e6, cacheRead: 11.73e6, output: 0.03e6 }, runs: [[3, 1], [4, 2], [5, 5], [6, 22], [7, 8], [8, 6], [9, 1], [10, 3]] },
};

test("the estimate comes near what the provider counted for real runs", () => {
  const meter = new Meter();
  for (const [name, { runs }] of Object.entries(COUNTED)) {
    const [engine, kind] = name.split(" ");
    for (const [requests, count] of runs) for (let i = 0; i < count; i += 1) meter.ask(meter.open({ engine, kind, model: "m" }), requests, 0);
  }
  const { all, parts } = tokensOf([[...meter.used]]);
  const near = (name, use, used, by) => { for (const [key, real] of Object.entries(used)) assert.ok(Math.abs(use[key] / real - 1) < by, `${name} ${key}: ${(use[key] / real).toFixed(2)} times the real count`); };
  const sum = {};
  for (const [name, { used }] of Object.entries(COUNTED)) {
    near(name, parts[name], used, 0.25);
    for (const [key, real] of Object.entries(used)) sum[key] = (sum[key] ?? 0) + real;
  }
  near("all", all, sum, 0.1);
});

test("a day at the real pace replays exactly, and its helpers' requests are the ones that came", async () => {
  const code = await loadCode(fileURLToPath(new URL("../../../", import.meta.url)));
  const play = async () => {
    const { world, minutes } = realDay(code, { seed: 1, hours: 1, cardFields: { coordinator: "on" } });
    await world.run(minutes);
    assert.deepEqual(world.errors, []);
    return scoreOf(world);
  };
  const day = await play();
  assert.deepEqual((await play()).meter, day.meter);
  const tokens = tokensOf([day.meter]);
  const helpers = Object.entries(tokens.parts).filter(([name]) => name.endsWith("helper")).reduce((sum, [, use]) => sum + use.requests, 0);
  const real = REAL.made.helperRequests / REAL.hours;
  assert.ok(helpers > real * 0.6 && helpers < real * 1.4, `${helpers} helper requests in an hour, ${real} for real`);
  assert.match(realWords(tokens, 1).join("\n"), /Helpers: \d+ an hour \(the real bots 113/);
});

const run = (...args) => promisify(execFile)(process.execPath, ["--no-warnings", fileURLToPath(new URL("../sim/run.mjs", import.meta.url)), ...args], { maxBuffer: 64e6 });
const ORCHESTRATOR = fileURLToPath(new URL("../sim/exampleOrchestrator.mjs", import.meta.url));
const dayOf = async (...args) => JSON.parse((await run("--real", "--hours", "1", "--seed", "1", "--alone", "--json", ...args)).stdout);
const box = async (...args) => (await dayOf(...args)).tokens;
const real = (...args) => box("--orchestrator", ORCHESTRATOR, ...args);
const kinds = ({ parts }, kind) => Object.entries(parts).filter(([name]) => name.endsWith(` ${kind}`)).reduce((sum, [, use]) => ({ requests: sum.requests + use.requests, conversations: sum.conversations + use.conversations }), { requests: 0, conversations: 0 });

test("each flag changes the day it says it changes", async () => {
  const [base, half, lean] = await Promise.all([real(), real("--load", "0.5"), real("--tokens", "turn.skips=1", "--tokens", "helper.requests=0.5")]);
  assert.deepEqual(new Set(Object.keys(base.parts)), new Set(["claude-code turn", "claude-code helper", "codex turn", "codex helper"]));
  const helpers = kinds(base, "helper");
  assert.ok(kinds(half, "helper").requests < helpers.requests * 0.8);
  // The example starts a helper for every ask; the box coordinator gives a busy one more of its project's.
  const [shared, apart] = await Promise.all([box("--together", "1"), box("--together", "0")]);
  assert.ok(kinds(apart, "helper").conversations > kinds(shared, "helper").conversations);
  assert.equal(kinds(lean, "turn").requests, 0);
  assert.ok(Math.abs(kinds(lean, "helper").requests / helpers.requests - 0.5) < 0.1);
});

test("a turn given more takes longer, and a helper that goes on with its conversation is counted once", async () => {
  const [flat, steep, day] = await Promise.all([real("--tokens", "turn.more=0"), real("--tokens", "turn.more=5"), dayOf("--together", "1")]);
  assert.ok(kinds(steep, "turn").requests > kinds(flat, "turn").requests * 1.1);
  assert.ok(kinds(day.tokens, "helper").conversations <= day.batches.helpers, `${kinds(day.tokens, "helper").conversations} conversations of ${day.batches.helpers} helpers`);
});

test("days shared out to other processes are played with the same flags, and the price is one day's", async () => {
  const flags = ["--real", "--hours", "0.5", "--alone", "--together", "0.1", "--load", "0.7", "--tokens", "helper.requests=2"];
  const [here, there, words] = await Promise.all([run(...flags, "--json", "--seed", "1,2"), run(...flags, "--json", "--days", "2"), run(...flags, "--seed", "1,2")]);
  const { tokens } = JSON.parse(here.stdout);
  assert.deepEqual(JSON.parse(there.stdout).tokens, tokens);
  // Two days of half an hour are a twenty-fourth of one.
  assert.ok(words.stdout.includes(`$${(deepseekUsd("DeepSeek Flash", tokens.all) * 24).toFixed(2)} on DeepSeek Flash`));
});

test("a flag that means nothing stops the run", async () => {
  for (const [args, words] of [[["--real", "--load", "abc"], /not a number above 0/], [["--real", "--together", "90"], /share from 0 to 1/], [["--load", "0.5"], /not asked for/], [["--real", "--projects", "3"], /brings its own work/], [["--tokens", "turn.skips=30"], /no number the token model/], [["--real", "--load", "Infinity"], /not a number above 0/], [["--scenario", "after-main", "--tokens", "turn.own=5"], /a named failure has none/]]) {
    await assert.rejects(run(...args), (error) => error.code === 2 && words.test(error.stderr));
  }
});
