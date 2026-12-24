/**
 * What a day's work cost, in three scores out of 100 (asked for by Dev, 2026-12-23): tokens for the money, box time for
 * the money, and work done. Each day keeps plain sums (`countsOf`), so many days are added up and then scored
 * (`breakdownOf`), never averaged from averages.
 *
 * Models are priced from the runner's own price list (`usageCost`) and boxes from the Run panel's (`BOXES`). The bots
 * in production run on a subscription, so token dollars say how efficient the work is, not what a bill says.
 */
import { HELPER_TURN_SECONDS, TURN } from "./bots.mjs";
import { PROJECT_TASKS } from "./days.mjs";

/** Where the money of a turn went. */
export const SPENT = Object.freeze({
  finished: "work that finished",
  reading: "reading the list and handing out work",
  retried: "tries that stalled or were done again",
  unfinished: "work that never finished",
});

export function countsOf(world) {
  const threads = [...world.context.threads.values()];
  const given = threads.filter((thread) => thread.kind === "work" && thread.task === thread.id);
  const landed = new Set(given.filter((task) => !threads.some((thread) => thread.task === task.id && thread.open)).map((task) => task.id));
  const usd = Object.fromEntries(Object.keys(SPENT).map((key) => [key, 0]));
  for (const { attempt, usd: cost } of world.turns) {
    const { thread, finished } = attempt ?? {};
    const lands = thread && (thread.task === null ? !thread.open : landed.has(thread.task));
    usd[!thread ? "reading" : !lands ? "unfinished" : finished ? "finished" : "retried"] += cost;
  }
  const boxes = world.samples.filter((sample) => sample.box !== null);
  const price = (instance) => world.code.boxes.find((box) => box.instance === instance).perHour;
  const projects = new Map();
  for (const task of given) projects.set(task.project ?? task.id, (projects.get(task.project ?? task.id) ?? true) && landed.has(task.id));
  return {
    usd, tasks: given.length, tasksFinished: landed.size, projects: projects.size, projectsFinished: [...projects.values()].filter(Boolean).length,
    // One look a minute at every box that is up, working or kept for its next run.
    boxHours: boxes.length / 60, movingHours: boxes.filter((sample) => sample.moving > 0).length / 60, boxUsd: boxes.reduce((sum, sample) => sum + price(sample.box) / 60, 0),
    models: [...new Set(world.turns.map((turn) => turn.model))], sizes: [...new Set(boxes.map((sample) => sample.box))],
  };
}

const add = (a, b) => (Array.isArray(a) ? [...new Set([...a, ...b])] : typeof a === "object" ? Object.fromEntries(Object.keys(a).map((key) => [key, add(a[key], b[key])])) : a + b);
const share = (part, whole) => (whole === 0 ? 1 : part / whole);
const dollars = (value) => `$${value.toFixed(2)}`;
const percent = (value) => `${Math.round(value * 100)}%`;

/** The three scores of one day or of many together, each with the raw numbers behind it in words. */
export function breakdownOf(days) {
  const all = days.map((day) => day.counts).reduce(add);
  const spent = Object.values(all.usd).reduce((sum, each) => sum + each, 0);
  const perTask = (value) => (all.tasksFinished === 0 ? null : value / all.tasksFinished);
  const each = (value, words) => (value === null ? `${words} with no task finished` : `${words} per finished task`);
  const [tokenUsd, hours, boxUsd] = [spent, all.boxHours, all.boxUsd].map(perTask);
  return {
    tokens: {
      name: "Tokens for the money", score: 100 * share(all.usd.finished, spent), usdPerTask: tokenUsd,
      words: `${each(tokenUsd, dollars(tokenUsd ?? spent))}. Of the money: ${Object.entries(SPENT).map(([key, name]) => `${percent(share(all.usd[key], spent || 1))} ${name}`).join(", ")}`,
    },
    runtime: {
      name: "Runtime for the money", score: 100 * share(all.movingHours, all.boxHours), hoursPerTask: hours, usdPerTask: boxUsd,
      words: `${each(hours, `${(hours ?? all.boxHours).toFixed(2)} box hours (${dollars(boxUsd ?? all.boxUsd)})`)}. A thread was making progress in ${percent(share(all.movingHours, all.boxHours))} of ${all.boxHours.toFixed(0)} box hours`,
    },
    work: {
      name: "Work done", score: 50 * (share(all.tasksFinished, all.tasks) + share(all.projectsFinished, all.projects)),
      words: `${all.tasksFinished} of ${all.tasks} tasks and ${all.projectsFinished} of ${all.projects} projects finished`,
    },
  };
}

/** Every number the breakdown assumes, for the end of a report. */
export function assumptionsOf(days, code) {
  const { models, sizes } = days.map((day) => day.counts).reduce(add);
  const million = (model, usage) => code.ledger.usageCost(model, usage).costUsd;
  const turn = (kind) => `${TURN[kind].input_tokens.toLocaleString("en-US")} new, ${TURN[kind].cache_creation_input_tokens.toLocaleString("en-US")} cached for later, ${TURN[kind].cache_read_input_tokens.toLocaleString("en-US")} read from cache, ${TURN[kind].output_tokens} written`;
  const kinds = { main: "main session", wake: "coordinator", helper: "helper", reply: "quick reply" };
  return [
    ...models.sort().map((model) => `${model}: $${million(model, { input_tokens: 1e6 })} in and $${million(model, { output_tokens: 1e6 })} out per million tokens (the runner's price list; bots on a subscription aren't billed this)`),
    ...sizes.sort().map((size) => `${size} box: $${code.boxes.find((box) => box.instance === size).perHour} an hour up, kept boxes included (the Run panel's estimate)`),
    ...Object.entries(kinds).map(([kind, name]) => `A ${name} turn: ${turn(kind)} tokens (made up, not measured)`),
    "Cached reads cost a tenth of a model's input price and cache writes 1.25 times it, as the runner charges them; Haiku 5.5 costs five times more past 100,000 tokens a prompt, which no turn here reaches",
    `A helper's turn: ${HELPER_TURN_SECONDS} seconds of work. A new try carries on where the last one stopped, so its lost work shows as little`,
    `A project: ${PROJECT_TASKS} tasks given one after another`,
  ];
}
