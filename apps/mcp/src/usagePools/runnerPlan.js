/**
 * How an applied usage plan reaches a bot's run (SUPA-240, requirements 4 and 8). It only re-orders the chain the card
 * already ranks: the assigned harness moves to the front, on the assigned model, with the assigned account preferred.
 * It never adds a harness or a login, so the rest of the card's chain stays as the failover floor, and a resting or
 * failing assignment falls through to it exactly as a card's own harness does (`signInSteps.js`).
 *
 * Plan-included usage only: a card that pays per token keeps its own model, so a plan never raises real spend.
 *
 * Off unless the run's person has flag `finance.usage-pools`; the sheet's kill row turns it off for the workspace.
 * Anything that cannot be read is no plan at all.
 */
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { flagOn } from "../flags.js";
import { readNoteBody } from "../botRunner/environment.js";
import { inForce, readApplied } from "./record.js";
import { USAGE_SHEET_PATH, readUsageSheet } from "./sheet.js";

export const USAGE_FLAG = "finance.usage-pools";
// The sign-ins whose usage is already paid for; a pasted key, or anything unknown, is left as the card says.
const SIGN_INS = new Set([botRunner.CLAUDE_SIGN_IN, botRunner.CHATGPT_SIGN_IN, botRunner.ANTIGRAVITY_SIGN_IN]);
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;

export const validUsageModel = (model) => typeof model === "string" && MODEL.test(model);

/** The bot's live assignment from the sheet's state, or null: killed, unassigned, or its pool can no longer take it. */
export function assignmentFor(state, bot) {
  if (state.kill) return null;
  const assignment = state.assignments.find((each) => each.bot === bot);
  if (!assignment || !validUsageModel(assignment.model)) return null;
  const pool = state.pools.find((each) => each.id === assignment.pool);
  if (!pool || !pool.enabled || pool.personal || !pool.allowedBots.includes(bot)) return null;
  if (pool.harness !== assignment.harness || pool.account !== assignment.account) return null;
  return { pool: pool.id, harness: assignment.harness, account: assignment.account, model: assignment.model };
}

export async function usageAssignmentFor({ store, session, readNote, bot }) {
  if (!flagOn(session, USAGE_FLAG)) return null;
  try {
    const source = await readNoteBody(readNote, store, session, USAGE_SHEET_PATH);
    if (source === null) return null;
    const read = readUsageSheet(source);
    if (read.error) return null;
    const { record } = await readApplied(store);
    return record === null ? null : assignmentFor(inForce(read.state, record), bot);
  } catch {
    return null;
  }
}

/**
 * `{order, primary, prefer}`: the chain with the assigned harness first. `primary` is the card's own harness's settings,
 * replaced by the assigned ones when they are the same harness. An assignment naming a harness the card does not rank
 * changes nothing. `resting` says the card's own harness was put behind its fallbacks (it rests after a failed or
 * limited run, or cannot start): a plan naming it keeps it there.
 */
export function orderForPlan({ order, primary, assignment, resting = false }) {
  const found = assignment && order.find((each) => each.harness === assignment.harness && SIGN_INS.has(each.billing));
  if (!found) return { order, primary, prefer: null };
  const planned = { ...found, model: assignment.model };
  return {
    order: resting && found === primary ? order.map((each) => (each === found ? planned : each)) : [planned, ...order.filter((each) => each !== found)],
    primary: found === primary ? planned : primary,
    prefer: { harness: assignment.harness, account: assignment.account },
  };
}
