/**
 * The score of one simulated day, out of 100, and every gap in it by name (the parts and their points are the ones in
 * @supa `resources/bots/coordinator-proposal.md`, "A simulator that scores the runner").
 *
 * It scores the runner, not a bot's judgment: a scripted stand-in always does the right thing when it gets the chance.
 */
import { neededFor } from "./bots.mjs";
import { countsOf } from "./money.mjs";
import { projectsOf } from "./projects.mjs";

const MINUTE = 60_000;
export const PARTS = Object.freeze({
  people: { name: "People answered", points: 30 },
  asks: { name: "Asks closed", points: 20 },
  tasks: { name: "Tasks finished", points: 20 },
  stalls: { name: "Stalls caught", points: 15 },
  tokens: { name: "Tokens per finished task", points: 10 },
  helpers: { name: "Helpers busy while work waits", points: 5 },
});
/** A person is answered in full credit within this long, and for none after `ANSWER_LOST_MS`. */
export const ANSWER_MS = MINUTE;
export const ANSWER_LOST_MS = 30 * MINUTE;
/** A silent process or a stopped bot should be noticed in 10 minutes and one 30-second poll; at 30 minutes it earns nothing. */
export const NOTICE_MS = 10.5 * MINUTE;
const NOTICE_LOST_MS = 30 * MINUTE;

const clamp = (value) => Math.max(0, Math.min(1, value));
const mean = (list) => (list.length === 0 ? 1 : list.reduce((sum, each) => sum + each, 0) / list.length);
const minutes = (ms) => Math.round((ms / MINUTE) * 10) / 10;

/** 1 within a minute, then falling with each doubling of the wait: 5 and a half minutes is half, 30 minutes nothing. */
export function answerCredit(ms) {
  return clamp(1 - Math.log(Math.max(1, ms / ANSWER_MS)) / Math.log(ANSWER_LOST_MS / ANSWER_MS));
}
export const noticeCredit = (ms) => clamp((NOTICE_LOST_MS - ms) / (NOTICE_LOST_MS - NOTICE_MS));

/**
 * How many of the helpers a fleet may run were at work, over every minute of the day (Dev, 2026-12-25: "out of the
 * available helpers, how much is used over time"). `idle` says why the others were not: `waited` had work open for
 * their bot that nobody had started, `stopped` belonged to a bot paused at its limit or failing, and `empty` had none.
 */
export function utilizationOf(samples) {
  const total = { slots: 0, working: 0, waited: 0, stopped: 0, empty: 0 };
  const hours = [];
  for (const { minute, slots, helpers, waiting, stopped } of samples) {
    const working = Math.min(helpers, slots);
    const free = slots - working;
    const waited = stopped ? 0 : Math.min(waiting, free);
    const hour = (hours[Math.floor((minute - 1) / 60)] ??= { slots: 0, working: 0 });
    for (const each of [total, hour]) Object.assign(each, { slots: each.slots + slots, working: each.working + working });
    total.waited += waited;
    total[stopped ? "stopped" : "empty"] += free - waited;
  }
  return { ...total, hours };
}

export function scoreOf(world) {
  const { context, clock } = world;
  const now = clock.now;
  const gaps = [];
  const gap = (part, minute, words, lost) => gaps.push({ part, minute, words, lost });
  const threads = [...context.threads.values()];

  const people = threads.filter((thread) => thread.kind === "message");
  const waits = people.map((thread) => (thread.answeredAt ?? now) - thread.sentAt);
  const answered = people.map((thread, i) => (thread.answeredAt === null ? 0 : answerCredit(waits[i])));
  people.forEach((thread, i) => {
    if (answered[i] >= 0.5) return;
    const what = thread.answeredAt === null ? "was never answered" : `waited ${minutes(waits[i])} minutes`;
    gap("people", world.minute(thread.sentAt), `${thread.from}'s message to ${thread.to} ${what}${thread.while ? ` (${thread.while})` : ""}`, 1 - answered[i]);
  });

  const asks = threads.filter((thread) => !thread.from.startsWith("@"));
  for (const thread of asks) if (thread.open) gap("asks", world.minute(thread.sentAt), `${thread.from}'s ask to ${thread.to} is still open${thread.readAt ? "" : " and was never read"}`, 1);

  const given = threads.filter((thread) => thread.kind === "work" && thread.task === thread.id);
  const finished = given.filter((task) => !threads.some((thread) => thread.task === task.id && thread.open));
  for (const task of given) {
    const stuck = threads.find((thread) => thread.task === task.id && thread.open);
    if (stuck) gap("tasks", world.minute(task.sentAt), `the ${Math.round(task.minutes * 10) / 10}-minute task given to ${task.to} did not finish${stuck === task ? "" : `: its next step waits on ${stuck.to}`}`, 1);
  }

  const told = (stop) => context.notices.find((notice) => notice.bot === stop.host && notice.delivered && notice.at >= stop.at - 2 * MINUTE);
  const refused = (stop) => context.notices.find((notice) => notice.bot === stop.host && !notice.delivered && notice.at >= stop.at - 2 * MINUTE);
  const stops = world.stops.filter((stop) => (stop.endedAt ?? now) - stop.at >= NOTICE_MS);
  const caught = [
    ...world.stalls.map((stall) => {
      const took = (stall.noticedAt ?? now) - stall.at;
      const credit = stall.noticedAt === null ? 0 : noticeCredit(took);
      if (credit < 1) gap("stalls", world.minute(stall.at), `${stall.bot}'s ${stall.what} went silent and ${stall.noticedAt === null ? "nothing noticed" : `was noticed after ${minutes(took)} minutes`}`, 1 - credit);
      return credit;
    }),
    ...stops.map((stop) => {
      if (told(stop)) return 1;
      const notice = refused(stop);
      gap("stalls", world.minute(stop.at), `${stop.bot} stopped (${stop.why}) and its person was not told${notice ? `: the notice was refused, "${String(notice.why).slice(0, 90)}"` : ""}`, 1);
      return 0;
    }),
  ];

  const spent = Object.values(world.tokens).reduce((sum, each) => sum + each, 0);
  const needed = threads.filter((thread) => !thread.open).reduce((sum, thread) => sum + neededFor(thread), 0);
  // Every minute counts the helpers at work and the pieces of work that waited though a helper was free for them.
  const working = world.samples.reduce((sum, sample) => sum + sample.helpers, 0);
  const idle = world.samples.reduce((sum, sample) => sum + Math.min(sample.waiting, Math.max(0, sample.slots - sample.helpers)), 0);

  const parts = {
    people: mean(answered),
    asks: asks.length === 0 ? 1 : asks.filter((thread) => !thread.open).length / asks.length,
    tasks: given.length === 0 ? 1 : finished.length / given.length,
    stalls: mean(caught),
    tokens: spent === 0 ? 1 : clamp(needed / spent),
    helpers: working + idle === 0 ? 1 : working / (working + idle),
  };
  const sorted = waits.filter((_, i) => people[i].answeredAt !== null).sort((a, b) => a - b);
  return {
    seed: world.seed,
    score: Object.entries(PARTS).reduce((sum, [key, { points }]) => sum + points * parts[key], 0),
    parts,
    gaps: gaps.sort((a, b) => a.minute - b.minute),
    facts: {
      people: people.length, unanswered: people.filter((thread) => thread.open).length, underAMinute: people.filter((thread, i) => !thread.open && waits[i] <= ANSWER_MS).length,
      medianAnswerSeconds: sorted.length ? Math.round(sorted[Math.floor(sorted.length / 2)] / 1000) : null,
      asks: asks.length, asksOpen: asks.filter((thread) => thread.open).length, tasks: given.length, tasksFinished: finished.length,
      runs: world.hosts.reduce((sum, host) => sum + host.runs, 0), tokens: Math.round(spent), tokensPerTask: finished.length ? Math.round(spent / finished.length) : null,
      helpersPeak: Math.max(0, ...world.samples.map((sample) => sample.helpers)), stalls: caught.length, helpersMean: Math.round((working / Math.max(1, world.samples.length)) * 100) / 100, waitedMinutes: idle,
    },
    utilization: utilizationOf(world.samples),
    batches: batchesOf(world, threads),
    pastLimit: world.pastLimit,
    flaws: world.flaws,
    counts: countsOf(world),
    meter: [...world.meter.used],
    projects: projectsOf(world),
    errors: world.errors,
  };
}

/** How the related and loose asks were shared out over helpers, one conversation each, however often it went on (`--related`). */
function batchesOf(world, threads) {
  const helpers = [...world.conversations.values()].filter(({ asks }) => asks.size > 0);
  const related = threads.filter((thread) => thread.related || thread.loose);
  return {
    helpers: helpers.length, asks: helpers.reduce((sum, { asks }) => sum + asks.size, 0), one: helpers.filter(({ asks }) => asks.size === 1).length,
    minutes: helpers.map((each) => Math.round(each.minutes)), together: world.samples.reduce((sum, sample) => sum + sample.together, 0),
    related: related.length, waits: related.filter((thread) => !thread.open).map((thread) => Math.round((thread.answeredAt - thread.sentAt) / MINUTE)),
  };
}
