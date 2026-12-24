/**
 * `manage area { bot_logins: true }`: how many bot logins this workspace holds, of how many it can, and what the last
 * clearing of ended connections found (`workspaceStore/botLogins.js`). Owner only, from their own connection. Counts
 * alone: never a bot, a person or a connection, so the answer can't say who signs in here.
 */

import { objectReader } from "../../store/objectLookup.js";
import { toolError, toolText } from "../results.js";

const NOT_YOURS = "Only an owner can count a workspace's bot logins, from their own connection. Nothing was read.";

export async function toolBotLogins(store, scope, raw, { reader = objectReader } = {}) {
  if (raw !== true) return toolError("invalid: bot_logins takes true. Pass it alone.");
  if (scope !== "private" || store?.actor?.role !== "owner" || store.actor.groupChat === true) return toolError(NOT_YOURS);
  const read = reader(store?.objectReading ?? {});
  const ask = read?.client?.mail?.logins;
  const answer = typeof ask === "function" ? await ask({ ...read.judged }).catch(() => null) : null;
  if (answer?.served !== true) return toolError("Not read: the workspace could not answer just now. Ask again in a moment.");
  if (answer.ok !== true) return toolError(NOT_YOURS);
  const { logins, limit, cleared } = answer;
  const last = cleared ? ` The last clearing of ended connections, at ${new Date(cleared.at).toISOString()}, went from ${cleared.before} to ${cleared.after}.` : " Ended connections have not been cleared here yet.";
  return toolText(`${logins} of ${limit} bot logins are in use.${last}`);
}
