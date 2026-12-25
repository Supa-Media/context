/**
 * The computers a bot may use, each saying what it can do (`texContract/nodeRunner.cjs`; SUPA-367,
 * docs/decisions/app-and-console/runners.md). Read from what each runner program already reports: its tools and their
 * sign-ins, memory, slots and status. `admit` still decides as a run starts; this never says yes where it would say no.
 *
 * Only the computers the bot's card lets it use are listed: its owner's own for `any`, or the one it names. One nobody
 * lent to the bot is left out altogether, as one that does not exist is, so a list never says that it is there.
 */

import nodeRunner from "../../../../packages/shared/src/texContract/nodeRunner.cjs";
import { botMachineOrder, botOf, dedicatedTo, WORK_FOLDER } from "./machines.js";
import { heldByMemoryAlone, memoryRoom } from "./machineRoom.js";
import { takesNode } from "./nodeRuns.js";

const { runnerId } = nodeRunner;
const ENGINE = { claude: "claude-code", codex: "codex" };
/** Not lent to this bot, or it takes no work from anybody. */
const HIDDEN = new Set(["unknown_machine", "mail_only", "botsNotAllowed"]);
/** Said by `online` and `room` instead, or by a tool left out of `engines`. */
const ELSEWHERE = new Set(["offline", "busy", "tool"]);

/** The coding tools ready to start there: allowed by its owner, installed and signed in. A stranger's bot gets Claude Code alone (`admit`). */
function toolsOf(machine, own) {
  const known = machine.status?.tools ?? machine.facts?.tools ?? [];
  const ready = (name) => known.some((tool) => tool.name === name && tool.installed === true && tool.signedIn === true);
  return machine.tools.filter((tool) => ready(tool) && (own || tool === "claude"));
}

/** What one computer can do for `bot` now, or null when it may not know the computer is there. */
function runnerFor(machines, machine, bot, online) {
  const own = machine.ownerId === bot.ownerId;
  const tools = toolsOf(machine, own);
  const held = machines.admit(machine.id, { bot, tool: tools[0] ?? "claude", folder: WORK_FOLDER }, online);
  if (HIDDEN.has(held?.code)) return null;
  // Asked as if it were connected: an offline computer that is also switched off is not worth waiting for.
  const reached = online ? held : machines.admit(machine.id, { bot, tool: tools[0] ?? "claude", folder: WORK_FOLDER }, true);
  const closed = reached !== null && !ELSEWHERE.has(reached.code) ? reached.code : takesNode(machine.facts, "helper") ? null : "runnerTooOld";
  const live = machines.liveRuns(machine.id);
  const kept = !own && machine.limits.keepOneForOwner ? 1 : 0;
  return {
    id: runnerId("computer", machine.id),
    place: "computer",
    computer: machine.id,
    name: machine.name,
    engines: tools.map((tool) => ENGINE[tool]),
    machine: true,
    internet: "full",
    // No runner program says yet whether its `gh` is signed in, or for which repositories.
    repos: null,
    pays: "computer",
    memoryMb: machine.facts?.memoryMb ?? null,
    resumes: true,
    online,
    room: heldByMemoryAlone(machine) ? null : Math.max(0, machine.limits.slots - kept - live.length),
    freeMb: memoryRoom(machine, live)?.threads ?? null,
    closed,
    // Whether the bot's own person owns it: for the gateway, never sent on.
    mine: own,
    // Whether it is only for that person's bots, by its row: for the gateway too, and never sent on.
    dedicated: dedicatedTo(machine, bot.ownerId),
  };
}

/** `want.machineId` is the card's: `any`, or one machine's id. Reads only. */
export function machineRunners(machines, online, rawBot, { machineId = "any" } = {}) {
  const bot = botOf(rawBot);
  if (bot === null) return [];
  return botMachineOrder(machines.list(), bot.ownerId)
    .filter((machine) => (machineId === "any" ? machine.ownerId === bot.ownerId : machine.id === machineId))
    .map((machine) => runnerFor(machines, machine, bot, online(machine.id) === true))
    .filter((runner) => runner !== null);
}
