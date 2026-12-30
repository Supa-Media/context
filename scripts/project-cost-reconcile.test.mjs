/** `project-cost-reconcile.mjs` and `project-cost-telemetry.mjs`: what they keep, how they add up, and replay. */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildReport,
  compareSimulation,
  coverageStartInHour,
  dedupeEvents,
  easternDay,
  parseCacheHours,
  parseProjectDays,
  reconcileCacheHours,
  summarizeEvents,
  usdAtRates,
  usdString,
  workspaceMicroUsd,
  PARETO_RATES,
  SIMULATOR_RATES,
} from "./project-cost-reconcile.mjs";
import { slimEvent, windowsForDays } from "./project-cost-telemetry.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "project-cost-reconcile.mjs");

const answer = (over) => ({
  timestamp: Date.parse("2026-12-28T07:30:00Z"), requestId: "r1", service: "context-bot-runner", event: "answer_use",
  bot: "example-bot", part: "helper", projects: 1, model: "deepseek-flash", host: "Pareto Inference",
  fresh: 1000, cacheWrite: 0, cacheRead: 2000, output: 100, usd: 0.012345678, billed: true, counted: true, ...over,
});
const logout = (over) => ({
  timestamp: Date.parse("2026-12-28T07:00:00Z"), requestId: "l1", service: "context-mcp", event: "login_out",
  bot: "example-bot", part: "helper", projects: 0, kind: "codex", outcome: "counted", model: "gpt-6.1-terra",
  fresh: 100, cacheWrite: 0, cacheRead: 900, output: 10, usd: null, billed: false, host: null, modelCheck: null, status: null, ...over,
});

test("Eastern day boundary is midnight ET (05:00Z in winter)", () => {
  assert.equal(easternDay(Date.parse("2026-12-29T04:59:59.999Z")), "2026-12-28");
  assert.equal(easternDay(Date.parse("2026-12-29T05:00:00.000Z")), "2026-12-29");
});

test("dedupe keeps one line per request id, drops uncounted and sibling log rows", () => {
  const raw = [
    answer(),
    answer(),
    answer({ requestId: "r2", counted: false }),
    logout(),
    logout({ requestId: "l2", outcome: "used" }),
    logout({ requestId: "l3", outcome: null, kind: null, fresh: 0, cacheRead: 0, output: 0 }),
    logout({ requestId: "l4", outcome: "counted", part: null, projects: null, timestamp: Date.parse("2026-12-27T10:00:00Z"), model: "gpt-6-luna", fresh: 50, cacheRead: 0, output: 5 }),
  ];
  const out = dedupeEvents(raw);
  assert.equal(out.events.length, 3);
  assert.equal(out.duplicatesDropped, 1);
  assert.deepEqual(out.events.map((e) => e.requestId), ["l4", "l1", "r1"]);
});

test("workspace micro-USD matches each recording path", () => {
  assert.equal(workspaceMicroUsd(answer({ usd: 0.012345678 })), 12346);
  assert.equal(workspaceMicroUsd(logout({ kind: "openrouter", usd: 0.0023456789, fresh: 100, cacheRead: 0, output: 20 })), 2346);
  // Codex charges cached input at full input price: (100 fresh + 900 cached) * $1/M + 10 * $5/M = 1050 micro-USD.
  assert.equal(workspaceMicroUsd(logout()), 1050);
  // An OpenRouter line with no stated charge uses OPENROUTER_PRICE.
  assert.equal(workspaceMicroUsd(logout({ kind: "openrouter", usd: null, fresh: 1_000_000, cacheRead: 0, output: 0 })), 150000);
});

test("sheet and log summaries reconcile by Eastern day and helper-only split", () => {
  const events = [
    answer(),
    answer({ requestId: "r0", timestamp: Date.parse("2026-12-29T04:10:00Z"), projects: 0, fresh: 500, cacheRead: 300, output: 0, usd: 0.0005 }),
    logout(),
    logout({ requestId: "l2", kind: "openrouter", usd: 0.0023456789, fresh: 100, cacheRead: 0, output: 20 }),
    answer({ requestId: "r3", part: "turn", timestamp: Date.parse("2026-12-29T05:00:00Z"), fresh: 10, cacheRead: 0, output: 5, usd: 0.0001 }),
  ];
  const sheet = [
    "row,day,id,project,part,runs,answers,new_tokens,cached_tokens,output_tokens,list_usd,bot",
    "2026-12-28 EX-1 helper,2026-12-28,EX-1,example,helper,2,3,1200,2900,130,0.02,",
    "2026-12-28 none helper,2026-12-28,,none,helper,1,1,500,300,0,0.00,",
    "2026-12-29 bot:example turn,2026-12-29,,none,turn,1,1,10,0,5,0.00,example-bot",
  ].join("\n");
  const logs = summarizeEvents(events);
  const report = buildReport({ snapshot: { fetchedAt: "2026-12-30T00:00:00Z", events }, projectDaysText: sheet, cacheHoursText: "hour,new_tokens,cached_tokens\n" });
  assert.equal(logs.days["2026-12-28"].helper.total.answers, 4);
  assert.equal(logs.days["2026-12-28"].helper.total.newTokens, 1700);
  assert.equal(logs.days["2026-12-28"].helper.total.cachedTokens, 3200);
  assert.equal(logs.days["2026-12-28"].helper.total.output, 130);
  assert.equal(logs.days["2026-12-28"].helper.total.workspaceMicroUsd, 16242);
  const day = report.days["2026-12-28"];
  assert.deepEqual(
    { answers: day.difference.helper.answers, newTokens: day.difference.helper.newTokens, cachedTokens: day.difference.helper.cachedTokens, outputTokens: day.difference.helper.outputTokens },
    { answers: 0, newTokens: 0, cachedTokens: 0, outputTokens: 0 },
  );
  assert.equal(day.difference.helper.sheetMinusWorkspaceMicroUsd, 20000 - 16242);
  assert.equal(day.difference.helper.withinRowRounding, true);
  assert.equal(day.sheet.helperSplit.project.answers, 3);
  assert.equal(day.sheet.helperSplit.none.answers, 1);
  assert.equal(report.days["2026-12-29"].difference.turn.answers, 0);
  assert.equal(report.sources.duplicatesDropped, 0);
});

test("hourly cache reconciliation matches exact hours and detects a mid-hour start", () => {
  const events = [
    answer({ requestId: "r0", timestamp: Date.parse("2026-12-29T04:10:00Z"), projects: 0, fresh: 500, cacheRead: 300, output: 0 }),
    answer({ requestId: "r1", timestamp: Date.parse("2026-12-29T04:59:59Z"), fresh: 1000, cacheWrite: 50, cacheRead: 2000, output: 100 }),
    logout({ requestId: "l1", timestamp: Date.parse("2026-12-28T07:00:00Z"), fresh: 100, cacheRead: 900, output: 10 }),
  ];
  const logs = summarizeEvents(events);
  assert.deepEqual(coverageStartInHour(logs.rawEvents.filter((e) => e.timestamp >= Date.parse("2026-12-29T04:00:00Z") && e.timestamp < Date.parse("2026-12-29T05:00:00Z")), 1050, 2000), {
    exactMatch: true, startTimestamp: "2026-12-29T04:59:59.000Z", includedEvents: 1, excludedEvents: 1, excludedNewTokens: 500, excludedCachedTokens: 300,
  });
  const full = parseCacheHours("hour,new_tokens,cached_tokens\n2026-12-28T07:00:00.000Z,100,900\n");
  const fullOut = reconcileCacheHours(full, logs);
  assert.equal(fullOut.sums.diffNewTokens, 0);
  assert.equal(fullOut.sums.diffCachedTokens, 0);
  const partial = parseCacheHours("hour,new_tokens,cached_tokens\n2026-12-29T04:00:00.000Z,1050,2000\n");
  const partialOut = reconcileCacheHours(partial, logs);
  assert.equal(partialOut.firstRowCoverage.exactMatch, true);
  assert.equal(partialOut.firstRowCoverage.startTimestamp, "2026-12-29T04:59:59.000Z");
  assert.equal(partialOut.hours[0].diffNewTokens, -500);
  assert.equal(partialOut.hours[0].diffCachedTokens, -300);
});

test("simulation comparison reports recorded and same-rate USD errors, answer errors and N/A tokens", () => {
  const row = parseProjectDays([
    "row,day,id,project,part,runs,answers,new_tokens,cached_tokens,output_tokens,list_usd,bot",
    "2026-12-27 EX-9 helper,2026-12-27,EX-9,example,helper,2,4,1000000,10000000,100000,0.09,",
  ].join("\n"))[0];
  const sim = { project: "EX-9", day: "2026-12-28", comparators: [{ label: "middle", helper_usd: 0.08, helper_answers: 5 }, { label: "average", helper_usd: 0.10, helper_answers: 3.5 }], caveats: ["whole day"] };
  const out = compareSimulation(row, sim);
  assert.equal(out.row.totalTokens, 11100000);
  assert.equal(out.row.listUsdRecorded, 0.09);
  assert.deepEqual(out.row.listUsdRoundingInterval, [0.085, 0.095]);
  assert.equal(out.row.paretoRatesUsdEstimate, 0.08786);
  assert.equal(out.row.simulatorRatesUsdEstimate, 0.24);
  assert.equal(out.row.paretoEstimateMatchesDisplayedCents, true);
  assert.equal(usdAtRates(row, PARETO_RATES), 0.08786);
  assert.equal(usdAtRates(row, SIMULATOR_RATES), 0.24);
  const [middle, average] = out.comparisons;
  assert.equal(middle.usdRecorded.absoluteError, -0.01);
  assert.equal(middle.usdRecorded.relativePercent, -11.11);
  assert.equal(middle.usdAtSimulatorRatesEstimate.absoluteError, -0.16);
  assert.equal(middle.usdAtSimulatorRatesEstimate.relativePercent, -66.67);
  assert.equal(middle.helperAnswers.absoluteError, 1);
  assert.equal(middle.helperAnswers.relativePercent, 25);
  assert.equal(middle.helperTokens.simulated, null);
  assert.equal(middle.helperTokens.absoluteError, null);
  assert.equal(middle.helperTokens.relativePercent, null);
  assert.match(middle.helperTokens.note, /^N\/A:/);
  assert.equal(middle.helperTokens.actual, 11100000);
  assert.equal(average.helperAnswers.absoluteError, -0.5);
  assert.equal(average.helperAnswers.relativePercent, -12.5);
});

test("usdString formats exact nano-USD without floating point noise", () => {
  assert.equal(usdString(1234567890, 6), "1.234567");
  assert.equal(usdString(1234567890, 9), "1.234567890");
  assert.equal(usdString(-5000, 6), "-0.000005");
});

test("CLI writes a deterministic report and replay leaves the file unchanged", () => {
  const dir = mkdtempSync(join(tmpdir(), "reconcile-test-"));
  const snapshot = {
    fetchedAt: "2026-12-30T00:00:00Z",
    events: [
      answer(),
      answer({ requestId: "r0", timestamp: Date.parse("2026-12-29T04:10:00Z"), projects: 0, fresh: 500, cacheRead: 300, output: 0, usd: 0.0005 }),
      logout(),
      logout({ requestId: "l2", kind: "openrouter", usd: 0.0023456789, fresh: 100, cacheRead: 0, output: 20 }),
      answer({ requestId: "r3", part: "turn", timestamp: Date.parse("2026-12-29T05:00:00Z"), fresh: 10, cacheRead: 0, output: 5, usd: 0.0001 }),
    ],
  };
  const sheet = [
    "row,day,id,project,part,runs,answers,new_tokens,cached_tokens,output_tokens,list_usd,bot",
    "2026-12-28 EX-1 helper,2026-12-28,EX-1,example,helper,2,3,1200,2900,130,0.02,",
    "2026-12-28 none helper,2026-12-28,,none,helper,1,1,500,300,0,0.00,",
    "2026-12-27 EX-9 helper,2026-12-27,EX-9,example,helper,2,4,1000000,10000000,100000,0.09,",
    "2026-12-29 bot:example turn,2026-12-29,,none,turn,1,1,10,0,5,0.00,example-bot",
  ].join("\n");
  const cache = "hour,new_tokens,cached_tokens\n2026-12-29T04:00:00.000Z,1050,2000\n";
  const sim = { project: "EX-9", day: "2026-12-27", comparators: [{ label: "middle", helper_usd: 0.08, helper_answers: 5 }], caveats: [] };
  writeFileSync(join(dir, "snapshot.json"), JSON.stringify(snapshot));
  writeFileSync(join(dir, "sheet.csv"), sheet);
  writeFileSync(join(dir, "cache.csv"), cache);
  writeFileSync(join(dir, "sim.json"), JSON.stringify(sim));
  const base = [SCRIPT, "--snapshot", join(dir, "snapshot.json"), "--sheet", join(dir, "sheet.csv"), "--cache", join(dir, "cache.csv"), "--sim", join(dir, "sim.json"), "--project", "EX-9", "--day", "2026-12-27"];
  const out = join(dir, "report.json");
  const first = spawnSync(process.execPath, [...base, "--out", out], { encoding: "utf8" });
  assert.equal(first.status, 0, first.stderr);
  const firstFile = readFileSync(out, "utf8");
  assert.equal(JSON.parse(firstFile).days["2026-12-28"].difference.helper.answers, 0);
  assert.equal(JSON.parse(firstFile).simulation.comparisons[0].helperTokens.absoluteError, null);
  const replay = spawnSync(process.execPath, [...base, "--out", out, "--replay"], { encoding: "utf8" });
  assert.equal(replay.status, 0, replay.stderr);
  assert.equal(replay.stdout, first.stdout);
  assert.equal(readFileSync(out, "utf8"), firstFile);
  assert.match(replay.stderr, /replay identical: .* bytes unchanged/);
  appendFileSync(out, " ");
  const tampered = spawnSync(process.execPath, [...base, "--out", out, "--replay"], { encoding: "utf8" });
  assert.notEqual(tampered.status, 0);
  assert.match(tampered.stderr, /replay mismatch/);
});

test("telemetry helpers keep numeric fields only and build Eastern-day windows", () => {
  const until = Date.parse("2026-12-30T05:48:45Z");
  assert.deepEqual(windowsForDays(["2026-12-27", "2026-12-28"], until), [
    { from: Date.parse("2026-12-27T05:00:00Z"), to: Date.parse("2026-12-28T05:00:00Z") },
    { from: Date.parse("2026-12-28T05:00:00Z"), to: until },
  ]);
  assert.throws(() => windowsForDays(["not-a-day"], until));
  const event = {
    timestamp: 1798444841126, source: { event: "answer_use", bot: "example-bot", part: "helper", projects: 1, fresh: 10, cacheWrite: 0, cacheRead: 20, output: 5, usd: 0.0001, billed: true, counted: true, prompt: "private text that must not be kept" },
    $metadata: { requestId: "rid" },
  };
  const slim = slimEvent("context-bot-runner", "answer_use", event);
  assert.equal(slim.fresh, 10);
  assert.equal(slim.cacheRead, 20);
  assert.equal(slim.counted, true);
  assert.equal(JSON.stringify(slim).includes("private text"), false);
  assert.equal(Object.hasOwn(slim, "prompt"), false);
  // Sibling invocation rows with no numeric fields are still slimmed but carry no text.
  const sibling = slimEvent("context-mcp", "login_out", { timestamp: 1, source: { event: "workspace_object_facts", ask: "props" }, $metadata: { requestId: "x" } });
  assert.equal(sibling.outcome, null);
  assert.equal(JSON.stringify(sibling).includes("props"), false);
});
