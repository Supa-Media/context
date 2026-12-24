/** A bot's status in one line, and where its own and its position's files are, from what is already read. Pure. */

import { botKey } from "../../faces/botIdentity";
import type { Bot } from "../../files/folderPage/areas/bots";
import type { BotHealth } from "../../files/folderPage/areas/botHealth";
import { agoWords, healthLine } from "../../files/folderPage/areas/runHealth";
import { placeStatus, type RunPlace } from "../../files/folderPage/areas/botComputers";
import type { RunNow } from "../../files/folderPage/areas/runSetup";
import type { ListNote } from "../../files/listBlock/model";
import type { MailParty } from "../data/types";
import type { BotFile, BotView } from "../ports";

export const POSITIONS = "organization/positions";
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
const words = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : "");

/** The bot behind a side of a chat: by its mail name, else by the name it is shown as. */
export function botOf(party: MailParty, bots: readonly Bot[]): Bot | null {
  return bots.find((bot) => bot.slug === party.id) ?? bots.find((bot) => botKey(bot.name) === botKey(party.name)) ?? null;
}

/** The position's own note: by its permanent number, else by its title. */
export function seatNoteOf(party: MailParty, notes: readonly ListNote[]): string | null {
  const seats = notes.filter((note) => note.path.startsWith(`${POSITIONS}/`) && /^[^/]+\/about\.md$/i.test(note.path.slice(POSITIONS.length + 1)));
  const byId = seats.find((note) => words(note.properties?.pos) === words(party.id) || folderOf(note.path) === `${POSITIONS}/${party.id}`);
  return (byId ?? (party.seat === "" ? undefined : seats.find((note) => words(note.properties?.title) === words(party.seat))))?.path ?? null;
}

/** The two rows for one folder: what it is told to do, and what it has kept. */
export function filesIn(about: string, notes: readonly ListNote[]): BotFile[] {
  const memory = notes.find((note) => folderOf(note.path) === folderOf(about) && /\/memory\.md$/i.test(note.path));
  return [
    { label: "Agent file", path: about },
    { label: "Memory", path: memory?.path ?? null },
  ];
}

export function botFiles(party: MailParty, bot: Bot, notes: readonly ListNote[]): BotView["files"] {
  const seat = seatNoteOf(party, notes);
  return [
    ...(seat === null ? [] : [{ of: party.seat, what: "the position" as const, rows: filesIn(seat, notes) }]),
    { of: bot.name, what: "the bot" as const, rows: filesIn(bot.card.path, notes) },
  ];
}

/** Whether it is there, in one line. A bot Context runs says so from its runner; any other from its webhook and check-ins. */
export function statusOf(run: RunNow | null, health: BotHealth | null, paused: boolean, place: RunPlace | null = null): BotView["status"] {
  if (paused) return { tone: "waiting", words: "Paused" };
  if (run !== null) {
    if (run.state === "paused") return { tone: "waiting", words: "Paused", more: "at its daily limit" };
    if (run.state === "off") return { tone: "waiting", words: "Turned off" };
    const wrong = healthLine(run.health);
    if (wrong !== null) return { tone: "blocked", words: wrong.reason };
    // On a computer: that it waits for one and why, or the one its run is on (`botComputers.ts`).
    const where = placeStatus(place, run.state === "running");
    if (where !== null) return where;
    const last = run.lastRunAt === null ? undefined : `last ran ${agoWords(run.lastRunAt)}`;
    return { tone: "ok", words: run.state === "running" ? "Running now" : "Answering", ...(last === undefined ? {} : { more: last }) };
  }
  if (health === null) return null;
  return { tone: health.tone === "ok" ? "ok" : health.bad ? "blocked" : "waiting", words: health.word };
}
