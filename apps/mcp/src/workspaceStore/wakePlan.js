/**
 * What a bot woken for the work it already has is shown (SUPA-325). Seyi, 2026-12-24: "lets be sure to tell them why they
 * were woken up, and prompt them how to unblock things", and "we can even programatically construct the wake prompt based
 * on the different open items we see".
 *
 * Each open row is put under one kind by what it waits on. The runner turns the kinds that are there into the run's
 * instructions (`infra/bot-runner/src/wakePrompt.js`), so the advice for a kind is said only when there is a row of it:
 *
 *   yours     a row the bot can act on now
 *   decision  a yes or an answer it needs: a brief's approval, or anything that waits on a person
 *   assist    an ask or approval on the person this bot assists: it waits on this bot, not on them
 *   bot       an answer or a review it needs from another bot, or its own review step
 *   code      a code step, or work waiting on a pull request
 *   verify    a live step, or a wait for a date
 *   close     a project with nothing left open that nobody closed
 *
 * It holds task ids, paths, names and times. Never a subject or a line of mail.
 *
 * A waiting row is planned here so a run woken for it can unblock it. The hourly look starts one such run, then
 * leaves the same waiting rows alone until a new one joins them (SUPA-459).
 */

import { foldStatus } from "../lists/statuses.js";

export const PLAN_KINDS = Object.freeze(["yours", "decision", "assist", "bot", "code", "verify", "close"]);
/** Rows of one kind named in the prompt; the rest are counted. */
export const MAX_ROWS = 6;
/** Work nobody means to do now: an owner is not asked about it. */
const LATER = new Set(["idea", "next", "planned", "todo", "to do", "backlog", "not started", "on hold", "paused", "parked", "deferred"]);
const STEPS = { brief: "decision", fields: "yours", code: "code", ux: "bot", qa: "bot", live: "verify" };

const short = (value, max) => String(value).slice(0, max);
const person = (name) => typeof name === "string" && name.startsWith("@");

/** The kind a task of the work list is of, or null for one there is nothing to do about. */
export function kindOf(task) {
  if (task.disposition === "info" || task.kind === "held") return null;
  if (task.kind === "for_person" || task.via?.length > 0) return "assist";
  const step = task.step === undefined ? undefined : STEPS[String(task.step).toLowerCase()];
  if (task.kind === "doc" && step !== undefined) return step;
  if (task.kind === "project") {
    // It waits on an overloaded bot, and this one is to hand it to a free one (`shareWork.js`).
    if (task.overloaded) return "yours";
    // Its lowest owner is to assign it (`ownedProjects.js`), however far off the work is.
    if (task.unassigned === true && task.disposition === "actionable") return "yours";
    if (LATER.has(foldStatus(task.status))) return null;
    if (task.holds === false) return "bot";
    if (task.blocker) return person(task.blocker.owner) ? "decision" : "bot";
    // Its open step has a row of its own.
    return task.step || task.due ? null : "close";
  }
  if (task.kind === "sent") return "bot";
  if (task.disposition !== "waiting") return "yours";
  if (person(task.blocker?.owner)) return "decision";
  return task.blocker?.owner ? "bot" : "verify";
}

/** `{ kind: { count, rows: [{ id, note, thread?, step?, on?, due? }] } }`, the kinds with a row only, soonest due first. */
export function planOf(tasks) {
  const plan = {};
  const sorted = [...tasks].sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || (a.id < b.id ? -1 : 1));
  for (const kind of PLAN_KINDS) {
    const mine = sorted.filter((task) => kindOf(task) === kind);
    if (mine.length === 0) continue;
    plan[kind] = {
      count: mine.length,
      rows: mine.slice(0, MAX_ROWS).map(({ id, note, thread, step, blocker, bot, due }) => ({
        // As long as the runner takes them (`wakePrompt.js` `planOf`).
        id, note: short(note ?? "", 300),
        ...(thread ? { thread: short(thread, 80) } : {}),
        ...(step ? { step: short(step, 40) } : {}),
        ...(blocker?.owner || bot ? { on: short(blocker?.owner ?? bot, 80) } : {}),
        ...(Number.isFinite(due) ? { due } : {}),
      })),
    };
  }
  return plan;
}
