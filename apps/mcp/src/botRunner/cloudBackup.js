/**
 * Cloudflare as the backup of a bot held to a server (Seyi, 2026-12-27; docs/decisions/app-and-console/server-boxes.md,
 * "Cloudflare answers while the server is away").
 *
 * A card that says `computer_backup: cloudflare` beside `only_my_computers: on` has its messages answered in the bot
 * runner's box while its computer is away, with the card's own coding tool and its person's own plan. Our own models are
 * never used, because `only_my_computers` stays on.
 *
 * - **Away** is silence: nothing from any computer the card allows for five minutes (`workspaceStore/serverWatch.js`
 *   `awaySince`). A runner says how it is every minute, and a reconnection takes seconds. One that is connected and full
 *   is not away: its work waits for room there.
 * - **Asked twice.** Where a message goes is decided as it is handed over (`texBots.js` `giveToTex`), and again as the box
 *   starts (`gate.js`), so a server that came back in between leaves the box off. A run already going there finishes.
 * - **Nothing stays on.** The box closes when its run ends, whatever the card's `warm_minutes` says.
 */

import { call as callMachines } from "../machines/jobCalls.js";
import { awayLongEnough, backupCardOf, onlyComputerOf } from "./onTex.js";
import { callRunner, runnerBound } from "./runnerClient.js";

/** The runner's states with a run going (`infra/bot-runner/src/runner.js`). */
export const BOX_AT_WORK = new Set(["running", "finishing"]);

/** The computers its card allows, by the rule that starts a turn: `{machines, awaySince}`, or null when nobody can say. */
export async function askComputers(ask, env, workspaceId, want) {
  const answer = await Promise.resolve(ask(env, workspaceId, "ws.machine.forBot", want)).catch(() => null);
  return answer?.ok === true && Array.isArray(answer.machines) ? answer : null;
}

/**
 * The card this bot's box runs in its computer's place now, or null for a box that starts nothing. A run going there goes
 * on when the computer is back, because its credentials are asked for again on the way. "unread" when nobody can say.
 */
export async function backupNow(env, { workspaceId, bot, session, card }, { machines = callMachines, now = Date.now } = {}) {
  const backup = backupCardOf(card);
  if (backup === null) return null;
  const looked = await askComputers(machines, env, workspaceId, { bot: { ownerId: session.actorUserId, name: bot }, ...onlyComputerOf(card) });
  if (awayLongEnough(looked, now())) return backup;
  const status = runnerBound(env) ? await callRunner(env, "/status", { workspaceId, bot }) : null;
  if (BOX_AT_WORK.has(status?.state)) return backup;
  return looked === null || typeof status?.state !== "string" ? "unread" : null;
}
