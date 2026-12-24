/**
 * Whether a bot is Tex's to run or the box's (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`). Both sides
 * ask here, so one message is never answered twice and never by nobody: the card says `system: tex` and chooses our own
 * models in the Worker, `bots.on-tex` is on for the bot's person, and Tex's own switch is on for them
 * (`TexRoutines.runWired`, the check its `botRun` makes). Everything else is the box's, as before.
 */

import { editsPinnedContext } from "../context/identity.js";
import engineChoice from "../../../../packages/shared/src/texContract/engineChoice.cjs";
import { flagOn } from "../flags.js";

const { engineLinesOf } = engineChoice;

export const BOTS_ON_TEX_FLAG = "bots.on-tex";

/**
 * Whether the card moves its bot to Tex: only the exact word does, and only with our own models (`harness: pi`, not held
 * to the person's computers). Tex runs no other engine for a bot yet, so a card that names one, or can't be read, stays
 * where it is. Moving one bot back is this line too: `system: runner`.
 */
export function cardOnTex(card) {
  const { system, choice } = engineLinesOf(card?.props, "bot");
  return system === "tex" && choice?.place === "worker";
}
export const flagOnTex = (session) => flagOn(session, BOTS_ON_TEX_FLAG);

/**
 * Whether Tex runs bots, for staff or for anybody else: the rule its own staff flags read off a session, and it grants
 * nothing, because `botRun` judges the run's session itself. Throws when Tex could not be asked.
 */
export async function texRunsBots(env, staff) {
  if (typeof env?.TEXTING?.runWired !== "function") return false;
  return (await env.TEXTING.runWired({ run: "bot", staff }))?.on === true;
}

/** Why the box starts nothing for this bot, or null. A Tex that can't be asked holds the run, which tries again. */
export async function heldForTex(card, session, env) {
  if (!cardOnTex(card) || !flagOnTex(session)) return null;
  try {
    return (await texRunsBots(env, editsPinnedContext(session))) ? "on tex" : null;
  } catch {
    return "workspace busy";
  }
}
