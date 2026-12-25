/**
 * A bot never raises the daily limit on its own card (`workspaceStore/cardLimitCheck.js`), said by the gateway before a
 * whole-note save. The object holds the same check; this one also covers a save the object hands back to the gateway.
 */

import { boundBotsOf } from "../../mail/boundBot.js";
import { normalizePath } from "../../notes/paths.js";
import { BOT_LIMIT_READ_ONLY, botOfRunClient, cardLimitRefused, guardedChanges } from "../../workspaceStore/cardLimitCheck.js";
import { lookUpBot } from "./botCards.js";
import { seatChangeRefusal } from "./personSeat.js";

/** The mail names of the bots this connection is: its run's or helper's, and every bot bound to it. */
async function botsWriting(store) {
  const run = botOfRunClient(store?.actor?.clientId);
  const bound = await boundBotsOf(store);
  return [...(run === null ? [] : [run]), ...bound.map((each) => each.bot)];
}

/** The refusal's words, or null when the save may go. Which bots the connection is, is asked only for a guarded change. */
export async function cardLimitRefusal(store, path, content, storedBody) {
  if (guardedChanges(path, storedBody, content).length === 0) return null;
  return cardLimitRefused({ path, stored: storedBody, next: content, bots: await botsWriting(store) })?.message ?? null;
}

/**
 * The refusal's words when a move or archive by a bot would take its own card, or the folder holding it, from its place
 * or put another note there; null when it may go. A card moved away and made again would be a new note, with a new day.
 */
export async function ownCardMoveRefusal(store, paths) {
  const asked = (Array.isArray(paths) ? paths : []).map((path) => (typeof path === "string" ? normalizePath(path) : null)).filter(Boolean);
  if (asked.length === 0 || !asked.some((path) => path.includes("bots/"))) return null;
  const bots = await botsWriting(store);
  // A card's place named for the bot, with no card there now: a note moved in would be its card, with a new day.
  const place = asked.find((path) => /(^|\/)bots\/(.+\/)?([^/]+)\/about\.md$/i.test(path) && bots.includes(path.split("/").at(-2).toLowerCase()));
  if (place) return `refused: ${place} is the place of the card of the bot this connection is, and a bot doesn't move, archive or replace its own card; only its person does. Nothing was moved.`;
  for (const bot of bots) {
    const { card } = await lookUpBot(store, bot, { byMail: true });
    if (typeof card?.path !== "string") continue;
    const hit = asked.find((path) => {
      const bare = path.replace(/\/+$/, "");
      return bare === card.path || card.path.startsWith(`${bare}/`);
    });
    if (hit) return `refused: ${card.path} is the card of the bot this connection is, and a bot doesn't move, archive or replace its own card; only its person does. Nothing was moved.`;
  }
  return null;
}

/** What a whole-note save may not change on a person's or a bot's card: a delegate seat (SUPA-194), then a daily limit. */
export const cardRefusal = async (store, path, content, storedBody) =>
  (await seatChangeRefusal(store, path, content, storedBody)) ?? (await cardLimitRefusal(store, path, content, storedBody));

/** Whether the workspace object refused the save for good, by its memo check or its daily limit check. */
export const refusedByObject = (error) => error?.code === "MAIL_READ_ONLY" || error?.code === BOT_LIMIT_READ_ONLY;
