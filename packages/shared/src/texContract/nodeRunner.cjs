/**
 * WHAT EACH RUNNER CAN DO, AND WHICH ONE A THREAD GOES TO (SUPA-367, `docs/decisions/app-and-console/runners.md`).
 *
 * A thread is the memory of one piece of work; a runner is a place its work can run. A thread may be started again on
 * another runner, so each runner says what it can do, each thread says what it needs, and `pickRunner` matches the two.
 *
 * A runner:
 *
 *   id        `worker`, `box`, `environment`, or `computer:<machine id>`
 *   place     `worker` (Tex's own Worker) | `box` (Tex's box, a person's) | `environment` (the bot's own box) | `computer`
 *   computer  the machine's id, on a computer alone; `name` what its person calls it
 *   engines   the engines it can start now: installed, signed in and allowed there
 *   machine   whether it has files and commands
 *   internet  `full` | `listed` (only the hosts its environment names) | `none` | null
 *   repos     the GitHub repositories it can work on (`owner/name`), or null
 *   pays      whose sign-in the engine runs on: `us` | `environment` | `computer`
 *   memoryMb  a number, or null
 *   resumes   whether it can go on with a conversation it had
 *   online    whether it can be reached now
 *   room      how many more threads it takes now, or null
 *   freeMb    the memory it has left for threads, where room is counted by memory (a computer kept for its person's bots), or null
 *   closed    why it takes none at all, or null; `LASTING` reasons need a person, any other passes by itself
 *   load / freeDiskMb / health   what a newer computer runner last reported (optional, only when present):
 *             one-minute load, free root disk MiB, and bounded health readings with timestamps and freshness
 *
 * Null is "not known", never "no": a runner with an unknown is tried after one that is known to fit. A known no is never
 * overruled, whatever the card asked for.
 *
 * Pure, with no imports. It holds no wording: `lacks` and `waits` are words for code, and the screen or Tex says them.
 */
"use strict";

const RUNNER_PLACES = Object.freeze(["worker", "box", "environment", "computer"]);
const RUNNER_ENGINES = Object.freeze(["pi", "claude-code", "codex", "antigravity"]);
const INTERNET = Object.freeze(["full", "listed", "none"]);
const PAYERS = Object.freeze(["us", "environment", "computer"]);
/** What a thread can need and a runner can lack for good. */
const NEEDS = Object.freeze(["engine", "machine", "internet", "repo", "memory", "conversation"]);
/** Reasons a runner is closed that waiting does not end. */
const LASTING = Object.freeze(["off", "runnerTooOld", "needsSecrets", "badEnvironment"]);
/** The coding tool a helper of a bot on our own models is started with: those models run no commands. */
const DEFAULT_HELPER_ENGINE = "claude-code";
/** The most memory one piece of work may use. Light work reads, looks things up or writes a little; anything that builds, tests or installs is heavy. */
const WEIGHT_MB = Object.freeze({ light: 2048, heavy: 6144 });
const MAX_RUNNERS = 100;
const COMPUTER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const CODE = /^[A-Za-z_]{1,40}$/;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/** Bounded health readings a newer computer runner last reported; unknown or unsafe values become null. */
const HEALTH_STATES = Object.freeze(["fresh", "stale", "offline", "missing"]);
const HEALTH_REASONS = Object.freeze(["stale", "offline", "invalid_timestamp", "missing"]);
const HEALTH_UNITS = Object.freeze({ time: "ms", percent: "%", memory: "MiB", disk: "MiB", processRss: "MiB" });
const ratio = (value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null);
const healthReading = (value) => ({
  available: value.available === true,
  totalMiB: count(value.totalMiB),
  availableMiB: count(value.availableMiB),
  usedPercent: ratio(value.usedPercent),
});
function healthOf(value) {
  if (!isObject(value) || !HEALTH_STATES.includes(value.state)) return null;
  const cpu = isObject(value.cpu) ? value.cpu : {};
  const processes = isObject(value.processes) ? value.processes : {};
  const items = Array.isArray(processes.items)
    ? processes.items
        .slice(0, 10)
        .filter((item) => isObject(item) && Number.isSafeInteger(item.pid) && item.pid > 0 && typeof item.name === "string")
        .map((item) => ({ pid: item.pid, name: item.name.slice(0, 32), cpuPercent: ratio(item.cpuPercent), rssMiB: count(item.rssMiB) }))
    : [];
  return {
    state: value.state,
    stale: value.stale === true,
    reason: HEALTH_REASONS.includes(value.reason) ? value.reason : null,
    sampledAtMs: count(value.sampledAtMs),
    receivedAtMs: count(value.receivedAtMs),
    sampleIntervalMs: count(value.sampleIntervalMs),
    units: { ...HEALTH_UNITS },
    available: value.available === true,
    cpu: { available: cpu.available === true, percent: ratio(cpu.percent) },
    memory: healthReading(isObject(value.memory) ? value.memory : {}),
    rootDisk: healthReading(isObject(value.rootDisk) ? value.rootDisk : {}),
    processes: { available: processes.available === true, items },
  };
}

/** A runner's id, from where it is. */
const runnerId = (place, computer = null) => (place === "computer" ? `computer:${computer}` : place);

/** One runner as data, or null for anything that names no place. What can't be read is not known, and never a yes. */
function runnerOf(value) {
  if (!isObject(value) || !RUNNER_PLACES.includes(value.place)) return null;
  const onComputer = value.place === "computer";
  if (onComputer && !(typeof value.computer === "string" && COMPUTER_ID.test(value.computer))) return null;
  const computer = onComputer ? value.computer : null;
  const runner = {
    id: runnerId(value.place, computer),
    place: value.place,
    computer,
    name: typeof value.name === "string" ? value.name.slice(0, 100) : "",
    engines: RUNNER_ENGINES.filter((engine) => Array.isArray(value.engines) && value.engines.includes(engine)),
    machine: value.machine === true,
    internet: INTERNET.includes(value.internet) ? value.internet : null,
    repos: Array.isArray(value.repos) ? value.repos.filter((repo) => typeof repo === "string" && REPO.test(repo)).slice(0, 100) : null,
    pays: PAYERS.includes(value.pays) ? value.pays : null,
    memoryMb: count(value.memoryMb),
    resumes: value.resumes === true,
    online: value.online === true,
    room: count(value.room),
    freeMb: count(value.freeMb),
    closed: value.closed === null || value.closed === undefined ? null : typeof value.closed === "string" && CODE.test(value.closed) ? value.closed : "closed",
  };
  // Runner readings a newer computer reported: kept only when present, so a worker, box or older answer keeps its shape.
  if (Object.prototype.hasOwnProperty.call(value, "load")) runner.load = typeof value.load === "number" && Number.isFinite(value.load) && value.load >= 0 ? value.load : null;
  if (Object.prototype.hasOwnProperty.call(value, "freeDiskMb")) runner.freeDiskMb = count(value.freeDiskMb);
  if (Object.prototype.hasOwnProperty.call(value, "health")) runner.health = healthOf(value.health);
  return runner;
}

/** A list of them; a second one under the same id is left out. */
function runnersOf(value) {
  const found = new Map();
  for (const each of Array.isArray(value) ? value.slice(0, MAX_RUNNERS) : []) {
    const runner = runnerOf(each);
    if (runner !== null && !found.has(runner.id)) found.set(runner.id, runner);
  }
  return [...found.values()];
}

/**
 * The places a card allows, in the order it tries them, each with the engine a thread runs on there. `lines` is what
 * `engineLinesOf` read. `cloud` is the owner's box: `environment` for a bot, `box` for a person.
 *
 * Our own models are the last backup, and they hold no machine, so only a thread that needs none ever goes there.
 * `onlyMine` leaves the person's own computers alone. No choice is no place: today's path, never a guess.
 * A bot on our own models has its helpers on `helperComputer` first, when its card names one, and then in its box.
 */
function runnerOrder({ choice = null, onlyMine = false, helperComputer = null } = {}, { cloud = "environment" } = {}) {
  if (!isObject(choice)) return [];
  const mine = onlyMine === true || choice.onlyMine === true;
  const worker = { place: "worker", computer: null, engine: "pi" };
  const box = { place: cloud, computer: null, engine: choice.engine === "pi" ? DEFAULT_HELPER_ENGINE : choice.engine };
  if (choice.place === "computer") {
    const computer = { place: "computer", computer: choice.computer ?? "any", engine: choice.engine };
    return mine ? [computer] : [computer, box, worker];
  }
  if (mine) return [];
  if (choice.place === "worker") return helperComputer ? [worker, { place: "computer", computer: helperComputer, engine: DEFAULT_HELPER_ENGINE }, box] : [worker, box];
  return choice.place === "box" ? [box, worker] : [];
}

/** Work that doesn't say is heavy: too little room for it would stop it in the middle. */
const weightMb = (weight) => (weight === "light" ? WEIGHT_MB.light : WEIGHT_MB.heavy);

/** How one runner stands to one thread: what it lacks for good, what is not known, and what it could be waited for. */
function fit(runner, needs, engine, { pending, pendingMb, refused }) {
  const lacks = [];
  const unsure = [];
  const waits = [];
  if (!runner.engines.includes(engine)) lacks.push("engine");
  if ((needs.machine === true || needs.repo) && !runner.machine) lacks.push("machine");
  if (needs.internet === true && runner.internet !== "full") (runner.internet === "none" ? lacks : unsure).push("internet");
  if (needs.repo) {
    if (runner.repos === null) unsure.push("repo");
    else if (!runner.repos.some((repo) => repo.toLowerCase() === needs.repo.toLowerCase())) lacks.push("repo");
  }
  if (needs.memoryMb) {
    if (runner.memoryMb === null) unsure.push("memory");
    else if (runner.memoryMb < needs.memoryMb) lacks.push("memory");
  }
  if (needs.conversation && !(runner.resumes && runner.id === runnerId(needs.conversation.place, needs.conversation.computer))) lacks.push("conversation");
  if (runner.closed !== null) (LASTING.includes(runner.closed) ? lacks : waits).push("closed");
  if (!runner.online) waits.push("offline");
  if (runner.room !== null && runner.room - pending <= 0) waits.push("room");
  else if (runner.freeMb !== null && runner.freeMb - pendingMb < weightMb(needs.weight)) waits.push("room");
  if (refused) waits.push("refused");
  return { lacks, unsure, waits };
}

/**
 * Which runner takes a thread now.
 *
 * `needs` is `{ machine?, repo?, internet?, memoryMb?, weight?, conversation?: { place, computer } }`; `order` is `runnerOrder`'s.
 * `held` says, by runner id, how many of this owner's threads are there (`threads`) and how many of those the runner's
 * `room` does not count yet (`pending`, and `pendingMb` their memory), so starts made at the same moment spread out. `refused` holds the ids that just
 * refused this thread, whatever they said of themselves.
 *
 * Computers counted by memory come first among a card's computers, and one that already has this owner's threads before
 * another, so its helpers stay together while there is room. The rest take turns: the fewest threads, then the most room.
 *
 * Answers `{ runner, engine, wait, dropped, missing }`:
 *   runner   the one to start on, with its `engine`, or null
 *   wait     with no runner: whether one fits and is only full, closed for now or out of reach
 *   dropped  every other runner that could not take it, and why: `lacks` is for good, `waits` is for now
 *   missing  with no runner and nothing to wait for: the needs no runner the card allows can meet
 */
function pickRunner(needs, runners, order, { held = {}, refused = [] } = {}) {
  const wants = isObject(needs) ? needs : {};
  const ready = [];
  const dropped = [];
  for (const runner of runners) {
    const { threads = 0, pending = 0, pendingMb = 0 } = held[runner.id] ?? {};
    const at = order.findIndex((each) => each.place === runner.place && (each.place !== "computer" || each.computer === "any" || each.computer === runner.computer));
    const { lacks, unsure, waits } = at === -1 ? { lacks: ["not_chosen"], unsure: [], waits: [] } : fit(runner, wants, order[at].engine, { pending, pendingMb, refused: refused.includes(runner.id) });
    if (lacks.length > 0 || waits.length > 0) dropped.push({ id: runner.id, name: runner.name, lacks, waits, closed: runner.closed });
    else ready.push({ runner, engine: order[at].engine, at, unsure: unsure.length > 0 ? 1 : 0, threads, room: runner.room === null ? 0 : runner.room - pending, freeMb: runner.freeMb === null ? null : runner.freeMb - pendingMb });
  }
  const apart = (a, b) => a.threads - b.threads || b.room - a.room;
  const together = (a, b) => Number(b.threads > 0) - Number(a.threads > 0) || b.freeMb - a.freeMb;
  const among = (a, b) => Number(a.freeMb === null) - Number(b.freeMb === null) || (a.freeMb === null ? apart(a, b) : together(a, b));
  ready.sort((a, b) => a.unsure - b.unsure || a.at - b.at || among(a, b) || (a.runner.id < b.runner.id ? -1 : 1));
  if (ready.length > 0) return { runner: ready[0].runner, engine: ready[0].engine, wait: false, dropped, missing: [] };
  const allowed = dropped.filter(({ lacks }) => !lacks.includes("not_chosen"));
  const wait = allowed.some(({ lacks }) => lacks.length === 0);
  return { runner: null, engine: null, wait, dropped, missing: wait || allowed.length === 0 ? [] : NEEDS.filter((need) => allowed.every(({ lacks }) => lacks.includes(need))) };
}

module.exports = { RUNNER_PLACES, RUNNER_ENGINES, INTERNET, PAYERS, NEEDS, LASTING, DEFAULT_HELPER_ENGINE, WEIGHT_MB, weightMb, runnerId, runnerOf, runnersOf, runnerOrder, pickRunner };
