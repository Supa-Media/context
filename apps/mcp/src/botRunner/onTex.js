/**
 * Whether a bot is Tex's to run or the box's (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`). Both sides
 * ask here, so one message is never answered twice and never by nobody: the card says `system: tex` and chooses our own
 * models in the Worker, or a coding tool on its person's computer while `bots.turns-on-computers` is on for them too;
 * `bots.on-tex` is on for the bot's person, and Tex's own switch is on for them
 * (`TexRoutines.runWired`, the check its `botRun` makes). Everything else is the box's, as before.
 */

import { editsPinnedContext } from "../context/identity.js";
import engineChoice from "../../../../packages/shared/src/texContract/engineChoice.cjs";
import { flagOn } from "../flags.js";

const { engineLinesOf } = engineChoice;

export const BOTS_ON_TEX_FLAG = "bots.on-tex";

/** A bot's own turns on a computer (SUPA-367), for staff: it answers on that computer's own sign-in, as the bot runner's runs there do. */
export const TURNS_ON_COMPUTERS_FLAG = "bots.turns-on-computers";

const placeOnTex = (card) => {
  const { system, choice } = engineLinesOf(card?.props, "bot");
  return system === "tex" ? (choice?.place ?? null) : null;
};

/**
 * Whether the card moves its bot to Tex: only the exact word does, and only with our own models (`harness: pi`) or a
 * tool on a computer (`runs_on: computer`). Tex runs no box as a bot's own engine, so a card that names one, or can't be
 * read, stays where it is. Moving one bot back is this line too: `system: runner`. The card alone never decides: a
 * place that holds a session asks `onTexFor`, and the gate answers a message "today" while a switch is off.
 */
export const cardOnTex = (card) => ["worker", "computer"].includes(placeOnTex(card));
/** The same, for a bot on our own models alone: the one kind whose box is Tex's to start helpers in. */
export const cardOnOurModels = (card) => placeOnTex(card) === "worker";
/**
 * What a computer must be for a bot on Tex whose card allows no other place (`only_my_computers`), as `machinesForBot`
 * takes it, or null for any other bot: that one has our own models to answer when its computer is away.
 */
export function onlyComputerOf(card) {
  const { system, onlyMine, choice } = engineLinesOf(card?.props, "bot");
  if (system !== "tex" || onlyMine !== true || choice?.place !== "computer") return null;
  return { machineId: choice.computer, tool: choice.engine === "codex" ? "codex" : "claude", onlyOwn: true, kind: "turn" };
}
export const flagOnTex = (session) => flagOn(session, BOTS_ON_TEX_FLAG);
export const turnsOnComputersOn = (session) => ["bots.own-computers", BOTS_ON_TEX_FLAG, "bots.grant-per-run", TURNS_ON_COMPUTERS_FLAG].every((flag) => flagOn(session, flag));

/** Our cloud's box for a bot on Tex, for staff: it was only ever for our own bots, and is going away. */
export const HELPERS_BOX_FLAG = "bots.helpers-box";

/**
 * Whether Tex may start this person's bot's helpers in our cloud's box: every other person's run on a computer of their
 * own. A grant for each run too, or the box's own would end the one that asked for it.
 */
export const helpersBoxOn = (session) => [BOTS_ON_TEX_FLAG, "bots.grant-per-run", HELPERS_BOX_FLAG].every((flag) => flagOn(session, flag));

/** Whether this bot is Tex's for this person: its card, and every switch its place needs. */
export const onTexFor = (card, session) => flagOnTex(session) && (cardOnOurModels(card) || (cardOnTex(card) && turnsOnComputersOn(session)));

/**
 * Whether Tex runs bots, for staff or for anybody else: the rule its own staff flags read off a session, and it grants
 * nothing, because `botRun` judges the run's session itself. Throws when Tex could not be asked.
 */
export async function texRunsBots(env, staff) {
  if (typeof env?.TEXTING?.runWired !== "function") return false;
  return (await env.TEXTING.runWired({ run: "bot", staff }))?.on === true;
}

/** Why neither the box nor the runner on a computer starts this bot, or null. A Tex that can't be asked holds the run, which tries again. */
export async function heldForTex(card, session, env) {
  if (!onTexFor(card, session)) return null;
  try {
    return (await texRunsBots(env, editsPinnedContext(session))) ? "on tex" : null;
  } catch {
    return "workspace busy";
  }
}
