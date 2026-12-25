/**
 * A bot that runs on a computer its people lend (`runs_on: computer`; docs/decisions/app-and-console/computers.md), as
 * its card's rows say it. Pure: which computers the Computer row offers and why one is not offered, the words for the
 * computer it names, and the status the gateway gives a bot that is waiting for one or running on one.
 *
 * The gateway decides who may run where (`bots` on the computer, checked again by its runner). What is listed here is
 * only what the reader is told before they pick.
 */

import { ANY_COMPUTER } from "@context/shared/src/botRunner.cjs";
import type { StatusTone } from "../../../../design/components/StatusWords";
import { computerStatus } from "../../../computers/computersFormat";
import type { Machine } from "../../../../tex/page/texMachineTypes";

/** What the rows read of a computer: who it is, whether it is connected, and whose bots it takes. */
export type RunComputer = Pick<Machine, "id" | "name" | "state" | "bots" | "canBots" | "mine">;

/** The card's `computer:` for "the first of its owner's own that admits it" (`botRunner.cjs`). */
export { ANY_COMPUTER };
export const ANY_COMPUTER_WORDS = "Any with room";

/** What the card says under its rows while it runs on a computer: what a computer does not do yet, said plainly. */
export const COMPUTER_NOTE = "On a computer a bot runs as one session, on that computer's own Claude sign-in. Bots that need secrets stay in Context's cloud.";
/** The same note once the person's environment gives a bot its logins there (`BotLogins.tsx`). */
export const COMPUTER_LOGINS_NOTE = "On your computer a bot runs with its environment's logins. Context adds them to its requests, and the computer never holds them.";
/** The Helper limit row's hint there: no helper pool on a computer, and no hardware limit is made up. */
export const COMPUTER_HELPER_NOTE = "On a computer, helpers are the bot's own subagents.";

/** A computer that asked to connect and has no yes yet is not one a bot can run on. */
const listed = (each: RunComputer) => each.state !== "pending";

/**
 * Why a computer can't take this bot, or null when it can: its owner lends it to no bot, or only to their own while
 * the bot or the computer is someone else's; or its runner is too old to run one. `botMine` is whether the bot is the
 * reader's own.
 */
export function computerRefusal(computer: RunComputer, botMine: boolean): string | null {
  if (computer.bots === "none") return "Not lent to bots";
  if (computer.bots === "mine" && !(botMine && computer.mine !== false)) return "Not lent to bots";
  if (!computer.canBots) return "Needs an update";
  return null;
}

/**
 * Whether one of the reader's own computers would take a bot of theirs: what Add a bot asks before offering one. A new
 * bot says `computer: any`, which is never a colleague's, so a colleague's alone offers nothing it could start on.
 */
export const anyComputerAllows = (computers: readonly RunComputer[] | null | undefined, botMine = true) =>
  (computers ?? []).some((each) => listed(each) && each.mine !== false && computerRefusal(each, botMine) === null);

export interface ComputerChoice {
  readonly id: string;
  readonly label: string;
  /** One plain word of state, or why it is not offered. */
  readonly meta?: string;
  readonly disabled?: boolean;
}

/** The Computer row's list: "Any with room" and whose those are, then each computer with its state, one that can't take the bot disabled. */
export function computerChoices(computers: readonly RunComputer[], botMine: boolean): ComputerChoice[] {
  return [
    { id: ANY_COMPUTER, label: ANY_COMPUTER_WORDS, meta: botMine ? "Your computers" : "Its owner's computers" },
    ...computers.filter(listed).map((each) => {
      const refused = computerRefusal(each, botMine);
      return refused === null ? { id: each.id, label: each.name, meta: computerStatus(each as Machine).words } : { id: each.id, label: each.name, meta: refused, disabled: true };
    }),
  ];
}

/** Under the Computer row's list when it holds only "Any with room": said, so the short list is not a puzzle. */
export const NO_COMPUTERS_NOTE = "No computers are lent to bots yet.";
/** Under that list on a phone, which has no Computers panel: where the answers about a computer are changed. */
export const COMPUTERS_ELSEWHERE_NOTE = "To change when bots can use a computer, open Context on a computer and choose Computers.";
/** The list was read and no connected computer is in it. Never true before the read, or when it failed. */
export const noComputers = (computers: readonly RunComputer[] | null | undefined): boolean => computers !== null && computers !== undefined && !computers.some(listed);

/** What the Computer row says: "Any with room", the computer's name, or that it is gone once the list is read. */
export function computerWords(computer: string, computers: readonly RunComputer[] | null | undefined): string {
  if (computer === ANY_COMPUTER || computer === "") return ANY_COMPUTER_WORDS;
  const found = computers?.find((each) => each.id === computer);
  if (found !== undefined) return found.name;
  // Not read yet, or it couldn't be: its name is not known, and nothing is claimed about it.
  return computers === null || computers === undefined ? "One computer" : "No longer connected";
}

/** Where a computer bot's run is, from the gateway's status: the computer it runs on, or that it waits for one. */
export interface RunPlace {
  readonly computer: { readonly id: string; readonly name: string } | null;
  readonly waiting: { readonly since: number; readonly reason?: string } | null;
  /** The computer its card names, idle or not: `any` has no name, and nor has one that is no longer connected. */
  readonly chosen?: { readonly id: string; readonly name: string | null };
}

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null);

/**
 * The status answer's optional fields, read defensively: `computer: {id, name} | null`, `waiting: {since, reason?} |
 * null` and `chosen: {id, name | null}`, at the top of the answer or inside its `run`. Null when it carries none, so a
 * gateway that says nothing about computers draws what it drew before.
 */
export function runPlaceOf(body: unknown): RunPlace | null {
  const raw = record(body);
  const run = record(raw?.run);
  const computer = record(raw?.computer) ?? record(run?.computer);
  const waiting = record(raw?.waiting) ?? record(run?.waiting);
  const on = computer !== null && typeof computer.id === "string" && computer.id !== "" ? { id: computer.id, name: typeof computer.name === "string" && computer.name.trim() !== "" ? computer.name.trim() : "a computer" } : null;
  const held = waiting === null ? null : { since: typeof waiting.since === "number" && Number.isFinite(waiting.since) ? waiting.since : 0, ...(typeof waiting.reason === "string" && waiting.reason !== "" ? { reason: waiting.reason } : {}) };
  const named = record(raw?.chosen);
  const chosen = named !== null && typeof named.id === "string" && named.id !== "" ? { id: named.id, name: typeof named.name === "string" && named.name.trim() !== "" ? named.name.trim() : null } : null;
  return on === null && held === null && chosen === null ? null : { computer: on, waiting: held, ...(chosen === null ? {} : { chosen }) };
}

/** Where an idle bot's next run goes, for its status line: only its own person is told, so "your" is theirs. */
export function idlePlace(place: RunPlace | null | undefined): string | null {
  const chosen = place?.chosen;
  if (chosen === undefined) return null;
  if (chosen.id === ANY_COMPUTER) return "on any of your computers";
  return chosen.name === null ? "its computer is no longer connected" : `on ${chosen.name}`;
}

/** Why it waits, for the person: the gateway's reason code in a plain sentence. */
export function waitingReason(reason: string | undefined): string {
  if (reason === "needsSecrets") return "It needs secrets, which stay in Context's cloud";
  if (reason === "botsNotAllowed") return "That computer isn't lent to bots";
  if (reason === "offline") return "That computer is offline";
  if (reason === "wentAway") return "That computer went offline while the bot was working";
  if (reason === "off") return "That computer is set not to take work right now";
  if (reason === "inUse") return "That computer is in use";
  if (reason === "notOn") return "Bots on computers aren't switched on for you yet";
  if (reason === "cloudRun") return "Its last run in Context's cloud is still finishing";
  if (reason === "cardPrivate") return "Its card is private, so its runs can't read it. Share the card with this workspace";
  if (reason === "loginApproval") return "It needs your approval before it runs on your computer";
  if (reason === "otherEnvironment") return "That computer already runs bots of another environment";
  if (reason === "runnerTooOld") return "That computer needs an update first";
  if (reason === "tool") return "That computer can't run its coding tool for it";
  return "No computer has room right now";
}

/**
 * A computer bot's status words, or null where the gateway said nothing about a computer: waiting comes first (it is
 * what needs somebody), then the computer a run is on.
 */
export function placeStatus(place: RunPlace | null | undefined, running: boolean): { tone: StatusTone; words: string; /** One short line for a phone's list row, where the sentence wrapped; the bot's panel keeps `words`. */ short?: string; more?: string } | null {
  if (place === null || place === undefined) return null;
  // Its computer went away during a run: which one, because bringing it back is what puts this right.
  if (place.waiting?.reason === "wentAway" && place.computer !== null) return { tone: "waiting", words: `Waiting for ${place.computer.name}`, short: "Waiting", more: `${waitingReason("wentAway")}. If its work was lost, the bot starts it again` };
  if (place.waiting?.reason === "loginApproval") return { tone: "waiting", words: "Waiting for your approval", short: "Waiting", more: waitingReason("loginApproval") };
  if (place.waiting !== null) return { tone: "waiting", words: "Waiting for a computer", short: "Waiting", more: waitingReason(place.waiting.reason) };
  if (place.computer !== null && running) return { tone: "ok", words: `Running on ${place.computer.name}`, short: `On ${place.computer.name}` };
  return null;
}
