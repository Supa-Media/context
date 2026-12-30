/**
 * The policy simulator (`apps/mcp/src/organization/orgSim`) and the runner simulator, joined (asked for by Dev,
 * 2026-12-23: "changes in policy affect how many asks / mail messages affect projects finished and the quality").
 *
 * Each knows half. The policy simulator runs projects through the real approval code and says who is asked what and
 * when, but assumes how fast bots answer and build. The runner simulator measures exactly that, but makes up its work.
 * So they take turns: the first one's mail and builds become a few of the second one's days, the times measured there
 * replace the first one's assumptions, and it runs again, until the number of finished projects settles.
 *
 * Nothing in orgSim is changed: this calls it with its own options.
 */
import { demand } from "../../../apps/mcp/src/organization/orgSim/calibrate.js";
import { HOUR, MAX_ASKS, SCOPE_FACTOR, rng, sampleLatency, simulate } from "../../../apps/mcp/src/organization/orgSim/engine.js";
import { luckOf, seeded } from "./clock.mjs";
import { asPractised } from "./closing.mjs";
import { Closeness, messagesOf, personOf } from "./contact.mjs";
import { AREAS, ASSUMED, BOTS, BUILDER_SEAT, CLOSENESS, MEASURED, ORGANIZATION, PRACTICE, SPECIALISTS, TIMED, groundedAt, reworkOf, votersOf } from "./org.mjs";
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
function inputFor({ seed, change, measured = null, rates = {}, patience = 1, grounding = {} }) {
  const days = WARM_DAYS + SPAN_DAYS;
  const { personReleases, openedPerDay, ...organization } = { ...ORGANIZATION, ...ASSUMED, ...MEASURED, ...rates };
  const input = change ? change({ ...organization, personReleases }) : { ...organization, personReleases };
  const { positions, links, policies, checkIn, practice } = input;
  const seats = Object.fromEntries(positions.map(({ id }) => [id, input.grounding ?? grounding[id]]));
  const asks = demand({ seed, start: START, hours: days * 24, perDay: openedPerDay, areas: Object.fromEntries(AREAS.map((area) => [area, 1])), customerFacing: input.personReleases });
  return {
    positions, links, policies, asks, checkIn, patience, grounding: seats, practice: { ...PRACTICE, ...practice, ...rates.practice },
    calibration: { ...Object.fromEntries(PEOPLE.map((actor) => [actor, { ...PERSON, perDay: PERSON.perDay / patience }])), ...measured?.seats },
    options: {
      seed, start: START, hours: days * 24, builder: BUILDER_SEAT, dropRate: MEASURED.setAsideShare,
      // The runner's days already hold every wait for a free helper and every second try, so neither is added again here.
      ...(measured ? { build: measured.build, builderSlots: asks.length, killRate: 0 } : {}),
    },
  };
}

/** When a person who is asked at `at` has answered: their own time, counted only while they are awake (8 AM to 11 PM). */
function personAnswers(random, at) {
  let need = sampleLatency(random, PERSON);
  let now = at;
  while (need > 0) {
    const hour = ((now - START) / HOUR) % 24;
    if (hour >= 8 && hour < 23) need -= 5 * 60_000;
    now += 5 * 60_000;
  }
  return now;
}

/**
 * The check-ins a policy asks for, made before the policy simulator runs, since it has no such step. One before a
 * project holds that project until the person has answered; a regular one holds nothing. Either way it is one more ask
 * to a person, and the answer brings the seat close again.
 */
function checkedIn(input, contacts) {
  const { positions, asks, checkIn, options } = input;
  if (!checkIn) return { input, contacts, events: [], openedAt: new Map() };
  const random = rng(options.seed ^ 0x51f15e);
  const [found, events, waiting, openedAt] = [new Closeness(contacts), [], new Map(), new Map()];
  const added = [];
  const ask = (seat, at, why) => {
    const person = personOf(positions, seat);
    events.push({ at, type: "mail", to: person.id, text: `Check-in from ${seat}${why}` });
    const answered = personAnswers(random, at);
    const contact = { at: answered, seat, person: person.id };
    found.add(contact);
    added.push(contact);
    return answered;
  };
  if (checkIn.everyDays) for (let day = 0; day < options.hours / 24; day += checkIn.everyDays) for (const seat of SPECIALISTS) ask(seat, START + day * DAY + 9 * HOUR, "");
  const held = !checkIn.before ? asks : asks.map((each) => {
    let at = each.at;
    for (const seat of votersOf(each.area)) {
      // A seat already waiting for its person's answer asks once, and every project it votes on waits for that one.
      if ((waiting.get(seat) ?? 0) <= each.at && found.at(seat, each.at).factor < CLOSENESS.drifted) waiting.set(seat, ask(seat, each.at, ` for ${each.id}`));
      at = Math.max(at, waiting.get(seat) ?? 0);
    }
    openedAt.set(each.id, each.at);
    return { ...each, at };
  });
  // What a person answers here they do not answer elsewhere.
  const perDay = Math.max(1, (PERSON.perDay - (events.length * 24) / options.hours / PEOPLE.length) / input.patience);
  const calibration = { ...input.calibration, ...Object.fromEntries(PEOPLE.map((actor) => [actor, { ...input.calibration[actor], perDay }])) };
  return { input: { ...input, asks: held, calibration }, contacts: [...contacts, ...added], events, openedAt };
}

/**
 * The pull requests a project takes. The usual count was measured with the builder's work as it is, rework included, so
 * only a builder better or worse grounded than today's (`before`) changes it.
 */
function pullsOf(name, scope, before, after) {
  const pulls = (ASSUMED.pulls[scope] * reworkOf(groundedAt(after))) / reworkOf(groundedAt(before));
  return Math.max(1, Math.floor(pulls) + (luckOf(`${name} rework`).next() < pulls % 1 ? 1 : 0));
}

/**
 * One seed's months: the policy simulator's projects and events, and every message from a person to a seat
 * (`contacts`). The simulator takes `MAX_ASKS` projects a run, so more than that are split into streams run beside
 * each other and put together again. Bots' and builders' queues are already in the measured times, so the one queue
 * the streams would share is a person's: each stream gets its share of what a person answers a day.
 */
export function monthOf({ alter = (input) => input, seed, ...options }) {
  const perDay = options.rates?.openedPerDay ?? MEASURED.openedPerDay;
  const streams = Math.ceil((perDay * (WARM_DAYS + SPAN_DAYS)) / MAX_ASKS);
  const rates = { ...options.rates, openedPerDay: perDay / streams };
  const messages = messagesOf({ seed, start: START, days: WARM_DAYS + SPAN_DAYS, positions: ORGANIZATION.positions });
  const runs = Array.from({ length: streams }, (_, i) => {
    const made = checkedIn(alter(inputFor({ ...options, rates, patience: streams, seed: seed + i * 1000 })), messages);
    const simulated = simulate(made.input);
    const builder = made.input.grounding[BUILDER_SEAT];
    const projects = simulated.projects.map((project) => ({ ...project, pulls: pullsOf(`${simulated.seed} ${project.id}`, project.scope, options.grounding?.[BUILDER_SEAT], builder) }));
    const run = asPractised({ ...simulated, projects }, made.input.practice);
    const name = (text) => (streams === 1 ? text : text.replace(/\bp(\d+)\b/g, (_name, number) => `p${Number(number) + i * 1000}`));
    return {
      projects: run.projects.map((project) => ({ ...project, id: name(project.id), arriveAt: made.openedAt.get(project.id) ?? project.arriveAt })),
      events: [...run.events, ...made.events].map((event) => ({ ...event, ...(event.project && { project: name(event.project) }), ...(event.text && { text: name(event.text) }) })),
      added: made.contacts.slice(messages.length), grounding: made.input.grounding,
    };
  });
  const inOrder = (list) => list.sort((a, b) => a.at - b.at);
  return { seed, messages, grounding: runs[0].grounding, projects: runs.flatMap((run) => run.projects), events: inOrder(runs.flatMap((run) => run.events)), contacts: inOrder([...messages, ...runs.flatMap((run) => run.added)]) };
}

/** Day `index` (counted from the start) of a policy run, as the work one runner day is given. */
export function workloadOf(result, positions, index) {
  const from = START + index * DAY;
  const mails = new Map(positions.filter((each) => each.kind === "bot").map((each) => [each.id, each.actor]));
  const projects = new Map(result.projects.map((project) => [project.id, project]));
  const today = result.events.filter((event) => event.at >= from && event.at < from + DAY);
  const random = seeded(result.seed * 31 + index);
  const others = Array.from({ length: MEASURED.otherPullsPerDay }, () => ({ at: random.whole(0, DAY - 1) }));
  const actors = new Map(positions.map((each) => [each.id, each.actor]));
  // People write to a bot by its seat; a check-in's answer is one more message to it.
  const messages = result.contacts.filter(({ at }) => at >= from && at < from + DAY).map(({ at, seat, person }) => ({ at: at - from, from: `@${actors.get(person)}`, to: actors.get(seat) }));
  return {
    seed: result.seed * 100 + index, start: from,
    mail: today.filter((event) => event.type === "mail" && mails.has(event.to)).map((event) => ({ at: event.at - from, from: mails.get(BUILDER_SEAT), to: mails.get(event.to) })),
    builds: today.filter((event) => event.type === "build").map((event) => ({ at: event.at - from, id: event.project, scope: projects.get(event.project).scope, pulls: projects.get(event.project).pulls })),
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

/** Each specialist seat's closeness and how long ago it heard from a person, looked at every noon counted. */
export function seatsOf(runs) {
  const found = runs.map((run) => new Closeness(run.contacts));
  const noons = Array.from({ length: SPAN_DAYS }, (_, i) => START + (WARM_DAYS + i) * DAY + 12 * HOUR);
  return Object.fromEntries(SPECIALISTS.map((seat) => {
    const looks = found.flatMap((closeness) => noons.map((noon) => ({ noon, ...closeness.at(seat, noon) })));
    const heard = looks.filter((each) => each.heardAt !== null);
    return [seat, { factor: mean(looks.map((each) => each.factor)), daysSince: heard.length ? mean(heard.map((each) => (each.noon - each.heardAt) / DAY)) : null }];
  }).sort((a, b) => b[1].factor - a[1].factor));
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
    pulls: (run, from, to) => finished(run, from, to).reduce((sum, project) => sum + project.pulls, 0) + (MEASURED.otherPullsPerDay * measured.pullsShare * (to - from)) / DAY,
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
  const changes = reviews.flatMap((each) => [...each.specialists.values()].filter((comment) => comment.changed));
  const stages = runs.map((run) => {
    const late = run.projects.filter((project) => within(project.arriveAt, from, to - 5 * DAY));
    return { opened: late.length, finished: late.filter((project) => project.shippedAt !== null).length, dropped: late.filter((project) => project.stuck?.why === "dropped").length };
  });
  const sum = (key) => stages.reduce((total, each) => total + each[key], 0);
  return {
    spans,
    ...hoursOf(runs.flatMap(counted)),
    finishedShare: sum("finished") / Math.max(1, sum("opened")),
    quality: {
      mean: mean(scores), low: quantile(scores, 0.1), high: quantile(scores, 0.9), personShare: mean(reviews.map((each) => (each.people.size > 0 ? 1 : 0))),
      specialists: mean(reviews.map((each) => each.specialists.size)), changed: changes.length / Math.max(1, reviews.length), closeness: mean(changes.map((each) => each.factor)),
    },
    seats: seatsOf(runs),
    grounding: runs[0].grounding,
    timed: timedOf(runs),
  };
}

const seedsOf = (options) => Array.from({ length: SEEDS }, (_, i) => monthOf({ ...options, seed: (options.seed ?? 1) + i }));
const counted = (run) => run.projects.filter((project) => project.shippedAt !== null && project.shippedAt >= START + WARM_DAYS * DAY);
const took = (project) => (project.shippedAt - project.arriveAt) / HOUR;
/** How long projects took from start to finish, and where that time went, on average. */
const hoursOf = (projects) => ({
  medianHours: quantile(ascending(projects.map(took)), 0.5), meanHours: mean(projects.map(took)),
  stages: Object.fromEntries(["building", "approving", "deploying", "closing"].map((stage) => [stage, mean(projects.map((project) => project.hours[stage]))])),
});

const NO_WAIT = Object.freeze({ medianHours: 0.001, p90Hours: 0.002 });

/**
 * What each kind of waiting costs: the same months with one of them taken away, as projects finished in a month and
 * the average hours from start to finish, timed as the real ones were (`timedOf`). It needs only the policy side, so it is quick; a faster runner can win at
 * most what `bots` says.
 */
export function limitsOf({ seed = 1, change = null, rates, grounding, measured }) {
  const instant = { medianMs: 1000, p90Ms: 1100, perDay: 100_000 };
  const measuredFast = { ...measured, seats: Object.fromEntries(BOTS.map(({ mail }) => [mail, instant])), build: { medianHours: 0.05, p90Hours: 0.06 } };
  const without = (options) => {
    const runs = seedsOf({ seed, change, measured, rates, grounding, ...options });
    return { finished: mean(runs.map((run) => counted(run).length)), hours: timedOf(runs).average };
  };
  return {
    now: without({}),
    bots: without({ measured: measuredFast }),
    people: without({ alter: (input) => ({ ...input, calibration: { ...input.calibration, ...Object.fromEntries(PEOPLE.map((actor) => [actor, instant])) }, options: { ...input.options, awake: [0, 24] } }) }),
    pulls: without({ rates: { ...rates, practice: { betweenPulls: NO_WAIT } } }),
    closing: without({ rates: { ...rates, practice: { closeWithinHours: 0.01 } } }),
    setAside: without({ alter: (input) => ({ ...input, options: { ...input.options, dropRate: 0 } }) }),
    started: without({ rates: { ...rates, openedPerDay: 1.25 * (rates?.openedPerDay ?? MEASURED.openedPerDay) } }),
  };
}

/** What the timing of the real projects would show here: only those both started and finished in its few days. */
export function timedOf(runs) {
  const spans = runs.flatMap((run) => Array.from({ length: Math.floor(SPAN_DAYS / TIMED.days) }, (_, i) => {
    const open = START + (WARM_DAYS + i * TIMED.days) * DAY;
    const close = open + TIMED.days * DAY;
    return run.projects.filter((project) => project.arriveAt >= open && project.shippedAt !== null && project.shippedAt < close);
  })).flat();
  const { medianHours, meanHours, stages } = hoursOf(spans);
  const after = ascending(spans.map((project) => (project.shippedAt - project.mergedAt) / HOUR));
  return { average: meanHours, median: medianHours, ...stages, after: { average: mean(after), median: quantile(after, 0.5), overDay: after.filter((hours) => hours > 24).length / after.length } };
}

/** The waits of `PRACTICE` that make `timedOf` look most like `TIMED`, best first. They barely touch each other. */
export function fitPractice({ measured }) {
  const waits = (medians, spreads) => medians.flatMap((medianHours) => spreads.map((spread) => ({ medianHours, p90Hours: medianHours * spread })));
  const off = (found, target) => ((found - target) / target) ** 2;
  const best = (name, grid, error) => {
    const tried = grid.map((each) => {
      const found = timedOf(seedsOf({ measured, rates: { practice: { ...fitted, [name]: each } } }));
      return { each, error: error(found) };
    });
    fitted[name] = tried.sort((a, b) => a.error - b.error)[0].each;
  };
  const fitted = { closeWithinHours: null }; // the timed projects closed before the 2-hour rule
  best("betweenPulls", waits([1.5, 2, 2.5, 3, 3.5, 4, 5], [5]), (found) => off(found.building, TIMED.building));
  best("asksLate", waits([0.6, 0.8, 1, 1.2, 1.5, 1.8, 2.2], [5]), (found) => off(found.approving, TIMED.approving));
  best("closing", waits([3, 4, 5, 6, 7], [4, 6, 8, 11]), ({ after }) => off(after.average, TIMED.after.average) + off(after.median, TIMED.after.median) + off(after.overDay, TIMED.after.overDay));
  return { fitted, timed: timedOf(seedsOf({ measured, rates: { practice: fitted } })) };
}

/** The days of the month played in full: spread over it, weekdays and weekends alike. */
export const sampled = (count) => Array.from({ length: count }, (_, i) => WARM_DAYS + Math.floor(((i + 0.5) * SPAN_DAYS) / count));

/**
 * Takes turns until they agree. `play(workloads)` answers one `playWorkday` result per workload, so the caller decides
 * how the days are shared out over processors.
 */
export async function joined({ seed = 1, change = null, rates, grounding, days = 4, play }) {
  let measured = null;
  const passes = [];
  for (;;) {
    const { positions } = change ? change(ORGANIZATION) : ORGANIZATION;
    const runs = seedsOf({ seed, change, measured, rates, grounding });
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
