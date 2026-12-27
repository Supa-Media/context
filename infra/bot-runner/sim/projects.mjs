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
import { addUsage, deepseekUsd, noUsage, totalOf } from "./tokens.mjs";

/** STAND-INS, not measured: they are replaced by the counts of real projects before this is used for a decision. */
export const CHAINS = Object.freeze({
  measured: false,
  startedPerDay: 8,
  share: Object.freeze({ S: 0.4, M: 0.4, L: 0.2 }),
  pulls: Object.freeze({ S: 1, M: 3, L: 8 }),
  // Asks before the first pull request, for each one, and after the last.
  before: Object.freeze(["plan", "approval"]),
  each: Object.freeze(["build", "review", "review", "merge"]),
  after: Object.freeze(["close"]),
  // Minutes from one ask's answer to the next ask.
  wait: 5,
});

/** The asks of one project of `size`, in order, as their stages. */
export const stagesOf = (size, chains = CHAINS) => [...chains.before, ...Array.from({ length: chains.pulls[size] }, () => chains.each).flat(), ...chains.after];

/** A day at the real pace whose asks are partly projects from start to finish. The number of asks stays the real one. */
export function projectDay(code, { seed, hours, load = 1, chains = CHAINS, ...options }) {
  const random = seeded(seed * 15_485_863 + 11);
  const count = Math.max(1, Math.round((chains.startedPerDay * load * hours) / 24));
  const sizes = Object.entries(chains.share).flatMap(([size, share]) => Array.from({ length: Math.round(share * 100) }, () => size));
  // Evenly over the sizes, so a short day has some of each.
  const projects = Array.from({ length: count }, (_, i) => ({ name: `made-up-${i + 1}`, size: sizes[Math.floor(((i + 0.5) / count) * sizes.length)], startedAt: random.between(0, hours * 60) }));
  const asked = projects.reduce((sum, { size }) => sum + stagesOf(size, chains).length, 0);
  const others = Math.max(0, 1 - asked / ((REAL.asks * load * hours) / REAL.hours));
  const { world, minutes } = realDay(code, { seed, hours, load: load * others, ...options });
  const bots = world.hosts.map(({ bot }) => bot);
  for (const project of projects) {
    const builder = random.pick(bots).mail;
    const left = stagesOf(project.size, chains);
    const next = () => {
      const stage = left.shift();
      if (!stage) { project.finishedAt = world.clock.now; return; }
      const other = random.pick(bots.filter((each) => each.mail !== builder)).mail;
      const [from, to] = stage === "review" || stage === "approval" ? [builder, other] : [other, builder];
      const thread = world.context.send({ ...askOf(random, { from, to }), related: true, project: project.name, stage });
      const look = () => world.clock.after(60_000, () => (thread.open ? look() : world.clock.after(chains.wait * 60_000, next)));
      look();
    };
    world.clock.at(world.start + project.startedAt * 60_000, next);
  }
  world.projects = projects;
  return { world, minutes };
}

/** Tokens by project and stage. What is never put on one stays in the meter's own total, which is how the rest is known. */
export class Ledger {
  /** `project stage kind`, to what it used. */
  placed = new Map();

  /** Puts `use` on `threads`, evenly; one of no project keeps its share out. */
  place(kind, use, threads) {
    for (const thread of threads) {
      if (!thread?.project || !thread.stage) continue;
      const name = `${thread.project} ${thread.stage} ${kind}`;
      if (!this.placed.has(name)) this.placed.set(name, noUsage());
      addUsage(this.placed.get(name), Object.fromEntries(Object.entries(use).map(([key, value]) => [key, value / threads.length])));
    }
  }
}

/** One day's projects, each with what it used by stage and by kind of conversation, for `scoreOf`. */
export const projectsOf = (world) => (world.projects ?? []).map(({ name, size, finishedAt = null }) => ({
  size, finished: finishedAt !== null,
  used: [...world.ledger.placed].filter(([key]) => key.startsWith(`${name} `)).map(([key, use]) => [key.split(" ").slice(1).join(" "), use]),
}));

const middle = (list) => { const sorted = [...list].sort((a, b) => a - b); return sorted.length === 0 ? 0 : (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2; };
const sumOf = (uses) => uses.reduce((sum, use) => addUsage(sum, use), noUsage());
const FLASH = "DeepSeek Flash";

/** Many days' projects together: by size, by stage, and where the rest of the tokens went. `all` is all that was used. */
export function projectCosts(projects, all) {
  const used = projects.map((project) => ({ ...project, total: sumOf(project.used.map(([, use]) => use)) }));
  const done = used.filter(({ finished }) => finished);
  const usd = (list) => list.reduce((sum, { total }) => sum + deepseekUsd(FLASH, total), 0);
  const by = (part) => {
    const parts = {};
    for (const [key, use] of done.flatMap((project) => project.used)) addUsage((parts[key.split(" ")[part]] ??= noUsage()), use);
    return Object.fromEntries(Object.entries(parts).map(([name, use]) => [name, deepseekUsd(FLASH, use) / Math.max(1, done.length)]));
  };
  const whole = deepseekUsd(FLASH, all);
  return {
    sizes: Object.fromEntries(["S", "M", "L"].map((size) => {
      const these = done.filter((project) => project.size === size);
      return [size, { started: used.filter((project) => project.size === size).length, finished: these.length, usd: middle(these.map(({ total }) => deepseekUsd(FLASH, total))), tokens: middle(these.map(({ total }) => totalOf(total))), requests: middle(these.map(({ total }) => total.requests)) }];
    })),
    stages: by(0), kinds: by(1), finished: done.length,
    direct: usd(done) / Math.max(1, done.length), withShared: done.length ? whole / done.length : null,
    share: { finished: usd(done) / whole, unfinished: usd(used.filter(({ finished }) => !finished)) / whole, shared: 1 - usd(used) / whole },
  };
}

const NAMES = { S: "Small", M: "Medium", L: "Large" };
const dollars = (value) => `$${value.toFixed(2)}`;
const percent = (value) => `${Math.round(value * 100)}%`;
const inOrder = (parts) => Object.entries(parts).sort(([, a], [, b]) => b - a).map(([name, usd]) => `${name} ${dollars(usd)}`).join(", ");

/** The report's lines. */
export function projectWords(costs, chains = CHAINS) {
  const { sizes, stages, kinds, share } = costs;
  return ["What a finished project costs at DeepSeek Flash's off-peak prices:",
    ...(chains.measured ? [] : ["  The shape of a project (its asks and how many start) is a stand-in, not measured: compare runs, don't quote these."]),
    ...Object.entries(sizes).map(([size, each]) => `  ${NAMES[size]}: ${each.finished === 0 ? "none finished" : `${dollars(each.usd)}, ${(each.tokens / 1e6).toFixed(1)}M tokens and ${Math.round(each.requests)} requests in the middle case`}, ${each.finished} of ${each.started} finished`),
    ...(costs.finished === 0 ? [] : [`  On average ${dollars(costs.direct)} of its own, and ${dollars(costs.withShared)} with everything the bots used shared over the ${costs.finished} finished`,
      `  By stage: ${inOrder(stages)}`, `  By kind of chat: ${inOrder(kinds)}`]),
    `  Of all the money: ${percent(share.finished)} on projects that finished, ${percent(share.unfinished)} on ones that didn't, ${percent(share.shared)} on no project`];
}
