// What a refused `work` command says to do next (`work.mjs`). Copied into the box beside it (`Dockerfile`).
import { WAITS_ON, WHICH } from "./blockers.mjs";

/** A work refusal in the words of the coordinator's own tools: it has no shell to run `work` in. */
const threadHints = new Map([
  ["Stale", "That key isn't in your work list now. Use check_work and copy the key exactly."],
  ["Stale claim", "That work changed or was already answered since the thread took it."],
  ["Unavailable", "A thread already has that work."],
  ["No claim", "No thread holds that work. Use check_work."],
  ["Helper running", "That thread is still working. Nudge it, stop it, or wait for it to end."],
  ["Helper limit", "Every thread slot is busy. The work stays on your list; you are woken when a thread ends."],
  ["Build limit", "As many threads are on code as this box allows. The work stays on your list; you are woken when one ends."],
  ["Late", "This run is nearly over and starts no more threads. The work stays on your list for the next run, which starts by itself."],
  ["Late large", "Too late in this run to start a large task: the 2-hour stop would cut it off. It stays on your list for the next run."],
  ["Evidence required", "Say in a few words what proves it: a link, a run, a reply."],
  ["Blocker required", `A blocker names one thing it waits on: waits_on (${WAITS_ON.join(", ")}), which (${WHICH}), a deadline (YYYY-MM-DD) and what was tried. If it waits on none of those, it isn't blocked: leave it on your list.`],
  ["Thread name", "Give the thread a short name and a brief that says what to do."],
  ["No thread", "There is no such running thread. Use check_work for their ids."],
  ["Can't nudge", "Threads on this harness can't be messaged while they work. Stop it and start it again with the new brief."],
  ["Thread full", "That thread has as many rows as one takes. Start another thread for these."],
  ["Can't stop", "Threads on this harness can't be stopped from here."],
]);
const coordinatorHint = (message) => threadHints.get(message) ?? "Context didn't answer. Try once more, or leave it for your next wake.";

/** A large task started later than this is mostly cut off at the 2-hour stop, so it waits for the next run. Urgent work doesn't. */
export const LAST_LARGE_DISPATCH_MS = 75 * 60_000;

/** The rows a timed wake named (`wakePrompt.js`), by task id, from RUN_WOKEN; none in any other run. */
export const wokenIds = (value = process.env.RUN_WOKEN) => String(value ?? "").split(",").filter((id) => /^[0-9a-f]{1,24}$/.test(id));

/**
 * A row this run was woken for that waits on somebody or something, as one to look into. Without it a run woken only to
 * unblock had an empty list and ended before a model started (Growth Lead, 2026-12-24: six runs in 40 minutes). The
 * final read counts none (`work.mjs` "end"), so a row still waiting starts no follow-up run.
 */
export const wokenFor = (state, task) =>
  task.disposition === "waiting" && task.state !== "accepted" && state.woken?.includes(task.id) ? { ...task, disposition: "review" } : task;

// CLI errors can come from the filesystem, network or workspace. Never print their text.
const hints = new Map([
  ["No claim", "No matching claim. Run work claimed and copy its exact claim field. Only for new assignments, claim the key from work list before dispatch."],
  ["Stale claim", "Run work claimed. Once its helper stops, use work retry OLD_KEY with the reason. Recheck current work and previous results before dispatch."],
  ["Stale", "The key is stale or settled. Run work overview and copy the exact claim field, including its version."],
  ["Unavailable", "Task already claimed. Run work claimed. Wait for its helper and pick a different independent task."],
  ["Helper running", "Check work helpers and wait for the helper to exit before recording outcomes."],
  ["Build limit", "As many helpers are on code steps as this box allows at once. Dispatch that code step after one of their outcomes is recorded, and dispatch other work now."],
  ["Helper limit", "All helper groups are busy. Run work claimed, then finish recording every outcome in a group before claiming another."],
  ["Evidence required", "Include concrete evidence in a quoted argument of at least eight characters. Keep the current claim."],
  ["Blocker required", `Use work blocked KEY KIND "which one" "deadline" "what you tried and the Context record". KIND is one of ${WAITS_ON.join(", ")}. Which one is, for a ${WHICH}. If it waits on none of those, it isn't blocked. Record a blocker only after trying the step yourself. Deadline must be YYYY-MM-DD or YYYY-MM-DDTHH:mm:ssZ (optionally with milliseconds). Keep the current claim.`],
  ["Size", "Name a group's class once, before its keys: work dispatch large KEY KEY + small KEY. Classes are small, medium and large."],
  ["Fast path", "This run answers a person's messages only, with no helpers: claim each row, reply in its thread yourself, then record it. Hand longer digging on with work retry KEY 'what remains'; the follow-up run takes it."],
  ["Short run", "This run is past 15 minutes and takes only people's messages now. Finish what you have claimed, record every outcome, save MEMORY.md and end your turn; the next run starts right away and takes this row."],
  ["Late", "No new helper groups this late in the run. Keep waiting with work helpers until it says wrap up, record every finished outcome, save MEMORY.md and end your turn; the next run picks up the rest."],
  ["Late large", "Too late in this run for a large group: the 2-hour stop would cut it off. Leave it for the next run; small and medium work can still start."],
  ["Lock files", "heavy-lock: cannot open the lock files; the dispatch did not run. Keep working on what you hold and try again in a minute."],
  ["Limit", "Use work overview, or work list --limit N with a limit from 1 to 50."],
  ["Unknown command", "Use work overview, budget, list, dispatch, thread, add, nudge, stop, helpers, claim, claimed, verified, blocked, retry, wait or refresh."],
]);

export function correctiveHint(error) {
  // A refusal that carries its own words (SUPA-317's "Light helpers full (10 of 10 ...)", SUPA-473's "Hand it over: ...").
  if (["Light full", "Hand it over", "Keep it", "Blocker refused"].includes(error?.message) && typeof error.hint === "string") return error.hint;
  if (process.env.COORDINATOR === "1") return coordinatorHint(error?.message);
  return hints.get(error?.message) ?? "Inbox unavailable. Retry work refresh --overview before deciding the inbox is empty. Keep existing claims.";
}

/**
 * Throws the gateway's refusal to block a held project on another bot or a person (`apps/mcp/src/workspaceStore/projectHandoff.js`,
 * SUPA-473). It is thrown before the block is saved, so the claim stands and the bot is told what to do instead. Any
 * other error is given back.
 */
export function handedOver(error) {
  const said = ["Hand it over", "Keep it"].find((words) => String(error?.detail ?? "").startsWith(`${words}:`));
  if (said) throw Object.assign(Error(said), { hint: error.detail });
  return error;
}

/**
 * Saves a settled comment in Context, and what `work` says when it did not take. A comment that asks nothing has no reply
 * to close it, so without this it came back on every run (Closer and Bug Basher, 2026-12-24: each woken again for five
 * they had settled).
 */
export async function settleComment(call, claim) {
  const [id, version] = claim.split(":");
  try {
    const answer = await call({ block: { id, version, done: true } });
    return answer?.settled === true ? "" : " (for this run only: a person's comment, or one asked of a position, is settled by a reply in its thread)";
  } catch {
    // The bot's own reply answers it too, and then the row is gone: nothing is lost by not saving.
    return "";
  }
}

/** Why an inbox read failed, as one word the runner keeps (`inbox-error`). */
export function inboxCode(error) {
  if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 600) return "http-" + error.status;
  if (error?.name === "TimeoutError") return "timeout";
  if (error?.message === "Work changed") return "changed";
  if (error?.message === "Check-in unavailable") return "unavailable";
  if (error?.name === "TypeError" && error?.message === "fetch failed") return "network";
  if (error?.name === "SyntaxError" || ["Missing work snapshot", "Invalid task", "Invalid work page", "Incomplete work snapshot"].includes(error?.message)) return "invalid";
  return "unavailable";
}

export function prioritizeProjects(ordered, isUrgent, rank) {
  // Only reorder project slots. Keep urgent and unrelated inbox rows in place.
  // Stable sorting preserves existing deadline and step order for equal priorities.
  const project = t => !isUrgent(t) && (t.kind === "project" ||
    (t.kind === "doc" && t.step && /[/.]lifecycle\.csv$/.test(t.note)));
  const projects = ordered.filter(project).sort((a, b) => rank(a) - rank(b));
  let index = 0;
  return ordered.map(t => project(t) ? projects[index++] : t);
}
