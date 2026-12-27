/**
 * Which bot a check-in is for: the rule `orient/botCheck.js` judges it by.
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import { speakersOf } from "../tools/notes/botCards.js";
import { REFUSED, bindingsFor } from "./judgeBotCard.js";

const { mailJoinName } = areaBots;

/** What a check-in is told when its bot's card does not settle it. None names a path, and only the first says to try again. */
const REFUSAL_LINES = Object.freeze({
  [REFUSED.UNREAD]: "Couldn't read this bot's card, so it isn't checked in. Try again in a minute.",
  [REFUSED.UNSEEN]: "This connection can't see this bot's card, so it isn't checked in. Ask the bot's owner for access.",
  [REFUSED.UNFIT]: "This bot's card is encrypted or has a mistake in it, so it isn't checked in. Ask the bot's owner to fix the card.",
});

/** Each refusal as the log counts it. */
const LOGGED = Object.freeze({ [REFUSED.UNREAD]: "left_out", [REFUSED.UNSEEN]: "not_visible", [REFUSED.UNFIT]: "encrypted_or_mistaken" });

/**
 * Which bot this connection is when it is `rawBot`: its mail name, `{exclusive: true}` where the bot's managed runner
 * holds the mailbox, `{stale}` where it is bound under a name its card no longer signs, `{refused: line}` where the
 * card could not settle it, or null when it is not that bot. Only an answer over every card (`judgeBotCard.js`, asked
 * of the workspace object) says yes; a read that fails is tried once more.
 */
export async function boundAs(store, rawBot, boundOf) {
  const asked = String(rawBot ?? "").trim();
  if (asked === "") return null;
  let bound;
  try {
    bound = await boundOf(store);
  } catch {
    return null;
  }
  // A connection that is no such bot is told nothing about its card, so none is read.
  if (!Array.isArray(bound) || bindingsFor(bound, asked).length === 0) return null;
  const ask = { ask: "botCard", asked, bound: bound.map(({ bot, name }) => ({ bot, name })), owners: speakersOf(store), clientId: store.actor?.clientId ?? null };
  let reason = "unserved";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let verdict = null;
    try {
      const answer = await store.treeFacts?.(ask);
      verdict = answer?.served === true ? (answer.verdict ?? null) : null;
      reason = "unserved";
    } catch {
      reason = "failed";
    }
    if (typeof verdict?.bot === "string" && bound.some((each) => mailJoinName(each.bot) === verdict.bot)) return verdict.bot;
    if (verdict?.exclusive === true) return { exclusive: true };
    if (verdict?.stale) return { stale: verdict.stale };
    if (verdict?.none === true) return null;
    if (verdict?.refused === REFUSED.UNSEEN || verdict?.refused === REFUSED.UNFIT) return refused(store, verdict.refused, LOGGED[verdict.refused]);
    if (verdict?.refused === REFUSED.UNREAD) reason = LOGGED[REFUSED.UNREAD];
  }
  return refused(store, REFUSED.UNREAD, reason);
}

/** Counted with its reason, and no name or path. */
function refused(store, why, reason) {
  console.log(JSON.stringify({ event: "bot_check_in_refused", reason, workspaceId: store.actor?.workspaceId ?? null }));
  return { refused: REFUSAL_LINES[why] };
}
