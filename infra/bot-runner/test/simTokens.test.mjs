// The simulator's token estimate (`sim/tokens.mjs`): how one conversation is counted, that it lands near a real day, and
// that a day at the real pace (`sim/load.mjs`) comes out near what the real bots made of it.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { REAL, realDay, realWords } from "../sim/load.mjs";
import { scoreOf } from "../sim/score.mjs";
import { CACHE_MS, MEASURED, Meter, deepseekUsd, settingsWith, tokenWords, tokensOf, totalOf } from "../sim/tokens.mjs";
import { loadCode } from "../sim/world.mjs";

const SHAPE = { shared: 100, own: 50, grows: 10, writes: 5, trim: 1_000, requests: 1, skips: 0 };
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
  for (const wrong of [{ "helper.size": "1" }, { helper: "1" }, { "nobody.own": "1" }, { "helper.own": "" }, { "helper.own": "-1" }]) assert.throws(() => settingsWith(wrong), /no number the token model/);
  assert.throws(() => settingsWith({ "helper.trim": "50000" }), /helper is trimmed at 50000/);
});

test("days add up by engine and kind, and are priced as DeepSeek does", () => {
  const use = { requests: 1, conversations: 1, fresh: 1e6, cacheWrite: 1e6, cacheRead: 1e6, output: 1e6 };
  const both = tokensOf([[["codex turn codex", use]], [["codex turn codex", use], ["claude-code helper m", use]]]);
  assert.equal(both.parts["codex turn"].fresh, 2e6);
  assert.equal(totalOf(both.all), 12e6);
  assert.ok(Math.abs(deepseekUsd("DeepSeek Flash", use) - 0.903) < 1e-9);
  assert.match(tokenWords(both, 1, { all: { ...both.all, cacheRead: 15e6 } })[0], /was 24\.0M, -50%/);
});

/** Dec 26, 2026 on Cloudflare: helpers by requests, `[requests, how many]`; each bot's main session requests; its tokens. */
const HELPERS = [[1, 1], [2, 1], [3, 1], [4, 22], [5, 25], [6, 39], [7, 43], [8, 27], [9, 24], [10, 32], [11, 28], [12, 29], [13, 36], [14, 35], [15, 17], [16, 22], [17, 29], [18, 34], [19, 22], [20, 23], [21, 26], [22, 17], [23, 24], [24, 16], [25, 19], [26, 19], [27, 10], [28, 18], [29, 23], [30, 18], [31, 16], [32, 9], [33, 12], [34, 8], [35, 6], [36, 6], [37, 8], [38, 11], [39, 9], [40, 4], [41, 6], [42, 3], [43, 2], [44, 4], [45, 3], [46, 4], [47, 4], [48, 2], [49, 5], [50, 5], [51, 3], [52, 5], [53, 5], [54, 1], [55, 3], [56, 1], [57, 1], [59, 2], [61, 1], [64, 1], [66, 1], [67, 3], [68, 1], [69, 1], [70, 1], [71, 1], [72, 2], [74, 1], [75, 1], [76, 1], [77, 1], [95, 1], [105, 1], [132, 1]];
const MAINS = [655, 245, 200, 169, 135, 114, 30];
const USED = { cacheWrite: 56.4e6, cacheRead: 1226.7e6, output: 8.9e6 };

test("the estimate comes within 15% of a real day's tokens", () => {
  const meter = new Meter();
  let now = 0;
  const talk = (kind, requests) => meter.ask(meter.open({ engine: "claude-code", kind, model: "m" }), requests, (now += 60_000));
  for (const [requests, count] of HELPERS) for (let i = 0; i < count; i += 1) talk("helper", requests);
  for (const requests of MAINS) talk("wake", requests);
  const { all } = tokensOf([[...meter.used]]);
  for (const [key, real] of Object.entries(USED)) assert.ok(Math.abs(all[key] / real - 1) < 0.15, `${key}: ${(all[key] / real).toFixed(2)} times the real day`);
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
const box = async (...args) => JSON.parse((await run("--real", "--hours", "1", "--seed", "1", "--alone", "--json", ...args)).stdout).tokens;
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

test("a flag that means nothing stops the run", async () => {
  for (const [args, words] of [[["--real", "--load", "abc"], /not a number above 0/], [["--real", "--together", "90"], /share from 0 to 1/], [["--load", "0.5"], /not asked for/], [["--real", "--projects", "3"], /brings its own work/], [["--tokens", "turn.skips=30"], /no number the token model/]]) {
    await assert.rejects(run(...args), (error) => error.code === 2 && words.test(error.stderr));
  }
});
