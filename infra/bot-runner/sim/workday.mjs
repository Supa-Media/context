/**
 * One day of the real runner code on work that came from somewhere else: the policy simulator's mail and builds for
 * that day (`join.mjs`), instead of `days.mjs`'s random ones. It answers what the policy simulator can only assume:
 * how long each bot takes to answer, how long a project's build takes, and what the day cost.
 */
import { seeded } from "./clock.mjs";
import { TROUBLE, pieceOfWork } from "./days.mjs";
import { countsOf } from "./money.mjs";
import { ASSUMED, BOTS, BUILDERS } from "./org.mjs";
import { World } from "./world.mjs";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LEAD = BOTS[0].mail;
/** The day runs on this long with no new work, so what began late has a chance to end. */
export const TAIL_HOURS = 8;

/**
 * `mail`: `[{at, to, from}]` between bots; `builds`: `[{at, id, pulls}]`; `others`: `[{at}]`, pull requests of no
 * finished project; `messages`: `[{at, to, from}]` from people. All `at` are ms after the day began.
 */
export async function playWorkday(code, { seed, start, mail, builds, others, messages, switches, cardFields, trouble = true }) {
  const world = new World(code, { seed, start, bots: BOTS, switches, cardFields });
  const { clock, context } = world;
  const random = seeded(seed * 104_729 + 7);
  const at = (ms, work) => clock.at(start + ms, work);
  const asks = [];
  for (const { at: ms, to, from } of mail) at(ms, () => asks.push(context.send({ from: from === to ? LEAD : from, to, kind: "question" })));
  for (const { at: ms, to, from } of messages) at(ms, () => context.send({ from, to, kind: "message" }));

  let turn = 0;
  const pulls = [];
  const pull = (project) => {
    const to = BUILDERS[(turn += 1) % BUILDERS.length];
    const thread = context.send({ from: LEAD, to, kind: "work", project, ...pieceOfWork(random) });
    pulls.push(thread);
    return thread;
  };
  for (const { at: ms } of others) at(ms, () => pull(null));
  const built = builds.map(({ at: ms, id, scope, pulls: count }) => {
    const build = { id, scope, at: start + ms, left: count, open: [], endedAt: null };
    // A few pull requests at a time: the next is handed out when one is done, looked at once a minute.
    const look = () => {
      build.open = build.open.filter((thread) => thread.open);
      while (build.left > 0 && build.open.length < ASSUMED.together) {
        build.open.push(pull(id));
        build.left -= 1;
      }
      if (build.open.length === 0) build.endedAt = clock.now;
      else clock.after(MINUTE, look);
    };
    at(ms, look);
    return build;
  });
  if (trouble) for (const kind of TROUBLE) world.fault(random.whole(10, 22 * 60), kind, random.pick(BOTS).mail, random.whole(...({ outage: [1, 4], limit: [60, 120] }[kind] ?? [10, 30])));
  await world.run((24 + TAIL_HOURS) * 60);

  const now = clock.now;
  const counts = countsOf(world);
  const exits = world.logs.filter((line) => line.event === "run_result");
  return {
    // One still open is counted as having waited until the end, so a stuck day never looks quick.
    answers: asks.map((thread) => ({ to: thread.to, waitMs: (thread.answeredAt ?? now) - thread.sentAt, answered: !thread.open })),
    builds: built.map((build) => ({ scope: build.scope, hours: ((build.endedAt ?? now) - build.at) / HOUR, finished: build.endedAt !== null })),
    pulls: pulls.length, pullsMerged: pulls.filter((thread) => !thread.open).length,
    runs: exits.length, runsKilled: exits.filter((line) => line.exit !== 0).length,
    tokenUsd: Object.values(counts.usd).reduce((sum, each) => sum + each, 0), boxUsd: counts.boxUsd, boxHours: counts.boxHours,
    errors: world.errors,
  };
}
