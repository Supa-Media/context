/**
 * The policy simulator (`apps/mcp/src/projects/orgSim`) and the runner simulator, joined (asked for by Dev,
 * 2026-12-23: "changes in policy affect how many asks / mail messages affect projects finished and the quality").
 *
 * Each knows half. The policy simulator runs projects through the real approval code and says who is asked what and
 * when, but assumes how fast bots answer and build. The runner simulator measures exactly that, but makes up its work.
 * So they take turns: the first one's mail and builds become a few of the second one's days, the times measured there
 * replace the first one's assumptions, and it runs again, until the number of finished projects settles.
 *
 * Nothing in orgSim is changed: this calls it with its own options.
 */
import { demand } from "../../../apps/mcp/src/projects/orgSim/calibrate.js";
import { HOUR, MAX_ASKS, SCOPE_FACTOR, simulate } from "../../../apps/mcp/src/projects/orgSim/engine.js";
import { seeded } from "./clock.mjs";
import { AREAS, ASSUMED, BOTS, BUILDER_SEAT, MEASURED, ORGANIZATION } from "./org.mjs";
import { qualityOf, reviewsOf } from "./quality.mjs";

const DAY = 24 * HOUR;
/** Midnight in the people's zone, five hours behind UTC. */
export const START = Date.UTC(2027, 0, 12, 5);
/** Days simulated before counting starts, so the counted ones begin with a usual amount of open work. */
export const WARM_DAYS = 10;
export const SPAN_DAYS = 30;
/** Seeds the policy side is averaged over; it is quick, and one month alone swings by a fifth. */
export const SEEDS = 12;
export const MAX_PASSES = 4;
/** Settled when a pass moves the finished projects by less than this share. */
const SETTLED = 0.02;

/** How a person answers: the policy simulator's own defaults, 3 waking hours in the middle case and 40 answers a day. */
export const PERSON = Object.freeze({ medianMs: 3 * HOUR, p90Ms: 12 * HOUR, perDay: 40 });
const PEOPLE = ORGANIZATION.positions.filter((each) => each.kind === "human").map((each) => each.actor);

const quantile = (sorted, share) => (sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))]);
const ascending = (list) => [...list].sort((a, b) => a - b);
const mean = (list) => (list.length === 0 ? 0 : list.reduce((sum, each) => sum + each, 0) / list.length);

/** What the policy simulator is given for one seed. `measured` is what the runner's days answered, if any have run. */
function inputFor({ seed, change, measured = null, rates = {}, patience = 1 }) {
  const days = WARM_DAYS + SPAN_DAYS;
  const { personReleases, openedPerDay, parkRate, parkHours, ...organization } = { ...ORGANIZATION, ...ASSUMED, ...MEASURED, ...rates };
  const input = change ? change({ ...organization, personReleases }) : { ...organization, personReleases };
  const { positions, links, policies } = input;
  const asks = demand({ seed, start: START, hours: days * 24, perDay: openedPerDay, areas: Object.fromEntries(AREAS.map((area) => [area, 1])), customerFacing: input.personReleases });
  return {
    positions, links, policies, asks,
    calibration: { ...Object.fromEntries(PEOPLE.map((actor) => [actor, { ...PERSON, perDay: PERSON.perDay / patience }])), ...measured?.seats },
    options: {
      seed, start: START, hours: days * 24, builder: BUILDER_SEAT, dropRate: MEASURED.setAsideShare, parkRate, parkHours,
      // The runner's days already hold every wait for a free helper and every second try, so neither is added again here.
      ...(measured ? { build: measured.build, builderSlots: asks.length, killRate: 0 } : {}),
    },
  };
}

/**
 * One seed's months. The policy simulator takes `MAX_ASKS` projects a run, so more than that are split into streams
 * run beside each other and put together again. Bots' and builders' queues are already in the measured times, so the
 * one queue the streams would share is a person's: each stream gets its share of what a person answers a day.
 */
export function monthOf({ alter = (input) => input, seed, ...options }) {
  const perDay = options.rates?.openedPerDay ?? MEASURED.openedPerDay;
  const streams = Math.ceil((perDay * (WARM_DAYS + SPAN_DAYS)) / MAX_ASKS);
  const rates = { ...options.rates, openedPerDay: perDay / streams };
  const runs = Array.from({ length: streams }, (_, i) => simulate(alter(inputFor({ ...options, rates, patience: streams, seed: seed + i * 1000 }))));
  if (streams === 1) return runs[0];
  const renamed = (text, i) => text.replace(/\bp(\d+)\b/g, (_name, number) => `p${Number(number) + i * 1000}`);
  return {
    seed, projects: runs.flatMap((run, i) => run.projects.map((project) => ({ ...project, id: renamed(project.id, i) }))),
    events: runs.flatMap((run, i) => run.events.map((event) => ({ ...event, ...(event.project && { project: renamed(event.project, i) }), ...(event.text && { text: renamed(event.text, i) }) }))).sort((a, b) => a.at - b.at),
  };
}

/** Day `index` (counted from the start) of a policy run, as the work one runner day is given. */
export function workloadOf(result, positions, index) {
  const from = START + index * DAY;
  const mails = new Map(positions.filter((each) => each.kind === "bot").map((each) => [each.id, each.actor]));
  const scopes = new Map(result.projects.map((project) => [project.id, project.scope]));
  const today = result.events.filter((event) => event.at >= from && event.at < from + DAY);
  const random = seeded(result.seed * 31 + index);
  const others = Array.from({ length: MEASURED.otherPullsPerDay }, () => ({ at: random.whole(0, DAY - 1) }));
  const messages = Array.from({ length: ASSUMED.messagesPerHour * 15 }, () => ({ at: random.whole(8 * HOUR, 23 * HOUR), from: random.pick(["@nora", "@lin"]), to: random.pick(BOTS).mail }));
  return {
    seed: result.seed * 100 + index, start: from,
    mail: today.filter((event) => event.type === "mail" && mails.has(event.to)).map((event) => ({ at: event.at - from, from: mails.get(BUILDER_SEAT), to: mails.get(event.to) })),
    builds: today.filter((event) => event.type === "build").map((event) => ({ at: event.at - from, id: event.project, scope: scopes.get(event.project), pulls: ASSUMED.pulls[scopes.get(event.project)] })),
    others, messages,
  };
}

/** What the runner's days showed, in the policy simulator's terms (`calibration`, `options.build`) and as money a day. */
export function measure(days) {
  const answers = days.flatMap((day) => day.answers);
  const model = (waits) => ({ medianMs: Math.max(1000, quantile(waits, 0.5)), p90Ms: Math.max(1000, quantile(waits, 0.9)) });
  const all = ascending(answers.map((each) => each.waitMs));
  const seats = {};
  for (const { mail } of BOTS) {
    const waits = ascending(answers.filter((each) => each.to === mail).map((each) => each.waitMs));
    // A seat asked too rarely takes everybody's times. The waits already hold its queue, so no second one is added.
    if (all.length) seats[mail] = { ...model(waits.length >= 5 ? waits : all), perDay: 100_000, answers: waits.length, source: "runner simulator" };
  }
  const hours = ascending(days.flatMap((day) => day.builds).map((build) => build.hours / SCOPE_FACTOR[build.scope]));
  const total = (key) => days.reduce((sum, day) => sum + day[key], 0);
  return {
    seats, build: hours.length ? { medianHours: Math.max(0.05, quantile(hours, 0.5)), p90Hours: Math.max(0.06, quantile(hours, 0.9)) } : { medianHours: 1, p90Hours: 2 },
    days: days.length, answers: all.length, answerMinutes: all.length ? { median: quantile(all, 0.5) / 60_000, p90: quantile(all, 0.9) / 60_000 } : null,
    pullsShare: total("pulls") === 0 ? 1 : total("pullsMerged") / total("pulls"), runs: total("runs") / days.length, killedShare: total("runs") === 0 ? 0 : total("runsKilled") / total("runs"),
    tokenUsdPerDay: total("tokenUsd") / days.length, boxUsdPerDay: total("boxUsd") / days.length, boxHoursPerDay: total("boxHours") / days.length,
    errors: days.flatMap((day) => day.errors),
  };
}

/** Averages, and the range eight in ten windows of `length` days fall in, over every seed. */
function windowsOf(runs, length, count) {
  const values = [];
  for (const run of runs) for (let day = WARM_DAYS; day + length <= WARM_DAYS + SPAN_DAYS; day += length) values.push(count(run, START + day * DAY, START + (day + length) * DAY));
  const sorted = ascending(values);
  return { mean: mean(values), low: quantile(sorted, 0.1), high: quantile(sorted, 0.9) };
}

/** The answer for a day, a week and a month: `runs` are the policy side's seeds, `measured` the runner's days. */
export function summaryOf(runs, positions, measured) {
  const people = new Set(positions.filter((each) => each.kind === "human").map((each) => each.id));
  const within = (at, from, to) => at !== null && at >= from && at < to;
  const finished = (run, from, to) => run.projects.filter((project) => within(project.shippedAt, from, to));
  const mail = (run, from, to, person) => run.events.filter((event) => event.type === "mail" && within(event.at, from, to) && people.has(event.to) === person).length;
  const counters = {
    started: (run, from, to) => run.projects.filter((project) => within(project.arriveAt, from, to)).length,
    finished: (run, from, to) => finished(run, from, to).length,
    pulls: (run, from, to) => finished(run, from, to).reduce((sum, project) => sum + ASSUMED.pulls[project.scope], 0) + (MEASURED.otherPullsPerDay * measured.pullsShare * (to - from)) / DAY,
    mail: (run, from, to) => mail(run, from, to, false),
    personAsks: (run, from, to) => mail(run, from, to, true),
  };
  const spans = Object.fromEntries(Object.entries({ day: 1, week: 7, month: 30 }).map(([name, length]) => [name, {
    ...Object.fromEntries(Object.entries(counters).map(([key, count]) => [key, windowsOf(runs, length, count)])),
    usd: length * (measured.tokenUsdPerDay + measured.boxUsdPerDay),
  }]));
  const [from, to] = [START + WARM_DAYS * DAY, START + (WARM_DAYS + SPAN_DAYS) * DAY];
  const reviews = runs.flatMap((run) => {
    const found = reviewsOf(run, positions);
    return finished(run, from, to).map((project) => found.get(project.id));
  });
  const scores = ascending(reviews.map(qualityOf));
  const stages = runs.map((run) => {
    const late = run.projects.filter((project) => within(project.arriveAt, from, to - 5 * DAY));
    return { opened: late.length, finished: late.filter((project) => project.shippedAt !== null).length, dropped: late.filter((project) => project.stuck?.why === "dropped").length };
  });
  const sum = (key) => stages.reduce((total, each) => total + each[key], 0);
  return {
    spans,
    medianHours: hoursOf(runs.flatMap(counted)),
    finishedShare: sum("finished") / Math.max(1, sum("opened")),
    quality: {
      mean: mean(scores), low: quantile(scores, 0.1), high: quantile(scores, 0.9), personShare: mean(reviews.map((each) => (each.people.size > 0 ? 1 : 0))),
      specialists: mean(reviews.map((each) => each.specialists.size)), changed: mean(reviews.map((each) => [...each.specialists.values()].filter((what) => what === "changed").length)),
    },
  };
}

const seedsOf = (options) => Array.from({ length: SEEDS }, (_, i) => monthOf({ ...options, seed: (options.seed ?? 1) + i }));
const counted = (run) => run.projects.filter((project) => project.shippedAt !== null && project.shippedAt >= START + WARM_DAYS * DAY);
const hoursOf = (projects) => quantile(ascending(projects.map((project) => (project.shippedAt - project.arriveAt) / HOUR)), 0.5);

/**
 * What each kind of waiting costs: the same months with one of them taken away, as projects finished in a month and
 * the middle hours from start to finish. It needs only the policy side, so it is quick; a faster runner can win at
 * most what `bots` says.
 */
export function limitsOf({ seed = 1, change = null, rates, measured }) {
  const instant = { medianMs: 1000, p90Ms: 1100, perDay: 100_000 };
  const measuredFast = { ...measured, seats: Object.fromEntries(BOTS.map(({ mail }) => [mail, instant])), build: { medianHours: 0.05, p90Hours: 0.06 } };
  const without = (options) => {
    const runs = seedsOf({ seed, change, measured, rates, ...options });
    return { finished: mean(runs.map((run) => counted(run).length)), hours: hoursOf(runs.flatMap(counted)) };
  };
  return {
    now: without({}),
    bots: without({ measured: measuredFast }),
    people: without({ alter: (input) => ({ ...input, calibration: { ...input.calibration, ...Object.fromEntries(PEOPLE.map((actor) => [actor, instant])) }, options: { ...input.options, awake: [0, 24] } }) }),
    idle: without({ rates: { ...rates, parkRate: 0 } }),
    setAside: without({ alter: (input) => ({ ...input, options: { ...input.options, dropRate: 0 } }) }),
    started: without({ rates: { ...rates, openedPerDay: 1.25 * (rates?.openedPerDay ?? MEASURED.openedPerDay) } }),
  };
}

/**
 * The parking rate and time whose nine days look most like the measured nine: the share of the projects opened in them
 * that were finished by the end, and, counted a quarter because few carry dates, the median hours it took.
 */
export function fitParking({ measured, rateGrid = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8], hourGrid = [24, 36, 48, 60, 72, 96] }) {
  const [days, target] = [9, MEASURED.finishedPerDay / MEASURED.openedPerDay];
  const tried = rateGrid.flatMap((parkRate) => hourGrid.map((parkHours) => {
    const runs = seedsOf({ measured, rates: { parkRate, parkHours } });
    const from = START + WARM_DAYS * DAY;
    const spans = runs.flatMap((run) => [0, 1, 2].flatMap((i) => {
      const [open, close] = [from + i * days * DAY, from + (i + 1) * days * DAY];
      return run.projects.filter((project) => project.arriveAt >= open && project.arriveAt < close).map((project) => (project.shippedAt !== null && project.shippedAt < close ? (project.shippedAt - project.arriveAt) / HOUR : null));
    }));
    const done = ascending(spans.filter((hours) => hours !== null));
    const [share, hours] = [done.length / spans.length, quantile(done, 0.5)];
    return { parkRate, parkHours, share, hours, error: ((share - target) / target) ** 2 + 0.25 * ((hours - MEASURED.medianHours) / MEASURED.medianHours) ** 2 };
  }));
  return tried.sort((a, b) => a.error - b.error);
}

/** The days of the month played in full: spread over it, weekdays and weekends alike. */
export const sampled = (count) => Array.from({ length: count }, (_, i) => WARM_DAYS + Math.floor(((i + 0.5) * SPAN_DAYS) / count));

/**
 * Takes turns until they agree. `play(workloads)` answers one `playWorkday` result per workload, so the caller decides
 * how the days are shared out over processors.
 */
export async function joined({ seed = 1, change = null, rates, days = 4, play }) {
  let measured = null;
  const passes = [];
  for (;;) {
    const { positions } = change ? change(ORGANIZATION) : ORGANIZATION;
    const runs = seedsOf({ seed, change, measured, rates });
    const count = mean(runs.map((run) => counted(run).length));
    const last = passes.at(-1);
    passes.push({ finished: count, answerMinutes: measured?.answerMinutes?.median ?? null, buildHours: measured?.build.medianHours ?? null });
    const settled = last !== undefined && Math.abs(count - last.finished) <= SETTLED * Math.max(1, last.finished);
    // The first pass ran on the policy simulator's own guesses, so it never counts as agreement.
    if (measured && ((passes.length > 2 && settled) || passes.length > MAX_PASSES)) return { ...summaryOf(runs, positions, measured), measured, passes, settled };
    measured = measure(await play(sampled(days).map((day) => workloadOf(runs[0], positions, day))));
    if (measured.errors.length) throw new Error(`the runner simulator broke: ${measured.errors[0]}`);
  }
}
