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
 *   pnpm sim:org --grounding seats.json       with each seat's measured grounding (`pnpm sim:grounding`), by seat
 *   pnpm sim:org --days 8                     more days of the month played in full, for steadier times and costs
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { resolve as resolvePath } from "node:path";
import { text as textOf } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { SEEDS, SPAN_DAYS, fitPractice, joined, limitsOf } from "./join.mjs";
import { ASSUMED, BOTS, BUILDER_SEAT, CLOSENESS, GROUNDING, MEASURED, POLICY_CHANGES, PRACTICE, QUALITY, TIMED, groundedAt } from "./org.mjs";
import { RATES } from "./grounding.mjs";
import { playWorkday } from "./workday.mjs";
import { loadCode } from "./world.mjs";

const { values: options } = parseArgs({
  options: {
    seed: { type: "string", default: "1" }, days: { type: "string", default: "4" }, policy: { type: "string" }, started: { type: "string" }, grounding: { type: "string" }, card: { type: "string", multiple: true }, var: { type: "string", multiple: true },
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

const hours = (value) => value.toFixed(1);
const words = ({ quality, medianHours, meanHours, timed, finishedShare, measured }) => [
  ["Quality of a project", `${quality.mean.toFixed(0)} / 100 (${quality.low.toFixed(0)} to ${quality.high.toFixed(0)})`],
  ["  specialists commenting", `${quality.specialists.toFixed(1)}, of whom ${quality.changed.toFixed(1)} changed it`],
  ["  how close those were", `${quality.closeness.toFixed(2)} of 1 to a person`],
  ["  reviewed by a person", percent(quality.personShare)],
  ["Start to finish", `${hours(timed.average)} hours on average, ${hours(timed.median)} in the middle case`],
  ["  start to last merge", `${hours(timed.building)} hours on average`],
  ["  a late yes on the brief", `${hours(timed.approving)} hours`],
  ["  going live", `${hours(timed.deploying)} hours`],
  ["  last check and closing", `${hours(timed.closing)} hours`],
  ["  with the slowest ones", `${hours(meanHours)} hours on average, ${hours(medianHours)} in the middle case`],
  ["Started and finished", `${percent(finishedShare)} of projects, 5 days or more after they started`],
  ["A bot's answer", `${measured.answerMinutes.median.toFixed(1)} minutes in the middle case, 1 in 10 over ${measured.answerMinutes.p90.toFixed(0)}`],
  ["A medium project's build", `${measured.build.medianHours.toFixed(1)} hours in the middle case`],
  ["Runs cut short", `${percent(measured.killedShare)} of ${whole(measured.runs)} a day`],
  ["Cost a day", `${dollars(measured.tokenUsdPerDay)} tokens, ${dollars(measured.boxUsdPerDay)} boxes`],
];

const LIMITS = { bots: "bots answered and built at once", people: "people answered at once, day and night", pulls: "a project's pull requests followed at once", closing: "projects closed as soon as they were live", setAside: "no project were set aside for good", started: "a quarter more projects started" };

function report({ now, before, changed, limits }) {
  const lines = [];
  if (before) lines.push("As things stand:", ...table(before), "", `With ${changed}:`, ...table(now), "", `${"".padEnd(28)}${"As things stand".padEnd(56)}Changed`);
  else lines.push(...table(now), "");
  const [mine, theirs] = [words(now), before && words(before)];
  mine.forEach(([name, value], i) => lines.push(`${name.padEnd(28)}${before ? theirs[i][1].padEnd(56) : ""}${value}`));
  const seat = (result, name) => {
    const { factor, daysSince } = result.seats[name];
    return `${factor.toFixed(2)}, ${daysSince === null ? "never heard from a person" : `last heard from one ${daysSince.toFixed(1)} days ago`}${factor < CLOSENESS.drifted ? " (drifted)" : ""}`;
  };
  const grounded = ({ grounding }, name) => {
    const rates = grounding[name];
    if (typeof rates === "number") return `${rates.toFixed(2)}, by the change`;
    if (!rates || RATES.every((each) => rates[each] == null)) return `${groundedAt(rates).toFixed(2)}, not measured`;
    return `${groundedAt(rates).toFixed(2)} (${RATES.map((each) => `${each} ${rates[each] == null ? "?" : percent(rates[each])}`).join(", ")})`;
  };
  lines.push("", "How close each specialist is to a person, 0 to 1, on an average day:");
  for (const name of Object.keys((before ?? now).seats)) lines.push(`  ${name.padEnd(26)}${before ? seat(before, name).padEnd(56) : ""}${seat(now, name)}`);
  lines.push("", "How well grounded each bot is, 0 to 1, from reading before writing, keeping notes and backing claims:");
  for (const name of [...Object.keys((before ?? now).seats), BUILDER_SEAT]) lines.push(`  ${name.padEnd(26)}${before ? grounded(before, name).padEnd(56) : ""}${grounded(now, name)}`);
  lines.push("", `What holds projects back${before ? ", with the change" : ""}. A month finishes ${whole(limits.now.finished)}, each in ${whole(limits.now.hours)} hours on average. If`);
  for (const [key, name] of Object.entries(LIMITS)) lines.push(`  ${`${name}:`.padEnd(50)}${whole(limits[key].finished)} finished, in ${whole(limits[key].hours)} hours`);
  const { measured, passes, settled } = now;
  lines.push("", "How far to trust it:",
    `  Played in full with the real runner code: ${measured.days} days of the month. Bots' answer times, build times and costs come from those days and are carried over the rest.`,
    `  Projects, asks and approvals: ${SEEDS} random months of ${SPAN_DAYS} days through the real approval code. Brackets hold 8 in 10 days, weeks or months.`,
    `  The two took ${passes.length} turns (${passes.map((pass) => whole(pass.finished)).join(", ")} projects a month) and ${settled ? "agreed" : "had not fully agreed"}.`,
    "Measured on a real organization, Dec 15 to 23, 2026:",
    `  ${MEASURED.openedPerDay} projects started and ${MEASURED.finishedPerDay} finished a day, ${percent(MEASURED.setAsideShare)} set aside, ${MEASURED.pullsPerProject} pull requests a finished project, ${MEASURED.otherPullsPerDay} other pull requests a day (long-running projects, or none).`,
    `  ${TIMED.projects} finished projects timed: ${TIMED.average} to ${TIMED.averageAtMost} hours on average, ${TIMED.median} to ${TIMED.medianAtMost} in the middle case, as only the day each began is known. "Start to finish" is timed the same way, over projects started and finished in one week. That misses the slowest, so "with the slowest ones" counts them all, and is a guess.`,
    `  After the last merge the real ones took ${TIMED.after.average} hours on average and ${TIMED.after.median} in the middle case. That was before the ${PRACTICE.closeWithinHours}-hour closing rule, so \`--policy close-by-owner\` is the one to hold beside them.`,
    `  ${percent(PRACTICE.briefsLate)} of briefs are approved after the first merge. ${percent(TIMED.unchecked)} of projects were closed without their last check.`,
    "  How often people write to each seat, Dec 20 to 23. Most seats only moved to that mail on the last day, so a seat may be closer than shown.",
    `Fitted to those times: ${PRACTICE.betweenPulls.medianHours} hours before each next pull request of a project and ${PRACTICE.closing.medianHours} hours before the last check and closing, both in the middle case, 1 in 10 of the last over ${PRACTICE.closing.p90Hours}. The closing rule cuts that last wait to ${PRACTICE.closeWithinHours} hours after the last merge.`,
    "Assumed, not measured:",
    "  Every bot follows the closing rule, every time.",
    `  Quality points: ${QUALITY.person} for a person's review, ${QUALITY.changed} times their closeness and grounding for each specialist whose comment changed the project (${QUALITY.counted} at most), ${QUALITY.commented} for each other comment. A comment changes a project ${percent(QUALITY.changeShare)} of the time. A vote that comes after the decision is not counted.`,
    `  A message from a person closes ${percent(CLOSENESS.gain)} of a specialist's distance; half the closeness fades in ${CLOSENESS.halfLifeDays} days; it never falls under ${CLOSENESS.floor}.`,
    `  A grounding rate nobody measured counts as ${GROUNDING.unmeasured}. A builder with no grounding would do ${percent(GROUNDING.rework)} of its pull requests again; today's rework is already in the measured counts.`,
    `  A person releases ${percent(ASSUMED.personReleases)} of projects and answers in 3 waking hours in the middle case.`,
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

  const grounding = options.grounding === undefined ? undefined : JSON.parse(readFileSync(options.grounding, "utf8"));
  const run = (change, on, more) => joined({ seed, days, change, rates: more, grounding, play: playOn(on) });
  const before = changes.length ? await run(null, { repo: options.against ? resolvePath(options.against) : repo, ...plain }) : null;
  const now = await run(policy?.change ?? null, { repo, ...settings }, rates);
  if (options.fit) return console.log(JSON.stringify({ ...fitPractice({ measured: now.measured }), real: TIMED }, null, 2));
  const limits = limitsOf({ seed, change: policy?.change ?? null, rates, grounding, measured: now.measured });
  console.log(options.json ? JSON.stringify({ now, before, limits }) : report({ now, before, changed: changes.join(", "), limits }));
}

await (options.play ? playHanded() : main());
