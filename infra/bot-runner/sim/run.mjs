#!/usr/bin/env node
/**
 * Scores the bot runner out of 100 on simulated days. Free: no model, network or container is used.
 *
 *   pnpm sim                       a week of random days, bots on around the clock, and every named scenario
 *   pnpm sim --seed 7              one day again, exactly as it was, with every gap
 *   pnpm sim --scenario after-main one known failure on its own
 *   pnpm sim --days 100            more days, for a steadier score
 *   pnpm sim --backlog list.json   days whose work is a list of open projects (`backlog.mjs`), as bots pick it up today
 *   pnpm sim --backlog list.json --rule pull  the same, with a bot that has a free helper taking the next project
 *   pnpm sim --backlog list.json --rule assign  the same, with the project's owner giving it out
 *   pnpm sim --against ../main     the same days on another checkout too, side by side
 *   pnpm sim --var RELIABLE_ASKS=0  with one of the runner's own settings changed
 *   pnpm sim --card coordinator=on with one line changed on every bot's card
 *   pnpm sim --starts 0.2          bots that start helpers for only a fifth of their work by themselves
 *   pnpm sim --projects 12         each builder also holds 12 projects, one change after another
 *   pnpm sim --related 30          each builder also gets 30 small asks about 6 projects, and a new helper reads in first
 *   pnpm sim --loose 30            each builder also gets 30 asks of a minute or two about no project
 *   pnpm sim --real                four hours as busy as a real fleet's, with its real numbers beside them (`load.mjs`)
 *   pnpm sim --real --tokens helper.own=10000  the same, with a number of the token estimate changed (`tokens.mjs`)
 *   pnpm sim --real --project-cost whole projects among the asks, and what a finished one costs by size (`projects.mjs`)
 *   pnpm sim --orchestrator <file> an orchestrator outside the box, beside the box coordinator
 *   pnpm sim --seed 7 --trace      what the runner and its work command did, minute by minute
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { guessedWords, listDay } from "./backlog.mjs";
import { stopwatch } from "./clock.mjs";
import { SCENARIOS, namedDay, randomDay } from "./days.mjs";
import { assumptionsOf, breakdownOf } from "./money.mjs";
import { orchestratorOf } from "./orchestrated.mjs";
import { REAL, realDay, realWords } from "./load.mjs";
import { projectCosts, projectDay, projectWords } from "./projects.mjs";
import { PARTS, scoreOf } from "./score.mjs";
import { settingsWith, tokenAssumptions, tokenWords, tokensOf } from "./tokens.mjs";
import { verdictOf, verdictWords } from "./verdict.mjs";
import { loadCode } from "./world.mjs";


const { values: options } = parseArgs({
  options: {
    seed: { type: "string" }, days: { type: "string", default: "7" }, backlog: { type: "string" }, rule: { type: "string" }, hours: { type: "string" }, scenario: { type: "string" },
    repo: { type: "string", default: fileURLToPath(new URL("../../../", import.meta.url)) }, against: { type: "string" }, var: { type: "string", multiple: true }, card: { type: "string", multiple: true },
    starts: { type: "string" }, projects: { type: "string", default: "0" }, related: { type: "string", default: "0" }, loose: { type: "string", default: "0" }, "read-in": { type: "string", default: "3" },
    real: { type: "boolean" }, "project-cost": { type: "boolean" }, load: { type: "string", default: "1" }, together: { type: "string" }, tokens: { type: "string", multiple: true },
    calm: { type: "boolean" }, trace: { type: "boolean" }, json: { type: "boolean" }, markdown: { type: "boolean" },
    // `alone` is this command's own, for the processes it shares its days out to: no other side to compare with.
    orchestrator: { type: "string" }, alone: { type: "boolean" },
  },
});

/** Runner settings to try, as `--var HUMAN_REPLY_SLOT=0`; the box and gateway have none of their own. */
const pairs = (list = []) => Object.fromEntries(list.map((each) => [each.split("=")[0], each.split("=").slice(1).join("=")]));
const [switches, cardFields] = [pairs(options.var), pairs(options.card)];
options.hours ??= options["project-cost"] ? "8" : options.real ? String(REAL.hours) : "24";
function tokensFrom(list) {
  try {
    return settingsWith(pairs(list));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
}
/** Numbers of the token estimate to try, as `--tokens helper.own=10000`. */
const tokens = tokensFrom(options.tokens);
/** Whether the days hold many small asks, which only coordinators bundle. */
const many = Number(options.related) > 0 || Number(options.loose) > 0;
/** Stops at a flag that would be read as nothing, or that the day asked for never looks at. */
function wrong(words) {
  console.error(words);
  process.exit(2);
}
if (!(Number(options.load) > 0 && Number.isFinite(Number(options.load)))) wrong(`--load ${options.load} is not a number above 0`);
if (options.together !== undefined && !(options.together !== "" && Number(options.together) >= 0 && Number(options.together) <= 1)) wrong(`--together ${options.together} is not a share from 0 to 1`);
if (!options.real && (options.load !== "1" || options.together !== undefined)) wrong("--load and --together change --real, which was not asked for");
if (options.scenario && options.tokens) wrong("--tokens changes the estimate of whole days, and a named failure has none");
if (options["project-cost"] && !options.real) wrong("--project-cost changes --real, which was not asked for");
if (options.real && (many || Number(options.projects) > 0 || options.backlog || options.scenario)) wrong("--real brings its own work: leave out --projects, --related, --loose, --backlog and --scenario");
// Only a coordinator's turn chooses what to start.
if (options.starts !== undefined || many || options.real) cardFields.coordinator ??= "on";

const mean = (list) => list.reduce((sum, each) => sum + each, 0) / Math.max(1, list.length);
const clockOf = (minute) => `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, "0")}`;

/** Prints what the runner and its work command did, minute by minute. */
function traced(world) {
  if (!options.trace) return world;
  let last = "";
  world.trace = (host, what, answer) => {
    const text = `${host.name} ${what}: ${(typeof answer === "string" ? answer : JSON.stringify(answer) ?? "").replaceAll(/([0-9a-f]{4})[0-9a-f]{20}/g, "$1").slice(0, 300)}`;
    if (text !== last) process.stdout.write(`${clockOf(world.minute())} ${text}\n`);
    last = text;
  };
  return world;
}

/** What plays the bots on this side: the file given, or null for the runner. */
const orchestratorFile = options.orchestrator ? resolvePath(options.orchestrator) : null;
let orchestrator = null;

const backlog = options.backlog ? JSON.parse(readFileSync(resolvePath(options.backlog), "utf8")) : null;

async function play(code, { name, seed }) {
  const shared = { seed, switches, cardFields, orchestrator, tokens, ...(options.starts === undefined ? {} : { starts: Number(options.starts) }) };
  const day = { ...shared, hours: Number(options.hours), projects: Number(options.projects), related: Number(options.related), loose: Number(options.loose), readIn: Number(options.related) > 0 ? Number(options["read-in"]) : 0, trouble: options.calm !== true };
  const { world, minutes } = name ? namedDay(code, name, shared) : options.real ? (options["project-cost"] ? projectDay : realDay)(code, { ...shared, hours: day.hours, load: Number(options.load), ...(options.together === undefined ? {} : { together: Number(options.together) }) }) : backlog ? listDay(code, backlog, { ...day, rule: options.rule }) : randomDay(code, day);
  await traced(world).run(minutes);
  return scoreOf(world);
}

/** This command again in a process of its own, for its JSON. */
const passed = ["hours", "backlog", "rule", "starts", "projects", "related", "loose", "read-in", "calm", "real", "project-cost", "load", "together"].flatMap((name) => (options[name] === undefined ? [] : options[name] === true ? [`--${name}`] : [`--${name}`, options[name]])).concat(["var", "card", "tokens"].flatMap((name) => (options[name] ?? []).flatMap((each) => [`--${name}`, each])));
const another = (args) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ["--no-warnings", fileURLToPath(import.meta.url), "--json", ...passed, ...args], { stdio: ["ignore", "pipe", "inherit"] });
  const parts = [];
  child.stdout.on("data", (part) => parts.push(part));
  child.on("close", () => {
    try {
      resolve(JSON.parse(Buffer.concat(parts).toString("utf8")));
    } catch {
      reject(new Error(`no score came from: ${args.join(" ")}`));
    }
  });
});

/** Many days, shared out over this machine's processors. */
async function shared(repo, seeds) {
  const count = Math.min(seeds.length, availableParallelism());
  const hands = Array.from({ length: count }, (_, i) => seeds.filter((_seed, at) => at % count === i));
  const answers = await Promise.all(hands.map((hand) => another(["--repo", repo, "--seed", hand.join(","), "--alone", ...(orchestratorFile ? ["--orchestrator", orchestratorFile] : [])])));
  return answers.flatMap((answer) => answer.days).sort((a, b) => a.seed - b.seed);
}

/** Every day asked for, on one checkout. */
async function scoresOf(repo) {
  const seeds = options.scenario ? [] : options.seed ? options.seed.split(",").map(Number) : Array.from({ length: Number(options.days) }, (_, i) => i + 1);
  const names = options.scenario ? [options.scenario] : options.seed ? [] : Object.keys(SCENARIOS);
  const wide = !options.seed && seeds.length > 1 ? await shared(repo, seeds) : null;
  const code = await loadCode(repo);
  // Only now, so what it imports from Cloudflare is the simulator's.
  if (orchestratorFile) orchestrator = orchestratorOf(await import(pathToFileURL(orchestratorFile).href));
  const days = wide ?? [];
  if (wide === null) for (const seed of seeds) days.push(await play(code, { seed }));
  const scenarios = [];
  for (const name of names) scenarios.push({ name, ...(await play(code, { name, seed: Number(options.seed ?? 1) })) });
  const all = days.length ? days : scenarios;
  return { tokens: tokensOf(all.map((day) => day.meter)), ...(options["project-cost"] ? { projects: projectCosts(all.flatMap((day) => day.projects), tokensOf(all.map((day) => day.meter)).all) } : {}), utilization: utilizationIn(all), batches: batchesIn(all), breakdown: breakdownOf(all), assumed: [...(Number(options.related) > 0 ? [`A helper reads for ${options["read-in"]} minutes before its first ask on a project (guessed), and the scripted bots start one ask at a time, as real ones mostly did on Dec 25, 2026`] : []), ...(backlog ? guessedWords() : []), ...assumptionsOf(all, code), ...tokenAssumptions(tokens)], score: mean(all.map((day) => day.score)), parts: Object.fromEntries(Object.keys(PARTS).map((key) => [key, mean(all.map((day) => day.parts[key]))])), days, scenarios };
}

/** Every day's helper minutes together (`score.mjs` `utilizationOf`), hour by hour. */
function utilizationIn(days) {
  const total = { slots: 0, working: 0, waited: 0, stopped: 0, empty: 0, hours: [] };
  for (const { utilization } of days) {
    for (const key of ["slots", "working", "waited", "stopped", "empty"]) total[key] += utilization[key];
    utilization.hours.forEach(({ slots, working }, i) => {
      const hour = (total.hours[i] ??= { slots: 0, working: 0 });
      Object.assign(hour, { slots: hour.slots + slots, working: hour.working + working });
    });
  }
  return total;
}

/** Every day's helpers and related asks together (`score.mjs` `batchesOf`). */
function batchesIn(days) {
  const all = days.map((day) => day.batches);
  const sum = (key) => all.reduce((total, each) => total + each[key], 0);
  return { ...Object.fromEntries(["helpers", "asks", "one", "together", "related"].map((key) => [key, sum(key)])), minutes: all.flatMap((each) => each.minutes), waits: all.flatMap((each) => each.waits) };
}
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
const batchWords = (each) => `${each.helpers} helpers did ${each.asks} of them, ${one(each.asks / Math.max(1, each.helpers))} each, and ${one((each.one / Math.max(1, each.helpers)) * 100)}% did one. Half worked ${middle(each.minutes)} minutes or more, ${one(mean(each.minutes))} on average. `
  + `${each.waits.length} of ${each.related} closed, half within ${middle(each.waits)} minutes, ${one(mean(each.waits))} on average. Two helpers were on one project for ${one(each.together / 60)} hours`;

const one = (value) => value.toFixed(1);
const change = (now, before) => (before === undefined ? "" : `  (was ${one(before)}, ${now - before >= 0 ? "+" : ""}${one(now - before)})`);

function report(result, before) {
  const lines = [...(result.verdict ? verdictWords(result) : []), `Runner score: ${one(result.score)} / 100${change(result.score, before?.score)}`, ""];
  for (const [key, { name, score, words }] of Object.entries(result.breakdown)) {
    lines.push(`  ${name.padEnd(30)} ${one(score).padStart(5)} / 100${change(score, before?.breakdown[key].score)}`, `    ${words}.`);
    if (before) lines.push(`    Was: ${before.breakdown[key].words}.`);
  }
  lines.push("", "What makes up the runner score:");
  for (const [key, { name, points }] of Object.entries(PARTS)) lines.push(`  ${name.padEnd(30)} ${one(result.parts[key] * points).padStart(5)} / ${points}${before ? change(result.parts[key] * points, before.parts[key] * points) : ""}`);
  const used = result.utilization;
  const share = (part, whole) => (whole === 0 ? 0 : (part / whole) * 100);
  const was = before && share(before.utilization.working, before.utilization.slots);
  lines.push("", `Helpers used: ${one(share(used.working, used.slots))}% of all the fleet may run, over every minute${change(share(used.working, used.slots), was)}`,
    `  By hour: ${used.hours.map((hour) => `${Math.round(share(hour.working, hour.slots))}%`).join(", ")}`,
    `  The rest: ${one(share(used.waited, used.slots))}% had work open that nobody had started, ${one(share(used.stopped, used.slots))}% were a stopped bot's, ${one(share(used.empty, used.slots))}% had no work to do`);
  const played = result.days.length ? result.days.length * Number(options.hours) : null;
  // The known failures have lengths of their own, so nothing a day of them costs is said.
  if (played && result.days.length > 1) lines.push("", `All ${result.days.length} days together, ${played} hours:`);
  if (played) lines.push("", ...tokenWords(result.tokens, played / 24, before?.tokens), ...(options.real ? ["", ...realWords(result.tokens, played)] : []), ...(result.projects ? ["", ...projectWords(result.projects, before?.projects)] : []));
  if (many) lines.push("", `Many small asks: ${batchWords(result.batches)}.`, ...(before ? [`  Was: ${batchWords(before.batches)}.`] : []));
  if (result.days.length > 1) {
    const worst = [...result.days].sort((a, b) => a.score - b.score).slice(0, 3);
    lines.push("", `${result.days.length} days of ${options.hours} hours. Lowest: ${worst.map((day) => `seed ${day.seed} (${one(day.score)})`).join(", ")}`);
    const kinds = Object.fromEntries(Object.keys(PARTS).map((key) => [key, result.days.flatMap((day) => day.gaps.filter((gap) => gap.part === key)).length]));
    lines.push(`Gaps: ${Object.entries(kinds).filter(([, count]) => count > 0).map(([key, count]) => `${count} in "${PARTS[key].name}"`).join(", ") || "none"}`);
  }
  const shown = result.days.length > 1 ? [...result.days].sort((a, b) => a.score - b.score).slice(0, 1) : result.days;
  for (const day of shown) {
    lines.push("", `Seed ${day.seed}: ${one(day.score)}. ${day.facts.people} messages from people, half answered within ${day.facts.medianAnswerSeconds ?? "?"}s; ${day.facts.asks - day.facts.asksOpen} of ${day.facts.asks} asks closed; ${day.facts.tasksFinished} of ${day.facts.tasks} tasks finished in ${day.facts.runs} runs.`);
    for (const gap of day.gaps) lines.push(`  ${clockOf(gap.minute)}  ${gap.words}`);
  }
  if (result.scenarios.length) {
    lines.push("", "Known failures:");
    for (const scenario of result.scenarios) {
      const was = before?.scenarios.find((each) => each.name === scenario.name);
      lines.push(`  ${scenario.name.padEnd(12)} ${one(scenario.score).padStart(5)}  ${SCENARIOS[scenario.name].about}${was ? change(scenario.score, was.score) : ""}`);
      for (const gap of scenario.gaps) lines.push(`      minute ${gap.minute}: ${gap.words}`);
    }
  }
  lines.push("", "Assumed:", ...result.assumed.map((line) => `  ${line}.`));
  return lines.join("\n");
}

const started = stopwatch();
// The other checkout is played in its own process, so the two never share a module.
const same = options.seed ? ["--seed", options.seed] : options.scenario ? ["--scenario", options.scenario] : ["--days", options.days];
// An orchestrator is always scored beside the box coordinator it would replace, from this checkout unless another is named.
const rival = orchestratorFile && !options.alone ? ["--card", "coordinator=on"] : [];
const other = options.against ?? (rival.length ? options.repo : undefined);
const before = other ? await another(["--repo", resolvePath(other), ...rival, ...same]) : undefined;
const result = await scoresOf(resolvePath(options.repo));
if (rival.length) Object.assign(result, { orchestrator: orchestrator.name, verdict: verdictOf(result, before) });
const broken = [...result.days, ...result.scenarios].flatMap((day) => day.errors);
if (options.json) console.log(JSON.stringify(before ? { ...result, against: before } : result));
else {
  const text = report(result, before);
  console.log(options.markdown ? `\`\`\`\n${text}\n\`\`\`` : `${text}\n\nTook ${((stopwatch() - started) / 1000).toFixed(1)}s. Run one day again with --seed <number>.`);
}
if (broken.length) {
  console.error(`\nThe simulator itself broke ${broken.length} times, so the score can't be trusted. First: ${broken[0]}`);
}
// Large JSON to a pipe is written later than this line, so the exit waits for it.
process.stdout.write("", () => process.exit(broken.length ? 1 : 0));
