/**
 * A bot never raises the daily limit on its own card (`workspaceStore/cardLimitCheck.js`), said by the gateway before a
 * whole-note save. The object holds the same check; this one also covers a save the object hands back to the gateway.
 */

import { boundBotsOf } from "../../mail/boundBot.js";
import { BOT_LIMIT_READ_ONLY, botOfRunClient, cardLimitRefused, raisesLimit } from "../../workspaceStore/cardLimitCheck.js";
import { seatChangeRefusal } from "./personSeat.js";

/** The refusal's words, or null when the save may go. Which bots the connection is, is asked only for a raise. */
export async function cardLimitRefusal(store, path, content, storedBody) {
  if (!raisesLimit(storedBody, content)) return null;
  const run = botOfRunClient(store?.actor?.clientId);
  const bound = await boundBotsOf(store);
  return cardLimitRefused({ path, stored: storedBody, next: content, bots: [...(run === null ? [] : [run]), ...bound.map((each) => each.bot)] })?.message ?? null;
}

/** What a whole-note save may not change on a person's or a bot's card: a delegate seat (SUPA-194), then a daily limit. */
export const cardRefusal = async (store, path, content, storedBody) =>
  (await seatChangeRefusal(store, path, content, storedBody)) ?? (await cardLimitRefusal(store, path, content, storedBody));

/** Whether the workspace object refused the save for good, by its memo check or its daily limit check. */
export const refusedByObject = (error) => error?.code === "MAIL_READ_ONLY" || error?.code === BOT_LIMIT_READ_ONLY;
