/**
 * What a finished project costs, by size (`pnpm sim --real --project-cost`; asked for by Dev, 2026-12-27). Each project is a
 * chain of asks from its plan to its closing, given one after another while every other ask of a busy fleet comes too.
 * The bots do them with the code under test, and `Ledger` puts each model answer on the project it was for.
 *
 * A helper's answers go on the ask it works on. A main chat's turn is shared evenly by the asks it was given and the
 * helpers it settled. What is on no project is told apart as shared, and so is what went on projects that did not finish.
 */
import { seeded } from "./clock.mjs";
import { REAL, askOf, realDay } from "./load.mjs";
import { REQUEST_SECONDS, addUsage, deepseekUsd, noUsage, totalOf } from "./tokens.mjs";

/**
 * Counted from a real organization's projects opened and finished between Dec 23, 8 PM and Dec 27, 6 PM ET, 2026: 51 of
 * the 74, the other 23 held back to test on. A project's size is how many pull requests it merged, because nearly every
 * one was labelled large. Only its helpers' answers could be counted, not its main chats'.
 */
export const PROJECTS = Object.freeze({
  sizes: Object.freeze({
    S: Object.freeze({ name: "Small (0 or 1 pull request)", share: 0.7, answers: Object.freeze([80, 210, 530, 950, 2260]) }),
    M: Object.freeze({ name: "Medium (2 or 3)", share: 0.18, answers: Object.freeze([230, 450, 680, 840, 3110]) }),
    L: Object.freeze({ name: "Large (4 or more)", share: 0.12, answers: Object.freeze([300, 800, 1810, 2290, 2840]) }),
  }),
  // How the answers fall over the kinds of work, plan first and close last.
  stages: Object.freeze({ plan: 0.17, build: 0.14, review: 0.45, status: 0.02, other: 0.08, close: 0.14 }),
  // Of helpers' answers: on projects opened and finished in those days, and, on Dec 27, on any project at all.
  finished: 0.21,
  tied: 0.91,
  // Assumed: a project's work, done at once in part, fills this much of the day. Real projects take 20 hours in the middle
  // case, most of it waiting, which costs no tokens.
  fills: 0.15,
});
/** The held-back projects and the ones above, for the report: helpers' answers in one, the middle case and the average. */
export const REAL_PROJECTS = Object.freeze({ counted: Object.freeze({ projects: 51, middle: 595, average: 1004 }), heldBack: Object.freeze({ projects: 23, middle: 770, average: 965 }) });

const GOLDEN = (Math.sqrt(5) - 1) / 2;

/** The value at `share` of a spread told by its 10, 25, 50, 75 and 90% points. The ends are guessed: half of the first, and a third over the last. */
export function atShare(points, share) {
  const [at, values] = [[0, 0.1, 0.25, 0.5, 0.75, 0.9, 1], [points[0] / 2, ...points, points.at(-1) * 1.33]];
  const i = Math.min(at.length - 2, at.findLastIndex((each) => each <= share));
  return values[i] + ((share - at[i]) / (at[i + 1] - at[i])) * (values[i + 1] - values[i]);
}

/** The asks of one project of `answers`, in order, each `{ stage, size, minutes, requests }`. They add up to it. */
export function chainOf(random, answers) {
  const asks = Object.entries(PROJECTS.stages).flatMap(([stage, share]) => {
    const list = [];
    for (let left = Math.round(answers * share); left > 0; left -= list.at(-1).requests) list.push({ ...askOf(random, left), stage });
    return list;
  });
  const rank = ({ stage }) => ({ plan: 0, close: 2 }[stage] ?? 1);
  return asks.map((ask) => ({ ask, order: rank(ask) + random.between(0, 0.99) * (rank(ask) === 1 ? 1 : 0) })).sort((a, b) => a.order - b.order).map(({ ask }) => ask);
}

/** A day at the real pace whose asks are partly projects from start to finish. The number of answers stays the real one. */
export function projectDay(code, { seed, hours, load = 1, ...options }) {
  const random = seeded(seed * 15_485_863 + 11);
  const answers = (REAL.made.helperRequests / REAL.hours) * hours * load * PROJECTS.finished;
  const { sizes } = PROJECTS;
  const usual = Object.values(sizes).reduce((sum, { share, answers: points }) => sum + share * Array.from({ length: 100 }, (_, i) => atShare(points, (i + 0.5) / 100)).reduce((all, each) => all + each / 100, 0), 0);
  // Spread evenly over days in a row, so a few of them together have each size as often as it comes, and long and short alike.
  const even = (order) => (seed * GOLDEN + order * Math.SQRT2) % 1;
  const projects = Object.entries(sizes).flatMap(([size, { share, answers: points }], order) => {
    const count = Math.floor((answers / usual) * share + even(order));
    return Array.from({ length: count }, (_, i) => ({ size, answers: atShare(points, (i + even(order + 3)) / count) }));
  }).map((project, i) => ({ ...project, name: `made-up-${i + 1}` }));
  const { world, minutes } = realDay(code, { seed, hours, load: load * (1 - PROJECTS.finished), tied: PROJECTS.tied, ...options });
  const bots = world.hosts.map(({ bot }) => bot);
  for (const project of projects) {
    const builder = random.pick(bots).mail;
    const left = chainOf(random, project.answers);
    const asked = left.reduce((sum, { requests }) => sum + requests, 0);
    project.work = 0;
    const together = Math.max(1, Math.ceil((project.answers * REQUEST_SECONDS) / (hours * 3600 * PROJECTS.fills)));
    let open = 0;
    const next = () => {
      const ask = left.shift();
      if (!ask) { if (open === 0) project.finishedAt ??= world.clock.now; return; }
      open += 1;
      const other = random.pick(bots.filter((each) => each.mail !== builder)).mail;
      const [from, to] = ask.stage === "review" ? [builder, other] : [other, builder];
      const thread = world.context.send({ from, to, kind: "work", related: true, project: project.name, ...ask });
      const look = () => world.clock.after(60_000, () => {
        if (thread.open) return look();
        open -= 1;
        project.work += (project.answers * ask.requests) / asked;
        return next();
      });
      look();
    };
    // In the first half, so all but the longest have time to finish.
    world.clock.at(world.start + random.between(0, hours * 30) * 60_000, () => { for (let i = 0; i < together; i += 1) next(); });
  }
  world.projects = projects;
  return { world, minutes };
}

/** Tokens by project and stage. What is never put on one stays in the meter's own total, which is how the rest is known. */
export class Ledger {
  /** By project, and in it by `stage kind`, what was used. */
  placed = new Map();

  /** Puts `use` on `threads`, evenly; one of no project keeps its share out. */
  place(kind, use, threads) {
    for (const thread of threads) {
      if (!thread?.project) continue;
      if (!this.placed.has(thread.project)) this.placed.set(thread.project, new Map());
      const [parts, part] = [this.placed.get(thread.project), `${thread.stage ?? "other"} ${kind}`];
      if (!parts.has(part)) parts.set(part, noUsage());
      addUsage(parts.get(part), Object.fromEntries(Object.entries(use).map(([key, value]) => [key, value / threads.length])));
    }
  }
}

/** One day's projects, each with what it used by stage and by kind of conversation, for `scoreOf`: none on a day without
 * whole ones. The last has no size: every project that was open before and stays open. No name is given out. */
export function projectsOf({ projects = [], ledger }) {
  if (projects.length === 0) return [];
  const own = new Set(projects.map(({ name }) => name));
  return [...projects.map(({ name, size, answers: planned, work = 0, finishedAt = null }) => ({ size, planned, work, finished: finishedAt !== null, used: [...(ledger.placed.get(name) ?? [])] })),
    { size: null, finished: false, used: [...ledger.placed].filter(([name]) => !own.has(name)).flatMap(([, parts]) => [...parts]) }];
}

const ascending = (list) => [...list].sort((a, b) => a - b);
const middle = (list) => { const sorted = ascending(list); return sorted.length === 0 ? 0 : (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2; };
const average = (list) => list.reduce((sum, each) => sum + each, 0) / Math.max(1, list.length);
const sumOf = (uses) => uses.reduce((sum, use) => addUsage(sum, use), noUsage());
const priceOf = (use) => deepseekUsd("DeepSeek Flash", use);
const helping = (key) => key.endsWith(" helper");

/** What a project of the real average length would cost, main chats included. It is priced by the `work` that got done, in
 * the answers a real project's helpers took for it, so answers a change makes needless are a saving. */
function usualOf(list) {
  const work = list.reduce((sum, each) => sum + each.work, 0);
  return work === 0 ? null : (list.reduce((sum, { usd }) => sum + usd, 0) / work) * REAL_PROJECTS.counted.average;
}

/** Many days' projects together: by size, by stage, and where the rest of the tokens went. `all` is all that was used. */
export function projectCosts(projects, all) {
  const priced = projects.map(({ size, finished, used, work = 0 }) => {
    const [total, helpers] = [sumOf(used.map(([, use]) => use)), sumOf(used.filter(([key]) => helping(key)).map(([, use]) => use))];
    return { size, finished, used, work, usd: priceOf(total), helperUsd: priceOf(helpers), tokens: totalOf(total), answers: helpers.requests };
  });
  const done = priced.filter(({ finished }) => finished);
  const told = (list) => ({ finished: list.length, usd: middle(list.map((each) => each.usd)), averageUsd: average(list.map((each) => each.usd)), helperUsd: middle(list.map((each) => each.helperUsd)), averageHelperUsd: average(list.map((each) => each.helperUsd)), tokens: middle(list.map((each) => each.tokens)), answers: middle(list.map((each) => each.answers)), averageAnswers: average(list.map((each) => each.answers)) });
  const stages = {};
  for (const [key, use] of done.flatMap((each) => each.used)) addUsage((stages[key.split(" ")[0]] ??= noUsage()), use);
  const whole = priceOf(all);
  const share = (list) => list.reduce((sum, { usd }) => sum + usd, 0) / (whole || 1);
  return {
    sizes: Object.fromEntries(Object.keys(PROJECTS.sizes).map((size) => [size, { started: priced.filter((each) => each.size === size).length, ...told(done.filter((each) => each.size === size)) }])),
    all: told(done),
    // At one length, so runs in which other projects finished can be compared. The unfinished ones count for what they did.
    usual: usualOf(priced.filter(({ size }) => size !== null)),
    stages: Object.fromEntries(Object.entries(stages).map(([stage, use]) => [stage, priceOf(use) / done.length])),
    share: { finished: share(done), open: share(priced.filter(({ finished }) => !finished)), none: 1 - share(priced) },
  };
}

const dollars = (value) => `$${value.toFixed(2)}`;
const percent = (value) => `${Math.round(value * 100)}%`;

/** The report's lines. `before` is the other side's costs, when there is one. */
export function projectWords({ sizes, all, usual, stages, share }, before) {
  const line = ({ usd, averageUsd, tokens, answers }) => `${dollars(usd)} in the middle case, ${dollars(averageUsd)} on average; ${(tokens / 1e6).toFixed(0)}M tokens and ${Math.round(answers)} helper answers in the middle case`;
  const { counted, heldBack } = REAL_PROJECTS;
  const late = Object.values(sizes).reduce((sum, { started, finished }) => sum + started - finished, 0);
  return ["What a finished project costs at DeepSeek Flash's off-peak prices, its share of the main chats included:",
    ...(usual === null ? [] : [`  To compare runs: ${dollars(usual)} for a project of the real average length, the work of ${counted.average} helper answers${before?.usual ? `  (was ${dollars(before.usual)}, ${Math.round((usual / before.usual - 1) * 100)}%)` : ""}`]),
    ...(late === 0 ? [] : [`  ${late} did not finish in time. Those are mostly the long ones, so the numbers of finished projects below are too low beside a run in which they did`]),
    ...(all.finished === 0 ? ["  None finished."] : [
      `  Any size: ${line(all)}. ${all.finished} finished`,
      ...Object.entries(sizes).map(([size, each]) => `  ${PROJECTS.sizes[size].name}: ${each.finished === 0 ? "none finished" : line(each)}. ${each.finished} of ${each.started} finished`),
      `  Its helpers alone: ${dollars(all.helperUsd)} in the middle case, ${dollars(all.averageHelperUsd)} on average. ${Math.round(all.averageAnswers)} answers on average (the real projects ${counted.average}, and ${heldBack.average} for those kept back to test on)`,
      `  By stage, on average: ${Object.entries(stages).sort(([, a], [, b]) => b - a).map(([name, usd]) => `${name} ${dollars(usd)}`).join(", ")}`]),
    `  Of all the money: ${percent(share.finished)} on projects that finished, ${percent(share.open)} on ones still open, ${percent(share.none)} on no project`];
}
