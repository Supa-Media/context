/**
 * How much room a computer kept only for its owner's bots has, counted by memory and by task, never by bot (SUPA-367,
 * docs/decisions/app-and-console/runners.md, "Room on a server"). Pure.
 *
 * Each run is kept with the most memory it may use: 2 GB for a turn or light work, 6 GB for heavy work or for a run that
 * doesn't say. What is left is worked out from those, not from what is free at the moment, because work that has just
 * started has not used its share yet. When less than that is really free, the lower number holds.
 *
 * Quick turns have room of their own, one for every 16 GB up to eight, that other work never takes. So a server that is
 * full of long work still answers. A person's other computers keep their slots.
 */

import nodeRunner from "../../../../packages/shared/src/texContract/nodeRunner.cjs";

const { WEIGHT_MB } = nodeRunner;
const GB = 1024;
const SYSTEM_MB = 8 * GB;
const TURN_EVERY_MB = 16 * GB;
const MOST_TURNS = 8;

/**
 * Whether the runner there was paired by its own system service. Written once, as it is paired, and never by a
 * hello or a setting. Bots, turns, helpers and logins go nowhere else.
 */
export const pairedByService = (machine) => machine?.service === true;

/** Whether every run there has a box of its own, kept to its size: a server (server-boxes.md), never somebody's laptop. */
export const boxesRuns = (machine) => pairedByService(machine) && machine.facts?.sizedRuns === true && machine.facts.environments === true;

/** Whether a server is kept for every bot of its workspace: its owner said both, and each run there has its own box. */
export const keptForAll = (machine) => boxesRuns(machine) && machine.dedicated === true && machine.bots === "workspace";

/**
 * Whether a computer is kept for bots and `ownerId`'s are among them: that same person's, lent to nobody; or a server
 * kept for the whole workspace's. The mark is its owner's, from this row alone. What a runner says of its boxes can only
 * take the second away.
 */
export const dedicatedTo = (machine, ownerId) => keptForAll(machine) || (pairedByService(machine) && machine.dedicated === true && machine.bots === "mine" && machine.ownerId === ownerId);

/**
 * Whether these settings may be kept for bots: its owner's own, or every bot here on a server that gives each run a box.
 * The second is said for the whole workspace, never carried over from a yes that was for the owner's own.
 */
export const mayKeep = (given, base) => {
  const bots = given.bots ?? base.bots;
  if (bots !== "workspace") return bots === "mine";
  return boxesRuns(base) && (given.dedicated === true || base.bots === "workspace");
};

/** Whether a bot of `ownerId`'s works there as the owner's own do: theirs, or any on a server kept for all of them. */
export const worksAsOwn = (machine, ownerId) => machine?.ownerId === ownerId || keptForAll(machine);

/**
 * What a computer's row says of being kept. `kept` only while it is lent to nobody else: lending it to a chat or to every
 * bot turns it off, and it stays off until its owner says it again (a server may be kept for every bot). `loginEnvironment` is the one environment whose bots run there, from its first
 * login run (`machines.js` `start`); it goes with the mark, and is never a setting.
 */
export const keptOf = ({ loginEnvironment }, kept) => (kept ? { dedicated: true, ...(typeof loginEnvironment === "string" ? { loginEnvironment } : {}) } : {});

/** Whether room there is counted by memory: only on one kept for bots, and its memory is known. */
export const countedByMemory = (machine) => dedicatedTo(machine, machine?.ownerId) && Number.isSafeInteger(machine.facts?.memoryMb) && machine.facts.memoryMb > 0;

/** The most memory a run may use: a turn is always light, and one that doesn't say is heavy. */
export const memoryOf = ({ kind, weight } = {}) => (kind === "turn" || weight === "light" ? WEIGHT_MB.light : WEIGHT_MB.heavy);

/** `{ turns, threads }`: the memory left for a quick turn, and for any other work; null when it isn't counted there. */
export function memoryRoom(machine, live) {
  if (!countedByMemory(machine)) return null;
  // The system keeps some of its memory to itself, so a 64 GB computer reports a little less.
  const total = Math.ceil(machine.facts.memoryMb / (4 * GB)) * 4 * GB;
  const used = (runs) => runs.reduce((sum, run) => sum + (run.memoryMb ?? memoryOf(run)), 0);
  const counted = total - Math.min(SYSTEM_MB, total / 4) - used(live);
  const measured = machine.status?.freeMemoryMb;
  const free = Math.max(0, Number.isSafeInteger(measured) ? Math.min(counted, measured) : counted);
  const forTurns = Math.min(MOST_TURNS, Math.floor(total / TURN_EVERY_MB)) * WEIGHT_MB.light;
  const threads = Math.max(0, free - Math.max(0, forTurns - used(live.filter(({ kind }) => kind === "turn"))));
  // One too small for heavy work beside anything else still takes one while it does nothing.
  return live.length > 0 ? { turns: free, threads } : { turns: Math.max(free, WEIGHT_MB.light), threads: Math.max(threads, WEIGHT_MB.heavy) };
}

/** Whether `ask` fits there now; true where room isn't counted by memory. */
export function fitsMemory(machine, live, ask) {
  const room = memoryRoom(machine, live);
  return room === null || memoryOf(ask) <= (ask.kind === "turn" ? room.turns : room.threads);
}

/** Whether memory alone holds it: its runner keeps each run to its size. Any other has its slots too. */
export const heldByMemoryAlone = (machine) => countedByMemory(machine) && machine.facts.sizedRuns === true;
