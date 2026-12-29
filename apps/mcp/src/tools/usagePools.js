/**
 * `usage_pools` (`manage` action `usage_pools`): the company's AI plans, what each bot's models are rated, the setup
 * suggested from them, and the plan applied to bots (SUPA-240, `projects/model-usage-pools` in @supa). This is the one
 * writer of Finance's sheet (`usagePools/sheet.js`); the bot runner only reads it.
 *
 * Behind the `finance.usage-pools` flag, off by default. Changing anything is Finance's: a workspace owner from their own
 * connection, or a bot bound to it that holds the finance area. Another bot, a group chat and a turn that read something
 * untrusted are refused.
 *
 * The tool works from its own record's pools and ratings (`usagePools/record.js`), never the sheet's, and from the
 * assignments still in force: one stopped by hand in the sheet is dropped at the next change, not written back. A change
 * saves in three steps so that a failure starts nothing: the record takes what the change stops, then the sheet is saved,
 * then the record takes the rest.
 *
 * `apply` is test-then-switch: a bot moves only when its card ranks the harness and that very
 * account is connected and not resting. That check opens no model, so the run itself is the real test, and a failure
 * falls through the card's own chain.
 */
import botRunner from "../../../../packages/shared/src/botRunner.cjs";
import { runnerCard } from "../botRunner/cards.js";
import { environmentOf } from "../botRunner/environment.js";
import { environmentSignInFacts, ownSignInPresent } from "../botRunner/environmentSignIns.js";
import { vaultFor } from "../botRunner/workspaceEnvironments.js";
import { boundBotsOf } from "../mail/boundBot.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { TEXTS_GROUP_CLIENT_ID } from "../machines/reach.js";
import { USAGE_CHANGES, applyPlan, suggestedSetup } from "../usagePools/actions.js";
import { inForce, readApplied, sameAssignment, writeApplied } from "../usagePools/record.js";
import { USAGE_FLAG, assignmentFor } from "../usagePools/runnerPlan.js";
import { USAGE_SHEET_PATH, plannerBots, readUsageSheet, writeUsageSheet } from "../usagePools/sheet.js";
import { whatIfUsage } from "../usagePools/whatIf.js";
import { flagOn } from "../flags.js";
import { toolError, toolText } from "./results.js";
import { toolReadNote } from "./notes/read.js";
import { toolWriteNote } from "./notes/write.js";

const { runSettings, fallbacksOf, sharesAccounts } = botRunner;
const FINANCE_ABOUT = "organization/areas/finance/about.md";
const OFF = "Usage pools is off. Staff turn on the finance.usage-pools flag in the console's Features tab.";
const NOT_FINANCE = "Not changed: usage pools are Finance's. Only a workspace owner, or the bot that holds the finance area, may change them; ask it.";
const NOT_SAVED = "Nothing new is in force; what this change stops may already be stopped. A bot whose assignment was changing runs as its card says until it is applied again.";
const HAND_EDITED = "The sheet's pools or ratings were edited by hand. Those edits are not used, and the next change writes over them: make them with op set, read or rate.";
const textOf = (result) => (result?.content ?? []).map((part) => part?.text ?? "").join("");
const json = (value) => toolText(JSON.stringify(value));

/** `{body, etag}`, `{body: null}` when there is no such note, or `{error}`. */
async function open(store, scope, rules, overrides, path) {
  const result = await toolReadNote(store, scope, rules, overrides, path);
  const all = textOf(result);
  if (result.isError) return /not found|^no note/i.test(all) ? { body: null } : { error: all };
  const split = all.indexOf("\n\n");
  return { body: split === -1 ? "" : all.slice(split + 2), etag: /^etag:\s*(\S+)/m.exec(split === -1 ? all : all.slice(0, split))?.[1] };
}

async function mayChange(store, scope, rules, overrides, session) {
  if (session?.role !== "owner" || !hasScope(session, SCOPE_WRITE) || session.actorClientId === TEXTS_GROUP_CLIENT_ID) return NOT_FINANCE;
  if (session.egress?.ledger?.untrusted === true) return "Not changed: this turn read something untrusted. Ask again in a new turn that hasn't.";
  let bots;
  try {
    bots = await boundBotsOf(store);
  } catch {
    return "Not changed: who is calling could not be checked. Try again in a minute.";
  }
  if (bots.length === 0) return null;
  const about = await open(store, scope, rules, overrides, FINANCE_ABOUT);
  const holder = /^owner:\s*["']?@?([^"'\n]+)/m.exec(about.body ?? "")?.[1]?.trim().toLowerCase().replace(/\s+/g, "-") ?? "finance";
  return bots.some((each) => each.bot === holder) ? null : NOT_FINANCE;
}

/** Whether `candidate` could start right now: its card ranks the harness and that account is there and not resting. */
export async function probeCandidate(store, session, pool, candidate, { findCard = runnerCard, readNote, env, callWorkspace } = {}) {
  const card = await findCard(store, candidate.botId);
  if (!card?.mine) return false;
  const ranked = [runSettings(card.props), ...fallbacksOf(card.props)].some((each) => each.harness === pool.harness);
  if (!ranked) return false;
  if (pool.account === "own") return (await ownSignInPresent(store, candidate.botId, pool.harness)) === true;
  const read = readNote ?? ((target, scope, path) => import("./dispatch.js").then((dispatch) => dispatch.readNoteForGateway(target, scope, path)));
  const picked = await environmentOf(card, { store, session, readNote: read, env, callWorkspace });
  if (picked.skip || !picked.environment?.name) return false;
  // The card's sharing rule, as the run applies it (`signInSteps.js`): a card that does not share runs its own
  // sign-in while it has one, so an environment account assigned to it would be ignored.
  if (!sharesAccounts(card.props) && (await ownSignInPresent(store, candidate.botId, pool.harness)) !== false) return false;
  const facts = await environmentSignInFacts(vaultFor(store, picked.environment.payer), picked.environment.name);
  return facts.find((each) => each.harness === pool.harness)?.accounts.some((each) => each.account === pool.account && !each.resting) === true;
}

/** A bot's assignment that its pool can still take, kill aside. */
const usable = (state) => state.assignments.filter((each) => assignmentFor({ ...state, kill: false }, each.bot) !== null);

/** The record's pools and ratings, with the assignments the sheet has not stopped. */
function trustedState(sheet, record) {
  const live = inForce(sheet, record);
  const state = { kill: live.kill, pools: record?.pools ?? [], ratings: record?.ratings ?? [], assignments: [] };
  return { ...state, assignments: usable({ ...state, assignments: usable(live) }) };
}

const configOf = ({ pools, ratings }) => writeUsageSheet({ kill: false, pools, ratings, assignments: [] });

function answerRead(op, state, args, now, handEdited) {
  const warnings = handEdited ? [HAND_EDITED] : [];
  if (op === "list") {
    const { alerts } = suggestedSetup(state, now);
    return json({ kill: state.kill, pools: state.pools.map(({ companyOwned, ...pool }) => pool), ratings: state.ratings, assignments: state.assignments, alerts: [...warnings, ...alerts] });
  }
  if (op === "plan") {
    const { plan, alerts } = suggestedSetup(state, now);
    return json({ plan, alerts: [...warnings, ...alerts] });
  }
  try {
    const found = whatIfUsage({
      pools: state.pools, bots: plannerBots(state), now,
      changes: (Array.isArray(args.changes) ? args.changes : []).map((each) => ({
        poolId: each?.pool,
        windowIndex: state.pools.find((pool) => pool.id === each?.pool)?.windows.findIndex((window) => window.name === each?.window) ?? -1,
        pointsPerHour: each?.points_per_hour,
      })),
    });
    return json(found);
  } catch (error) {
    return toolError(`what_if: ${error.message}. Each change is { pool, window, points_per_hour } for a window with a current reading and rate.`);
  }
}

export async function toolUsagePools(store, scope, rules, overrides, args = {}, session = null, { now = Date.now(), probe, env = store.env, callWorkspace, findCard, readNote } = {}) {
  if (!flagOn(session, USAGE_FLAG)) return toolError(OFF);
  const op = args?.op;
  const reads = op === "list" || op === "plan" || op === "what_if";
  if (!reads && op !== "apply" && !Object.hasOwn(USAGE_CHANGES, op ?? "")) {
    return toolError(`op is one of list, set, read, remove, rate, plan, what_if, apply, clear, kill.`);
  }
  if (!reads) {
    const refused = await mayChange(store, scope, rules, overrides, session);
    if (refused) return toolError(refused);
  }
  // One retry: another change landing between the read and the save is read again, never written over.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const opened = await open(store, scope, rules, overrides, USAGE_SHEET_PATH);
    if (opened.error) return toolError(`The usage sheet can't be read: ${opened.error}`);
    const read = readUsageSheet(opened.body);
    if (read.error) return toolError(`Nothing done: ${USAGE_SHEET_PATH} is broken (${read.error}). Fix that sheet first.`);
    const applied = await readApplied(store);
    const state = trustedState(read.state, applied.record);
    const handEdited = configOf(read.state) !== configOf(state);
    if (reads) return answerRead(op, state, args, now, handEdited);
    const by = session.actorUserId ?? "owner";
    const changed = op === "apply"
      ? await applyPlan(state, args, { now, by, probe: probe ?? ((pool, candidate) => probeCandidate(store, session, pool, candidate, { env, callWorkspace, findCard, readNote })) })
      : USAGE_CHANGES[op](state, args, { now });
    if (changed.error) return toolError(changed.error);
    // An assignment its pool can no longer take is dropped, so a later change to the pool cannot bring it back.
    const next = { ...changed.state, assignments: usable(changed.state) };
    // 1. Only what this change stops: the old pools and ratings, and no assignment that is new or different.
    const claim = await writeApplied(store, {
      ...state,
      kill: applied.record?.kill === true || next.kill,
      assignments: state.assignments.filter((each) => next.assignments.some((kept) => sameAssignment(kept, each))),
    }, applied.etag);
    if (!claim) continue;
    // 2. The sheet. Until step 3, nothing new in it is in force.
    let written;
    try {
      written = await toolWriteNote(store, scope, rules, overrides, {
        path: USAGE_SHEET_PATH, content: writeUsageSheet(next), ...(opened.etag ? { expected_etag: opened.etag } : {}),
      });
    } catch {
      return toolError(`Not saved: the sheet could not be written. ${NOT_SAVED}`);
    }
    if (written.isError) {
      if (textOf(written).startsWith("conflict")) continue;
      return toolError(`Not saved: ${textOf(written)} ${NOT_SAVED}`);
    }
    // 3. The rest.
    if (await writeApplied(store, next, claim.etag)) return toolText(handEdited ? `${changed.said}\n${HAND_EDITED}` : changed.said);
  }
  return toolError(`Not saved: usage pools kept changing. ${NOT_SAVED} Try again in a moment.`);
}
