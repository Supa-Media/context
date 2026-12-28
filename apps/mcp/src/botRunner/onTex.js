/**
 * Whether a bot is Tex's to run or the box's (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`). Both sides
 * ask here, so one message is never answered twice and never by nobody: the card says `system: tex` and chooses our own
 * models in the Worker, or a coding tool on its person's computer, and
 * Tex's own switch is on for them (`TexRoutines.runWired`, the check its `botRun` makes). Everything else is the box's, as before.
 */

import { editsPinnedContext } from "../context/identity.js";
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import engineChoice from "../../../../packages/shared/src/texContract/engineChoice.cjs";

const { engineLinesOf } = engineChoice;
const { runsOnCloudflare } = botRunner;

const placeOnTex = (card) => {
  const { system, choice } = engineLinesOf(card?.props, "bot");
  return system === "tex" ? (choice?.place ?? null) : null;
};

/**
 * Whether the card moves its bot to Tex: only the exact word does, and only with our own models (`harness: pi`) or a
 * tool on a computer (`runs_on: computer`). Tex runs no box as a bot's own engine, so a card that names one, or can't be
 * read, stays where it is. Moving one bot back is this line too: `system: runner`. The gate
 * answers a message "today" while Tex's own switch is off.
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

/** How long its computer has said nothing before Cloudflare answers for it (`cloudBackup.js`). */
export const BACKUP_AFTER_MS = 5 * 60 * 1000;

/** The card as its backup box reads it, or null for a bot with no such backup, or whose tool no box here can start. */
export function backupCardOf(card) {
  if (card?.props?.computer_backup !== "cloudflare" || onlyComputerOf(card) === null) return null;
  const props = { ...card.props, runs_on: "cloudflare", warm_minutes: "0" };
  return runsOnCloudflare(props) ? { ...card, props } : null;
}

/** Whether the computers `answer` (`ws.machine.forBot`) looked at have been away long enough for the box. */
export const awayLongEnough = (answer, now = Date.now()) => Number.isSafeInteger(answer?.awaySince) && now - answer.awaySince >= BACKUP_AFTER_MS;

/**
 * Whether Tex may start this person's bot's helpers in our cloud's box. For our own bots alone, by the rule Tex's staff
 * switches read: their person is an owner or editor of `@context-lc`. No switch opens it to anybody
 * else, whose helpers run on a computer of their own.
 */
export const helpersBoxOn = (session) => editsPinnedContext(session);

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
  if (!cardOnTex(card)) return null;
  try {
    return (await texRunsBots(env, editsPinnedContext(session))) ? "on tex" : null;
  } catch {
    return "workspace busy";
  }
}
