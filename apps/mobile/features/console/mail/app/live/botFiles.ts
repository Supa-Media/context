/** A bot's status in one line, and where its own and its position's files are, from what is already read. Pure. */

import { runtimeLabel } from "@context/shared/src/botPresence.cjs";
import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import type { RunSettings } from "@context/shared/src/botRunner.cjs";
import { botKey } from "../../../faces/botIdentity";
import type { Bot } from "../../../files/folderPage/bots/bots";
import type { BotHealth } from "../../../files/folderPage/bots/botHealth";
import { agoWords, healthLine } from "../../../files/folderPage/bots/runHealth";
import { idlePlace, placeStatus, type RunPlace } from "../../../files/folderPage/bots/botComputers";
import { harnessWords, type RunNow } from "../../../files/folderPage/bots/runSetup";
import type { ListNote } from "../../../files/listBlock/model";
import { baseName } from "../../../files/paths";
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

/** The positions a bot holds, in the chart's order: each one whose note names its card, or its name where it names no card. */
export function seatsOf(bot: Bot, notes: readonly ListNote[]): { title: string; path: string }[] {
  const card = withoutTextExtension(bot.card.path).toLowerCase();
  const number = (note: ListNote) => Number(/^pos-(\d+)$/.exec(words(note.properties?.pos))?.[1] ?? Infinity);
  return notes
    .filter((note) => {
      if (!note.path.startsWith(`${POSITIONS}/`) || !/^[^/]+\/about\.md$/i.test(note.path.slice(POSITIONS.length + 1))) return false;
      const actor = words(note.properties?.actor).replace(/^\[\[|\]\]$/g, "").split("|")[0]!;
      if (actor !== "") return withoutTextExtension(actor) === card || actor === bot.slug;
      return typeof note.properties?.holder === "string" && botKey(note.properties.holder) === botKey(bot.name);
    })
    .sort((a, b) => number(a) - number(b) || a.path.localeCompare(b.path))
    .map((note) => ({ path: note.path, title: typeof note.properties?.title === "string" ? note.properties.title.trim() : (note.heading ?? baseName(folderOf(note.path))) }));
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
  // A chat that names no position still shows the ones its bot's notes say it holds, as the Bots page does.
  return filesOf(bot, seat === null || party.seat === "" ? seatsOf(bot, notes) : [{ title: party.seat, path: seat }], notes);
}

export function filesOf(bot: Bot, seats: readonly { title: string; path: string }[], notes: readonly ListNote[]): BotView["files"] {
  return [
    ...seats.map((seat) => ({ of: seat.title, what: "the position" as const, rows: filesIn(seat.path, notes) })),
    { of: bot.name, what: "the bot" as const, rows: filesIn(bot.card.path, notes) },
  ];
}

/** Under the settings of a bot Context doesn't run. */
export const OUTSIDE_HINT = "Its model and limits are set where it runs.";

/** What there is to say of a bot whose runner doesn't answer here: where it runs, how mail reaches it, whose it is. */
export function outsideFacts(bot: Bot, run: RunSettings, hooked: boolean): BotView["facts"] {
  // In its cloud, or on a computer lent to bots: Context starts its runs either way.
  const managed = run.runsOn !== "self-hosted";
  return [
    { label: "Runs on", value: run.runsOn === "computer" ? `${harnessWords(run)}, on a computer` : managed ? harnessWords(run) : `${harnessWords(run)}, outside Context` },
    ...(managed ? [] : [{ label: "Gets mail by", value: runtimeLabel(hooked ? "webhook" : (bot.card.runtime ?? "loop")) }]),
    ...(bot.whose === "" ? [] : [{ label: "Belongs to", value: bot.whose }]),
  ];
}

/** Whether it is there, in one line. A bot Context runs says so from its runner; any other from its webhook and check-ins. */
export function statusOf(run: RunNow | null, health: BotHealth | null, paused: boolean, place: RunPlace | null = null): BotView["status"] {
  if (paused) return { tone: "waiting", words: "Paused" };
  if (run !== null) {
    if (run.unread === true) return { tone: "quiet", words: "No answer from the runner" };
    if (run.state === "paused") return { tone: "waiting", words: "Paused", more: "at its daily limit" };
    if (run.state === "off") return { tone: "waiting", words: "Turned off" };
    const wrong = healthLine(run.health);
    if (wrong !== null) return { tone: "blocked", words: wrong.reason };
    // On a computer: that it waits for one and why, or the one its run is on (`botComputers.ts`).
    const where = placeStatus(place, run.state === "running");
    if (where !== null) return { ...where, first: true };
    const more = [run.state === "running" ? null : idlePlace(place), run.lastRunAt === null ? null : `last ran ${agoWords(run.lastRunAt)}`].filter((each) => each !== null).join(", ");
    return { tone: "ok", words: run.state === "running" ? "Running now" : "Answering", ...(more === "" ? {} : { more }) };
  }
  if (health === null) return null;
  return { tone: health.tone === "ok" ? "ok" : health.bad ? "blocked" : "waiting", words: health.word };
}
