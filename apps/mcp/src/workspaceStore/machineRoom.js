/**
 * How much room a computer kept only for its owner's bots has, counted by memory and by task, never by bot (SUPA-367,
 * docs/decisions/app-and-console/runners.md, "Room on a server"). Pure.
 *
 * The most memory a run may use is 2 GB for a turn or light work, 6 GB for heavy work or for a run that doesn't say. A
 * runner that says `keepsMb` keeps that much for each run whatever its size, because most use far less than their most;
 * for any other, each run is kept with its most. What is left is worked out from those, not only from what is free at the
 * moment, because work that has just started has not used its share yet. What is really free holds too: heavy work starts
 * only where its whole size is.
 *
 * Long work, which is everything but a turn (`quick`), also has a most by the computer's threads: three for every four. A server ran
 * out of processor long before memory (2026-12-26: 90% busy with 12 long tasks on 16 threads and 15 of 125 GB used).
 *
 * Quick turns have room of their own, one for every 16 GB up to eight, that other work never takes. So a server that is
 * full of long work still answers. A person's other computers keep their slots.
 */

import protocol from "../../../../packages/shared/src/machineProtocol.cjs";
import nodeRunner from "../../../../packages/shared/src/texContract/nodeRunner.cjs";

const { WEIGHT_MB } = nodeRunner;
const GB = 1024;
const SYSTEM_MB = 8 * GB;
const TURN_EVERY_MB = 16 * GB;
const MOST_TURNS = 8;
const LONG_FOR_EACH_THREAD = 3 / 4;

/**
 * Whether the runner there was paired by its own system service. Written once, as it is paired, and never by a
 * hello or a setting. Bots, turns, helpers and logins go nowhere else.
 */
export const pairedByService = (machine) => machine?.service === true;

/** Whether every run there has a box of its own, kept to its size: a server (server-boxes.md), never somebody's laptop. */
export const boxesRuns = (machine) => pairedByService(machine) && machine.facts?.sizedRuns === true && machine.facts.environments === true;

/**
 * Whether one plan near its limit stops the whole computer, as its owner asked. Never a server: it has no login of its
 * own, each run brings its environment's, and Context rests the one login that Claude refused (`http/claudeSignIn.js`).
 * On 2026-12-26 one person's Claude plan at 95% stopped every bot on a server, those on ChatGPT too.
 */
export const pausesWhole = (machine) => machine.limits.pauseNearPlanLimit === true && !boxesRuns(machine);

/** Whether a server is kept for every bot of its workspace: its owner said both, and each run there has its own box. */
export const keptForAll = (machine) => boxesRuns(machine) && machine.dedicated === true && machine.bots === "workspace";

/**
 * Whether a computer is kept for bots and `ownerId`'s are among them: that same person's, lent to nobody; or a server
 * kept for the whole workspace's. The mark is its owner's, from this row alone. What a runner says of its boxes can only
 * take the second away.
 */
export const dedicatedTo = (machine, ownerId) => keptForAll(machine) || (pairedByService(machine) && machine.dedicated === true && machine.bots === "mine" && machine.ownerId === ownerId);

/**
 * Whether an environment's logins may be used there for `ownerId`'s bots: on a computer kept for them that runs Linux.
 * A Mac waits until somebody has tried it on a real one (computer-logins.md, "Who may use one").
 */
export const takesLogins = (machine, ownerId) => dedicatedTo(machine, ownerId) && machine.os === "linux";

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

/**
 * Whether it is a turn, which has room of its own and is never long work: a person's, or a bot's own, which is kept as a
 * helper with the turn it answers (`machines/botHelpers.js`) and may still use as much memory as heavy work.
 */
const quick = ({ kind, turn } = {}) => kind === "turn" || (turn !== undefined && turn !== null);

/** The most memory a run may use: a turn is always light, and one that doesn't say is heavy. */
export const memoryOf = ({ kind, weight } = {}) => (kind === "turn" || weight === "light" ? WEIGHT_MB.light : WEIGHT_MB.heavy);

/** What its runner keeps for each run, or null when that is the most the run may use. */
const keepsOf = ({ facts }) => (facts.sizedRuns === true && Number.isSafeInteger(facts.keepsMb) && facts.keepsMb > 0 ? facts.keepsMb : null);

/** How much more long work its processor has room for beside `live`; never held back where its threads aren't known. */
function longLeft({ facts }, live) {
  if (!Number.isSafeInteger(facts.cores) || facts.cores < 1) return Infinity;
  return Math.max(1, Math.floor(facts.cores * LONG_FOR_EACH_THREAD)) - live.filter((run) => !quick(run)).length;
}

/**
 * The same answer where the runner keeps less than a run's most, by its own rule (`apps/machine-runner/src/boxes/room.rs`):
 * so many runs, and for heavy work its whole size really free beside the system's share. `threads` is still what a run's
 * most is held against, so a thread that fits by that count is shown its 6 GB.
 */
function roomByUse({ total, system, live, measured, keeps, long }) {
  const free = Number.isSafeInteger(measured) ? measured : Infinity;
  const kept = Math.min(MOST_TURNS, Math.floor(total / TURN_EVERY_MB)) * keeps;
  const any = Math.floor((total - system) / keeps) - live.length;
  const others = Math.min(any, long, Math.floor((total - system - kept) / keeps) - live.filter((run) => !quick(run)).length);
  // Room for `runs` more, as a sum a run's most fits in while there is one left.
  const sum = (runs, most) => (runs > 0 ? runs * keeps + Math.max(0, most - keeps) : 0);
  const turns = Math.min(sum(any, WEIGHT_MB.light), free);
  const threads = free >= WEIGHT_MB.heavy + system ? Math.min(sum(others, WEIGHT_MB.heavy), free - system) : others > 0 ? Math.min(turns, WEIGHT_MB.heavy - 1) : 0;
  return live.length > 0 ? { turns, threads } : { turns: Math.max(turns, WEIGHT_MB.light), threads: Math.max(threads, WEIGHT_MB.heavy) };
}

/** `{ turns, threads }`: the memory left for a quick turn, and for any other work; null when it isn't counted there. */
export function memoryRoom(machine, live) {
  if (!countedByMemory(machine)) return null;
  // The system keeps some of its memory to itself, so a 64 GB computer reports a little less.
  const total = Math.ceil(machine.facts.memoryMb / (4 * GB)) * 4 * GB;
  const system = Math.min(SYSTEM_MB, total / 4);
  const measured = machine.status?.freeMemoryMb;
  const long = longLeft(machine, live);
  if (keepsOf(machine) !== null) return roomByUse({ total, system, live, measured, keeps: keepsOf(machine), long });
  const used = (runs) => runs.reduce((sum, run) => sum + (run.memoryMb ?? memoryOf(run)), 0);
  const counted = total - system - used(live);
  const free = Math.max(0, Number.isSafeInteger(measured) ? Math.min(counted, measured) : counted);
  const forTurns = Math.min(MOST_TURNS, Math.floor(total / TURN_EVERY_MB)) * WEIGHT_MB.light;
  const threads = long > 0 ? Math.max(0, free - Math.max(0, forTurns - used(live.filter(quick)))) : 0;
  // One too small for heavy work beside anything else still takes one while it does nothing.
  return live.length > 0 ? { turns: free, threads } : { turns: Math.max(free, WEIGHT_MB.light), threads: Math.max(threads, WEIGHT_MB.heavy) };
}

/** Whether `ask` fits there now; true where room isn't counted by memory. */
export function fitsMemory(machine, live, ask) {
  const room = memoryRoom(machine, live);
  if (room === null) return true;
  return quick(ask) ? Math.min(memoryOf(ask), WEIGHT_MB.light) <= room.turns : memoryOf(ask) <= room.threads;
}

/** What is running there, in counts, for the log of a start it had no room for: long work, turns, and its free memory. */
export function runsThere(machine, live) {
  const turns = live.filter(quick).length;
  return { long: live.length - turns, turns, freeMb: machine.status?.freeMemoryMb ?? null };
}

/** Whether memory alone holds it: its runner keeps each run to its size. Any other has its slots too. */
export const heldByMemoryAlone = (machine) => countedByMemory(machine) && machine.facts.sizedRuns === true;

/**
 * Whether the usual `dayMs` or `weekMs` counts on a machine. Run time adds up over every run at once, so 25 of them would
 * use the usual day in ten minutes: a machine held by its memory alone skips it. A limit its owner set holds.
 */
export const countsTime = (machine, key) => !(heldByMemoryAlone(machine) && machine.limits[key] === protocol.DEFAULT_LIMITS[key]);
