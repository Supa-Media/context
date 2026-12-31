/**
 * Who has the ball: what happens to a project each time a bot has to wait for another one (Dev, 2026-12-25: "every
 * single project should have an assignee on the hook for moving it forward").
 *
 * `sim:org` runs projects through the approval policies and `pnpm sim` runs the bots, but neither holds a draft pull
 * request, a review of code, a merge turn or an assignee, so neither could show projects standing still. Here each
 * project is one pull request after another, and each of those may wait for a review and for its merge turn.
 *
 * Whether a bot sees the project while it waits is not assumed: `shownBy` asks the gateway's own work list
 * (`ownedProjects.js`, `workList.js`, `workWake.js`) about each situation. What is assumed is how often a bot that marked
 * a project blocked still picks it up when the answer comes, and how many pull requests need a review or a turn. Those
 * are fitted to how long real pull requests stayed open (`LIVE`, `fitHandoffs`).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { HOUR, MIN, sampleLatency } from "../../../apps/mcp/src/organization/orgSim/engine.js";
import { luckOf } from "./clock.mjs";
import { ASSUMED } from "./org.mjs";

const DAY = 24 * HOUR;
const [BUILDER, REVIEWER] = ["harbor", "quill"];

/**
 * Counted on a real organization's pull requests opened Dec 24 and 25, 2026 (642 of them), at 9:12 PM ET on Dec 25: the
 * share still open so many hours after they were opened, those not merged yet counted as open for as long as they were.
 */
export const LIVE = Object.freeze({
  open: Object.freeze({ 1: 0.55, 2: 0.44, 4: 0.32, 8: 0.2, 12: 0.17, 24: 0.14, 36: 0.13 }),
  // Not fitted, so they check the fit: the drafts open at that moment.
  approvedShare: 26 / 116, // had an approval already
  sinceApprovalHours: 9.2, // and had it for this long, in the middle case
  // How bots answered each other's asks that day: half within 7 minutes, 1 in 20 after 3.3 hours.
  answer: Object.freeze({ medianMs: 7 * MIN, p90Ms: 1.6 * HOUR }),
});

/** Fitted to `LIVE.open` (`pnpm sim:handoffs --fit`), all but the last. Several sets fit nearly as well, so read them as one. */
export const HABITS = Object.freeze({
  reviewed: 0.6, // pull requests that wait for another bot's review
  turns: 0.3, // of those, the ones that then wait to be given a merge turn
  turnGiven: 0.5, // asks for a turn that are answered yes; the others are told to wait and ask again
  missed: 0.1, // answers after which the bot does not pick up a project it had marked blocked
  left: 0.09, // pull requests nobody comes back to: held, tried out or given up, the same in every way of working
  approved: 0.7, // assumed: reviews that approve; the others send the pull request back for a fix
});

/** The ways of working to compare. */
export const WAYS = Object.freeze({
  today: { about: "as things stand: the builder keeps the project, asks by mail and marks its own step blocked" },
  "no-merge-turns": { about: "the same, but an approved pull request merges at once", turns: false },
  handoff: { about: "whoever has to act holds the project, and it stays on their list until they pass it on; approved work merges at once", turns: false, handoff: true },
  "handoff-with-turns": { about: "the same hand-offs, with merge turns kept", handoff: true },
});

/**
 * How the checkout at `root` lists a project to a bot in each situation: `holding` it, holding it but having marked it
 * `blocked`, or waiting on the bot it was `passed` to; and `received`, for that other bot. `wakes` is whether the
 * hourly look starts a bot for it.
 */
export async function shownBy(root) {
  const from = (path) => import(pathToFileURL(join(root, "apps/mcp/src", path)).href);
  // A checkout from before 2026-12-31 has it among the workspace object's own files.
  const owned = ["projects/rules.js", "projects/object/ownedProjects.js", "workspaceStore/ownedProjects.js"].find((path) => existsSync(join(root, "apps/mcp/src", path)));
  const [{ ownedProjects }, { workTasks, withTaskBlock }, { movable }] = await Promise.all([owned, "orient/workList.js", "workspaceStore/workWake.js"].map(from));
  const now = Date.UTC(2027, 0, 12, 15);
  const path = "projects/p1/about.md";
  const listed = async (bot, assignee, blocked = false) => {
    const projects = ownedProjects({
      projects: () => [{ path }], propsAt: () => ({ status: "in progress", owner: BUILDER, builder: BUILDER, assignee }), textOf: () => null,
      isBot: (name, mail) => name === mail, updatedAt: () => now - HOUR,
    }, bot, () => true, now);
    const [task] = await workTasks(bot, { items: [], projects });
    if (!task) return { shown: "nothing", wakes: false };
    const row = withTaskBlock(task, blocked ? [{ task: task.id, version: task.version, owner: REVIEWER, due: now + DAY }] : []);
    return { shown: row.disposition, wakes: movable(row, now) };
  };
  return { holding: await listed(BUILDER, BUILDER), blocked: await listed(BUILDER, BUILDER, true), passed: await listed(BUILDER, REVIEWER), received: await listed(REVIEWER, REVIEWER) };
}

/** One project from its first pull request to its last merge, in milliseconds after it began. */
function projectOf(name, way, habits, shown, startedAt, { sat = 0, limit = Infinity } = {}) {
  const drawn = Object.fromEntries(["work", "answer", "luck", "pickup", "sat"].map((kind) => [kind, luckOf(`${name} ${kind}`)]));
  const turns = way.turns !== false;
  let at = 0;
  const passes = { all: 0, sat: 0, early: 0 };
  let idle = 0; // the time the next bot could have gone on and did not know it
  const work = (low, high) => {
    at += drawn.work.between(low, high) * MIN;
  };
  const answered = () => sampleLatency(drawn.answer.next, LIVE.answer);
  /** A bot that sees the project starts on it at its next look, at most an hour on, or within minutes of its mail. */
  const byMail = () => drawn.pickup.between(2, 15) * MIN;
  const byLook = () => drawn.pickup.between(0, 60) * MIN;

  /** Another bot must act. When this returns, the builder has the project again and knows what came of it. */
  function waitOn() {
    const [answer, mail, look, luck, block] = [answered(), byMail(), byLook(), drawn.luck.next(), drawn.pickup.next()];
    if (way.handoff) {
      // The other bot holds it. Passing it on is how its part ends, and tells the next one, so an answer is never missed.
      if (!shown.received.wakes || !shown.holding.wakes) throw new Error("this checkout does not list a project to the bot that holds it");
      // One it sits on: the manager has it once `limit` has passed, else a person finds it a day later (assumed).
      const stuck = drawn.sat.next() < sat;
      const manager = limit + answered() + mail;
      const own = stuck ? DAY : answer + mail;
      passes.all += 1;
      passes.sat += Number(stuck);
      passes.early += Number(!stuck && own > limit);
      at += Math.min(own, manager);
      return;
    }
    at += answer;
    if (shown.blocked.wakes || luck >= habits.missed) {
      at += mail;
      return;
    }
    // Hidden until the block ends. A block is dated by day, so it ends with that day (UTC), and never lasts over one.
    const asked = startedAt + at - answer;
    const endOfDay = DAY - (asked % DAY);
    const lasts = block < 0.5 ? endOfDay : DAY;
    const waits = Math.max(0, lasts - answer) + look;
    at += waits;
    idle += waits;
  }

  const pulls = [];
  const scope = drawn.luck.pick(["S", "M", "L"]);
  for (let i = 0; i < ASSUMED.pulls[scope]; i += 1) {
    work(10, 40);
    const pull = { openedAt: at, approvedAt: null, mergedAt: null };
    const reviewed = drawn.luck.chance(habits.reviewed);
    const turn = drawn.luck.chance(habits.turns);
    // Checks, and the last changes before it is ready: a few minutes for most, hours for some.
    at += sampleLatency(drawn.work.next, { medianMs: 25 * MIN, p90Ms: 2.5 * HOUR });
    if (reviewed) {
      for (;;) {
        waitOn();
        if (drawn.luck.chance(habits.approved)) break;
        work(10, 30);
      }
      pull.approvedAt = at;
      if (turn && turns) do waitOn(); while (!drawn.luck.chance(habits.turnGiven));
    }
    pull.mergedAt = at;
    pulls.push(pull);
  }
  return { scope, pulls, mergedAt: at, idle, passes };
}

const mean = (list) => list.reduce((sum, each) => sum + each, 0) / Math.max(1, list.length);
const quantile = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(share * list.length))] ?? null;

/** Time limits on a hand-off to compare, in hours; the last is none. */
export const LIMITS = Object.freeze([1, 2, 4, 8, Infinity]);

/**
 * What `count` projects run one `way` come to. The same project meets the same luck in every way of working. `sat` is
 * the share of hand-offs the bot they go to sits on, and `limit` how long, in hours, before its manager gets them.
 */
export function handoffsOf(way, { shown, habits = HABITS, count = 4000, seed = 1, sat = 0, limit = Infinity }) {
  const projects = Array.from({ length: count }, (_, i) => projectOf(`${seed} p${i}`, WAYS[way], habits, shown, luckOf(`${seed} start ${i}`).next() * DAY, { sat, limit: limit * HOUR }));
  const passes = (key) => projects.reduce((sum, project) => sum + project.passes[key], 0);
  const pulls = projects.flatMap((project) => project.pulls);
  const spans = pulls.map((pull) => pull.mergedAt - pull.openedAt);
  const hours = projects.map((project) => project.mergedAt / HOUR);
  // A pull request is found open in proportion to how long it is, so the drafts open at one moment are drawn that way.
  const total = spans.reduce((sum, each) => sum + each, 0);
  const waiting = pulls.filter((pull) => pull.approvedAt !== null && pull.mergedAt > pull.approvedAt).map((pull) => pull.mergedAt - pull.approvedAt);
  const afterApproval = waiting.reduce((sum, each) => sum + each, 0);
  // Half of that waiting time belongs to pull requests met this long or less after their approval.
  let [low, high] = [0, Math.max(0, ...waiting)];
  while (high - low > MIN) {
    const middle = (low + high) / 2;
    if (waiting.reduce((sum, each) => sum + Math.min(each, middle), 0) < afterApproval / 2) low = middle;
    else high = middle;
  }
  return {
    open: Object.fromEntries(Object.keys(LIVE.open).map((hour) => [hour, habits.left + ((1 - habits.left) * spans.filter((span) => span > hour * HOUR).length) / spans.length])),
    approvedShare: afterApproval / total, sinceApprovalHours: high / HOUR,
    pullHours: { mean: mean(spans) / HOUR, median: quantile(spans, 0.5) / HOUR },
    projectHours: { mean: mean(hours), median: quantile(hours, 0.5), slow: quantile(hours, 0.9) },
    // Of all hand-offs, the ones its manager got though the bot would have answered by itself.
    earlyShare: passes("early") / Math.max(1, passes("all")),
    idleShare: mean(projects.map((project) => project.idle)) / mean(projects.map((project) => project.mergedAt)),
  };
}

const offBy = (found) => Object.entries(LIVE.open).reduce((sum, [hour, share]) => sum + (found.open[hour] - share) ** 2, 0);

/** The habits that make today's pull requests stay open as the real ones did, best first. */
export function fitHandoffs({ shown, count = 600 }) {
  const steps = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
  const found = [];
  for (const reviewed of steps.slice(0, 6)) for (const turns of steps.filter((_each, i) => i % 2 === 0)) for (const turnGiven of [0.3, 0.5, 0.7]) for (const missed of steps) {
    const habits = { ...HABITS, reviewed, turns, turnGiven, missed, left: 0 };
    const { open } = handoffsOf("today", { shown, habits, count });
    // Whatever share is left for good only lifts the curve, so it needs no months of its own.
    for (const left of [0, 0.03, 0.06, 0.09, 0.12]) found.push({ habits: { ...habits, left }, error: offBy({ open: Object.fromEntries(Object.entries(open).map(([hour, share]) => [hour, left + (1 - left) * share])) }) });
  }
  return found.sort((a, b) => a.error - b.error);
}
