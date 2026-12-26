/**
 * How many more projects each bot may hold, for whoever is assigning one (`ownedProjects.js` `triageAsk`, SUPA-473).
 * Seyi, 2026-12-25: "lets limit to 1.5x helper count". A bot's limit is its card's `helper_limit` times that, rounded
 * down. It counts the projects it holds that are neither finished nor put off, and only in notes the reader may open.
 *
 * Shown, never enforced: a save that names a bot with no room still lands, because a project held by a full bot is
 * better off than one held by nobody.
 */

import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { actingHolder, assigneeOf, isPutOff } from "./ownedProjects.js";

const { runSettings } = botRunner;

export const PROJECTS_PER_HELPER = 1.5;
/** Bots one row names, the ones with most room first. */
export const MAX_ROOM_SHOWN = 12;

export const limitOf = (cardProps) => Math.floor(runSettings(cardProps).helperLimit * PROJECTS_PER_HELPER);

/**
 * `[{bot, positions, room}]` for each bot on the org chart that a runner starts and that has room, most room first.
 *
 * @param {{projects: any[], seats: any[], cardOf: (name: string) => any, mailOf: (name: string) => string | null, only?: string[] | null}} from
 *   `projects`: the front matter of every project the reader may open. `only`: the bots to name, or null for all
 */
export function roomNow({ projects, seats, cardOf, mailOf, only = null }) {
  const held = new Map();
  for (const props of projects) {
    if (props === null || isPutOff(props?.status)) continue;
    const holder = assigneeOf(props) ?? actingHolder(props, (name) => mailOf(name) !== null);
    const bot = holder === null ? null : mailOf(holder);
    if (bot !== null) held.set(bot, (held.get(bot) ?? 0) + 1);
  }
  const found = new Map();
  for (const seat of seats) {
    const bot = seat.kind === "bot" && seat.actor ? mailOf(seat.actor) : null;
    const card = bot === null ? null : cardOf(seat.actor)?.props;
    if (!card || runSettings(card).runsOn === "self-hosted" || String(card.paused) === "true") continue;
    if (!found.has(bot)) found.set(bot, { bot, positions: [], room: limitOf(card) - (held.get(bot) ?? 0) });
    found.get(bot).positions.push(seat.title ?? seat.id);
  }
  return [...found.values()].filter(({ bot, room }) => room > 0 && (only === null || only.includes(bot))).sort((a, b) => b.room - a.room || (a.bot < b.bot ? -1 : 1)).slice(0, MAX_ROOM_SHOWN);
}
