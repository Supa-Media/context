#!/usr/bin/env node
/**
 * How many projects finish and pull requests merge in a day, a week and a month, what that costs and how good the
 * projects are. Free: the policy and runner simulators, joined (`join.mjs`); no model, network or container.
 *
 *   pnpm sim:org                              as things stand
 *   pnpm sim:org --policy three-approvals     the same with one policy changed, side by side (--list names them)
 *   pnpm sim:org --card coordinator=on        the same with one line changed on every bot's card
 *   pnpm sim:org --var RELIABLE_ASKS=0        the same with one of the runner's settings changed
 *   pnpm sim:org --against ../main            another checkout's runner beside this one's
 *   pnpm sim:org --started 30                 the same with 30 projects started a day, to see where the bots fill up
 *   pnpm sim:org --days 8                     more days of the month played in full, for steadier times and costs
 */
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { resolve as resolvePath } from "node:path";
import { text as textOf } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { SEEDS, SPAN_DAYS, fitParking, joined, limitsOf } from "./join.mjs";
import { ASSUMED, BOTS, MEASURED, POLICY_CHANGES, QUALITY } from "./org.mjs";
import { playWorkday } from "./workday.mjs";
import { loadCode } from "./world.mjs";

const { values: options } = parseArgs({
  options: {
    seed: { type: "string", default: "1" }, days: { type: "string", default: "4" }, policy: { type: "string" }, started: { type: "string" }, card: { type: "string", multiple: true }, var: { type: "string", multiple: true },
    repo: { type: "string", default: fileURLToPath(new URL("../../../", import.meta.url)) }, against: { type: "string" },
    list: { type: "boolean" }, fit: { type: "boolean" }, json: { type: "boolean" }, play: { type: "boolean" },
  },
});
const pairs = (list = []) => Object.fromEntries(list.map((each) => [each.split("=")[0], each.split("=").slice(1).join("=")]));

/** This file again, playing the days it is handed: the runner's clock takes over a whole process. */
async function playHanded() {
  const { repo, workloads, ...settings } = JSON.parse(await textOf(process.stdin));
  const code = await loadCode(repo);
  const days = [];
  for (const workload of workloads) days.push(await playWorkday(code, { ...workload, ...settings }));
  process.stdout.write(JSON.stringify(days), () => process.exit(0));
}

function playOn(settings) {
  const hand = (workloads) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--no-warnings", fileURLToPath(import.meta.url), "--play"], { stdio: ["pipe", "pipe", "inherit"] });
    const said = textOf(child.stdout);
    child.on("close", (code) => (code === 0 ? said.then((words) => resolve(JSON.parse(words))) : reject(new Error("a simulated day did not finish"))));
    child.stdin.end(JSON.stringify({ ...settings, workloads }));
  });
  return async (workloads) => {
    const count = Math.min(workloads.length, availableParallelism());
    const days = await Promise.all(Array.from({ length: count }, (_, i) => hand(workloads.filter((_day, at) => at % count === i))));
    return days.flat();
  };
}

const whole = (value) => Math.round(value).toLocaleString("en-US");
const ranged = ({ mean, low, high }) => (Math.round(low) === Math.round(high) ? whole(mean) : `${whole(mean)} (${whole(low)} to ${whole(high)})`);
const dollars = (value) => `$${whole(value)}`;
const percent = (value) => `${Math.round(value * 100)}%`;
const ROWS = [["started", "Projects started"], ["finished", "Projects finished"], ["pulls", "Pull requests merged"], ["mail", "Asks to bots"], ["personAsks", "Asks to people"]];

function table(result) {
  const lines = [`  ${"".padEnd(24)}${["A day", "A week", "A month"].map((name) => name.padEnd(24)).join("")}`];
  for (const [key, name] of ROWS) lines.push(`  ${name.padEnd(24)}${Object.values(result.spans).map((span) => ranged(span[key]).padEnd(24)).join("")}`);
  lines.push(`  ${"Cost at list price".padEnd(24)}${Object.values(result.spans).map((span) => dollars(span.usd).padEnd(24)).join("")}`);
  return lines.map((line) => line.trimEnd());
}

const words = ({ quality, medianHours, finishedShare, measured }) => [
  ["Quality of a project", `${quality.mean.toFixed(0)} / 100 (${quality.low} to ${quality.high})`],
  ["  specialists commenting", `${quality.specialists.toFixed(1)}, of whom ${quality.changed.toFixed(1)} changed it`],
  ["  reviewed by a person", percent(quality.personShare)],
  ["Start to finish", `${medianHours.toFixed(0)} hours in the middle case`],
  ["Started and finished", `${percent(finishedShare)} of projects, 5 days or more after they started`],
  ["A bot's answer", `${measured.answerMinutes.median.toFixed(1)} minutes in the middle case, 1 in 10 over ${measured.answerMinutes.p90.toFixed(0)}`],
  ["A medium project's build", `${measured.build.medianHours.toFixed(1)} hours in the middle case`],
  ["Runs cut short", `${percent(measured.killedShare)} of ${whole(measured.runs)} a day`],
  ["Cost a day", `${dollars(measured.tokenUsdPerDay)} tokens, ${dollars(measured.boxUsdPerDay)} boxes`],
];

const LIMITS = { bots: "bots answered and built at once", people: "people answered at once, day and night", idle: "no project sat idle", setAside: "no project were set aside for good", started: "a quarter more projects started" };

function report({ now, before, changed, limits }) {
  const lines = [];
  if (before) lines.push("As things stand:", ...table(before), "", `With ${changed}:`, ...table(now), "", `${"".padEnd(28)}${"As things stand".padEnd(56)}Changed`);
  else lines.push(...table(now), "");
  const [mine, theirs] = [words(now), before && words(before)];
  mine.forEach(([name, value], i) => lines.push(`${name.padEnd(28)}${before ? theirs[i][1].padEnd(56) : ""}${value}`));
  lines.push("", `What holds projects back${before ? ", with the change" : ""}. A month finishes ${whole(limits.now.finished)}, each in ${whole(limits.now.hours)} hours in the middle case. If`);
  for (const [key, name] of Object.entries(LIMITS)) lines.push(`  ${`${name}:`.padEnd(44)}${whole(limits[key].finished)} finished, in ${whole(limits[key].hours)} hours`);
  const { measured, passes, settled } = now;
  lines.push("", "How far to trust it:",
    `  Played in full with the real runner code: ${measured.days} days of the month. Bots' answer times, build times and costs come from those days and are carried over the rest.`,
    `  Projects, asks and approvals: ${SEEDS} random months of ${SPAN_DAYS} days through the real approval code. Brackets hold 8 in 10 days, weeks or months.`,
    `  The two took ${passes.length} turns (${passes.map((pass) => whole(pass.finished)).join(", ")} projects a month) and ${settled ? "agreed" : "had not fully agreed"}.`,
    "Measured on a real organization, Dec 15 to 23, 2026:",
    `  ${MEASURED.openedPerDay} projects started and ${MEASURED.finishedPerDay} finished a day, ${percent(MEASURED.setAsideShare)} set aside, ${MEASURED.pullsPerProject} pull requests a finished project, ${MEASURED.otherPullsPerDay} other pull requests a day (long-running projects, or none).`,
    "Assumed, not measured:",
    `  A comment changes a project ${percent(QUALITY.changeShare)} of the time. Quality points: ${QUALITY.person} for a person's review, ${QUALITY.changed} for each specialist whose comment changed it, ${QUALITY.commented} for each other comment. A vote that comes after the decision is not counted.`,
    `  ${percent(ASSUMED.parkRate)} of projects sit idle at some point, half of them longer than ${ASSUMED.parkHours} hours. That is fitted: it is the wait in real projects that approvals, building and bots' answers do not explain.`,
    `  A person releases ${percent(ASSUMED.personReleases)} of projects and answers in 3 waking hours in the middle case. People write bots ${ASSUMED.messagesPerHour} messages an hour while awake.`,
    `  A small project is ${ASSUMED.pulls.S} pull request, a medium ${ASSUMED.pulls.M}, a large ${ASSUMED.pulls.L}, ${ASSUMED.together} built at a time; each takes a helper 4 to 60 minutes. ${BOTS.length} bots; tokens a turn as in \`pnpm sim\`.`);
  return lines.join("\n");
}

async function main() {
  if (options.list) return console.log(Object.entries(POLICY_CHANGES).map(([name, { about }]) => `${name.padEnd(20)} ${about}`).join("\n"));
  const policy = options.policy === undefined ? null : POLICY_CHANGES[options.policy];
  if (policy === undefined) throw new Error(`no policy change called "${options.policy}": pick one of ${Object.keys(POLICY_CHANGES).join(", ")}`);
  const [seed, days] = [Number(options.seed), Number(options.days)];
  const repo = resolvePath(options.repo);
  const settings = { switches: pairs(options.var), cardFields: pairs(options.card) };
  const plain = { switches: {}, cardFields: {} };
  const rates = options.started === undefined ? undefined : { openedPerDay: Number(options.started) };
  if (rates && !(rates.openedPerDay > 0)) throw new Error("--started takes a number of projects a day");
  const changes = [policy?.about, rates && `${rates.openedPerDay} projects started a day`, ...(options.card ?? []).map((each) => `"${each.replace("=", ": ")}" on every card`), ...options.var ?? [], options.against && "this checkout's runner"].filter(Boolean);

  const run = (change, on, more) => joined({ seed, days, change, rates: more, play: playOn(on) });
  const before = changes.length ? await run(null, { repo: options.against ? resolvePath(options.against) : repo, ...plain }) : null;
  const now = await run(policy?.change ?? null, { repo, ...settings }, rates);
  if (options.fit) return console.log(fitParking({ measured: now.measured }).slice(0, 8).map((each) => `parked ${each.parkRate}, ${each.parkHours} hours: ${percent(each.share)} finished in 9 days, ${each.hours.toFixed(0)} hours in the middle case, error ${each.error.toFixed(4)}`).join("\n"));
  const limits = limitsOf({ seed, change: policy?.change ?? null, rates, measured: now.measured });
  console.log(options.json ? JSON.stringify({ now, before, limits }) : report({ now, before, changed: changes.join(", "), limits }));
}

await (options.play ? playHanded() : main());
