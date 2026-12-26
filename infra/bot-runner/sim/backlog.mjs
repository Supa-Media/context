/**
 * A simulated day that starts from a list of open projects (`pnpm sim --backlog <file>`), so "how much of the helpers
 * would our own list use" has an answer. The file is made on the spot and never committed: this repository is public.
 *
 *   { "bots": [{ "mail": "harbor", "helpers": 10 }],
 *     "projects": [{ "name": "a", "started": true, "holder": "harbor", "size": "L", "priority": 1 }] }
 *
 * `holder` is a bot's mail name, null for nobody, or "elsewhere" for somebody who isn't on the runner, whose projects
 * are left alone. The day's own mail needs three bots or more. `size` is S, M, L or null when nobody wrote one.
 */
import { sampleLatency } from "../../../apps/mcp/src/projects/orgSim/engine.js";
import { seeded } from "./clock.mjs";
import { FLEET, pieceOfWork, randomDay } from "./days.mjs";
import { ASSUMED, PRACTICE } from "./org.mjs";

const HOUR = 60;

/**
 * `today`: only a project its bot already started moves, and its next pull request starts after the wait fitted in
 * `PRACTICE.betweenPulls`. `pull`: a bot goes straight on to the next pull request, and one with a free helper takes
 * the next project nobody started or holds, most urgent first. `assign`: as `pull`, but its manager hands the project out,
 * `GUESSED.assign` after a bot has room, so what waiting on the manager costs can be read off beside `pull`.
 */
export const RULES = Object.freeze(["today", "pull", "assign"]);

/** What the list doesn't say. Printed under the report. */
export const GUESSED = Object.freeze({
  size: "M", // for a project with none written
  helperMinutes: 205, // of helpers for one pull request, its reviews and checks included
  assign: Object.freeze({ medianMinutes: 20, p90Minutes: 90 }), // from a bot having room to its manager giving it a project
});

/** What a day from a list rests on, in words. */
export const guessedWords = () => [
  `A project from the list: ${ASSUMED.pulls.S}, ${ASSUMED.pulls.M} or ${ASSUMED.pulls.L} pull requests for S, M or L, all still to do, and ${GUESSED.size} when no size is written; ${ASSUMED.together} of them at a time`,
  `A pull request: about ${GUESSED.helperMinutes} minutes of helpers, one after another, reviews and checks included`,
  `With the rule "assign", its manager gives a bot with room the next project after about ${GUESSED.assign.medianMinutes} minutes, and within ${GUESSED.assign.p90Minutes} nine times in ten`,
];

/** The pieces of one pull request, one after another, up to `GUESSED.helperMinutes`. */
function piecesOf(random) {
  const pieces = [];
  for (let left = GUESSED.helperMinutes; left > 0; left -= pieces.at(-1).minutes) pieces.push(pieceOfWork(random));
  return pieces;
}

/** Hands out the list's work in `world`, looked at every minute until `open` (a minute of the day). */
export function handOut(world, backlog, { rule = RULES[0], seed, open }) {
  if (!RULES.includes(rule)) throw new Error(`no rule called "${rule}": pick ${RULES.join(" or ")}`);
  const random = seeded(seed * 6151 + 5);
  const bots = backlog.bots.map(({ mail, helpers }) => ({ mail, helpers }));
  const ours = (holder) => bots.some(({ mail }) => mail === holder);
  const projects = backlog.projects.filter(({ holder }) => holder === null || ours(holder))
    .map(({ name, started, holder, size, priority }) => ({ name, holder: started ? holder : null, wants: holder, priority: priority ?? 3, pulls: Array.from({ length: ASSUMED.pulls[size ?? GUESSED.size] }, () => piecesOf(random)), building: [], notBefore: 0 }))
    .sort((a, b) => a.priority - b.priority);
  const helpersFor = (mail) => projects.filter(({ holder }) => holder === mail).reduce((sum, { building, pulls }) => sum + Math.min(ASSUMED.together, building.length + pulls.length), 0);

  const step = (project, pull) => {
    const from = bots.find(({ mail }) => mail !== project.holder).mail;
    pull.thread = world.context.send({ from, to: project.holder, kind: "work", ...pull.pieces.shift(), project: project.name });
  };
  /** When its manager gets to each bot that has room, by its mail name. */
  const answers = new Map();
  const told = (mail, minute) => {
    if (rule !== "assign") return true;
    const { medianMinutes, p90Minutes } = GUESSED.assign;
    if (!answers.has(mail)) answers.set(mail, minute + sampleLatency(random.next, { medianMs: medianMinutes, p90Ms: p90Minutes }));
    return minute >= answers.get(mail);
  };
  const look = () => {
    const minute = world.minute();
    if (minute >= open) return;
    if (rule !== "today") {
      const free = bots.filter(({ mail, helpers }) => helpers - helpersFor(mail) >= ASSUMED.together);
      for (const { mail } of bots) if (!free.some((bot) => bot.mail === mail)) answers.delete(mail);
      const reached = new Set(free.filter(({ mail }) => told(mail, minute)).map(({ mail }) => mail));
      for (const project of projects.filter(({ holder }) => holder === null)) {
        const room = bots.map((bot) => ({ ...bot, room: bot.helpers - helpersFor(bot.mail) })).filter(({ mail, room: left }) => reached.has(mail) && left >= ASSUMED.together);
        if (room.length === 0) break;
        project.holder = (room.find(({ mail }) => mail === project.wants) ?? room.sort((a, b) => b.room - a.room)[0]).mail;
      }
    }
    for (const project of projects.filter(({ holder }) => holder !== null)) {
      for (const pull of project.building) if (!pull.thread.open && pull.pieces.length > 0) step(project, pull);
      const before = project.building.length;
      project.building = project.building.filter((pull) => pull.thread.open);
      if (rule === "today" && project.building.length < before) {
        const { medianHours, p90Hours } = PRACTICE.betweenPulls;
        project.notBefore = minute + sampleLatency(random.next, { medianMs: medianHours * HOUR, p90Ms: p90Hours * HOUR });
      }
      while (project.pulls.length > 0 && project.building.length < ASSUMED.together && minute >= project.notBefore) {
        const pull = { pieces: project.pulls.shift() };
        project.building.push(pull);
        step(project, pull);
      }
    }
    world.clock.after(60_000, look);
  };
  world.clock.after(60_000, look);
  /** How many of the bots' own projects have every pull request done. */
  return () => ({ done: projects.filter(({ pulls, building }) => pulls.length === 0 && building.every(({ thread, pieces }) => !thread.open && pieces.length === 0)).length, projects: projects.length });
}

/** A random day of the list's own bots, each a coordinator as the real ones are, with mail and trouble as on any other, whose work is the list. */
export function listDay(code, backlog, { rule, ...options }) {
  const bots = backlog.bots.map(({ mail, helpers }) => ({ ...FLEET[1], mail, name: mail, helpers, limit: 1500, card: { coordinator: "on" } }));
  return randomDay(code, { ...options, bots, work: (world, open) => handOut(world, backlog, { rule, seed: options.seed, open }) });
}
