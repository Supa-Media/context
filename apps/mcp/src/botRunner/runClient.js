/**
 * Whose run a grant is, from its client id alone (`apps/convex/functions/lib/botRunGrants.ts`): the bot's own run, or a
 * helper's. The control plane writes the mark as it mints, so no call can claim or drop it.
 *
 * A helper works on a grant of its bot, and reads and writes notes as that bot. It is never the bot where a door asks
 * "is this the bot?": `botOfClient` is null for it, so it can't start, message or end a helper, mint a grant, reach the
 * bot's chats, or spend on Tex's models. A door added later that asks the same way refuses it too.
 */

const RUN_CLIENT = /^context_bot_runner_([a-z0-9][a-z0-9-]{0,39})$/;
const HELPER_CLIENT = /^context_bot_runner_([a-z0-9][a-z0-9-]{0,39})\.helper$/;

/** The mail name of the bot whose own run holds this client id, or null for anyone else, a helper of its included. */
export const botOfClient = (clientId) => RUN_CLIENT.exec(typeof clientId === "string" ? clientId : "")?.[1] ?? null;

/** The mail name of the bot whose helper holds this client id, or null. */
export const helperOfClient = (clientId) => HELPER_CLIENT.exec(typeof clientId === "string" ? clientId : "")?.[1] ?? null;
