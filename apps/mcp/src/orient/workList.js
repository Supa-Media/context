/** A snapshot of the bound bot's visible check-in. The event cursor catches new mail,
 * but an existing project's state can change without mail. Hash both independently.
 * Identifiers are for reconciliation only. They never grant access to a note.
 */
import { interactionOf } from "../../../../packages/sdk/interactions.js";
import { guidanceQuote } from "../projects/decisionGuidance.js";
import { forPersonHow } from "./forPeople.js";
import { shortWords } from "../workspaceStore/lifecycleAsks.js";
import { HELD_UNTIL } from "../workspaceStore/ownedProjects.js";
import { toolError, toolText } from "../tools/results.js";

const encoder = new TextEncoder();
const maxGuidancePathLength = 1024;
const DEFAULT_PAGE_SIZE = 20;
const MANAGED_PAGE_SIZE = 200;
const MAX_PAGE_BYTES = 128 * 1024;
async function fingerprint(value) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes, 0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

const blockedState = (state) => typeof state === "string" && /^(blocked|failed)\b/i.test(state.trim());

function blockerOf(item, due) {
  const step = item.lifecycle;
  if (item.holds === false && typeof item.assignee === "string" && item.assignee !== "") {
    // The project's one holder is someone else (`ownedProjects.js` One holder): it waits on them.
    const owner = shortWords(item.assignee, 80) || null;
    const fields = { owner, doneWhen: HELD_UNTIL, due: Number.isFinite(item.blocker?.due) ? item.blocker.due : Number.isFinite(due) ? due : null };
    return { ...fields, needsTriage: Object.keys(fields).filter((key) => fields[key] === null) };
  }
  if (!step?.unblock?.blocked && !step?.roles?.includes("waiting") &&
      ![step?.state, item.state, item.status].some(blockedState)) return null;
  const owner = step ? step.owner : item.blocker?.owner ?? item.owner;
  const doneWhen = step ? step.doneWhen ?? step.unblock?.doneWhen : item.blocker?.doneWhen ?? item.doneWhen;
  const deadline = item.blocker ? item.blocker.due : due;
  const fields = {
    owner: typeof owner === "string" ? shortWords(owner, 80) || null : null,
    doneWhen: typeof doneWhen === "string" ? shortWords(doneWhen) || null : null,
    due: Number.isFinite(deadline) ? deadline : null,
  };
  return { ...fields, needsTriage: Object.keys(fields).filter((key) => fields[key] === null) };
}

function disposition(kind, item, blocker) {
  if (kind === "board" || kind === "handover" || (kind === "comment" && item.ask === false)) return "info";
  // An ask another bot is late on is the asker's to move, until it writes in that thread after the due time
  // (`workspaceStore/asks/answerBy.js`). Every other ask it sent only waits.
  if (kind === "sent") return item.chase === true ? "actionable" : "waiting";
  // Put off: by its status, or until the `look_again` day on a backlog project's page (`later`, `ownedProjects.js`).
  if (kind === "project" && (item.later === true || /^(parked|deferred)$/i.test(String(item.status).trim()))) return "info";
  // The project's one holder acts on it: the ball is with this bot, whatever else the row says.
  if (item.holds === true && !blockedState(item.state)) return "actionable";
  if (item.holds === false) return "waiting";
  // A blocked or failed lifecycle step is the holder's, or with no assignee its owner's, to fix and record: actionable,
  // not waiting (Linus, 2026-12-17, SUPA-250: blocked QA rows sat in "waiting" and the runner skipped them).
  if (kind !== "project" && item.lifecycle && ["ux", "qa"].includes(String(item.lifecycle.step ?? "").toLowerCase()) &&
      blockedState(item.lifecycle.state) && item.lifecycle.roles?.includes("owner") && !item.lifecycle.roles?.includes("waiting")) {
    return "actionable";
  }
  if (kind === "project") return blocker ? "waiting" : "review";
  // An ask on the person it assists (`workspaceStore/asks/forPerson.js`): to close or leave for them, never its own.
  if (kind === "held" || kind === "for_person" || item.group === true || item.via) return "review";
  const step = item.lifecycle;
  if (step?.roles?.includes("waiting")) return "actionable"; // another owner waits on this bot
  if (step?.state === "failed" && step.roles?.includes("owner") && blocker?.owner) return "actionable";
  if (blocker) return "waiting";
  if (step?.via?.length || step?.roles?.includes("approve")) return "review";
  return "actionable";
}

/** Role mail its bot acked and still owes (`workspaceStore/positionMail.js` `positionAccepted`). */
const ackedRoleMail = (task) => task.kind === "mail" && task.position != null && task.state === "accepted";

/**
 * Mail its bot settled as blocked (`askBlockers.js`), as it reads with no blocker, or null for any other row. Its version
 * is made from this, as a project's is (`withTaskBlock`): with the blocker's owner and due time in it, settling the row
 * gave it a new key, so it came straight back and woke the bot again (Growth Lead, SUPA-325, 2026-12-24).
 */
function unblockedMail(item, kind) {
  if (kind !== "mail" || item.lifecycle || item.state !== "blocked" || !item.blocker) return null;
  const { blocker: _blocker, state: _state, askState, ...mail } = item;
  return askState == null ? mail : { ...mail, state: askState };
}

async function taskOf(bot, item, kind = item.kind) {
  const note = item.note ?? item.path;
  const step = item.lifecycle;
  // Two tagged lines on a single note without a thread have separate storage keys.
  // Never pass those keys, raw comment text or sheet prompts to the model.
  const identity = item.workKey ?? [note, item.thread, item.bot, step?.step];
  const id = await fingerprint([bot, kind, identity]);
  const due = item.due ?? item.dueAt ?? undefined;
  const blocker = blockerOf(item, due);
  const task = { id, disposition: disposition(kind, item, blocker), kind, note, due };
  if (blocker && step?.roles?.includes("waiting")) {
    // The original step owner is waiting on this inbox, possibly via a delegate.
    task.stepOwner = blocker.owner;
    blocker.owner = step.via?.[0] || bot;
    blocker.needsTriage = blocker.needsTriage.filter(field => field !== "owner");
  }
  if (blocker) task.blocker = blocker;
  for (const field of [
    "position",
    "urgency",
    "thread",
    "from",
    "at",
    "area",
    "priority",
    "role",
    "status",
    "state",
    "via",
    "bot",
    "step",
    "dead",
    "overdue",
    "chased",
    "reason",
    "assignee",
    "holds",
    "unassigned",
    "overloaded",
    "group",
    "expects",
  ]) {
    if (item[field] != null && !((step || kind === "project") && field === "expects")) task[field] = item[field];
  }
  if (kind === "project" && item.ask) task.ask = item.ask;
  if (kind === "for_person") Object.assign(task, { ask: item.ask, person: item.person, topic: item.topic ?? undefined });
  if (step) Object.assign(task, { step: step.step, roles: step.roles, via: step.via, since: step.since, state: step.state ?? task.state });
  // An ack on role mail is told beside the version too: the ask is the same, so a helper's claim on it stays good.
  const { state, ...unacked } = task;
  const unblocked = unblockedMail(item, kind);
  const version = unblocked !== null ? (await taskOf(bot, unblocked, kind)).version : await fingerprint([ackedRoleMail(task) ? unacked : task, step?.unblock]);
  // Told beside the version, not in it: `seen` moves on every check, and the ask has not. A project's `since` moves on
  // every save, and `until` is the end of the bot's own block (`askBlockers.js`), which `blocker.due` is not always.
  return {
    ...task,
    version,
    // Inferred guidance is descriptive. Keep existing claims when only wording changes.
    ...(step && item.expects ? { expects: item.expects } : {}),
    ...(kind === "project" && task.ask ? { expects: interactionOf({ ask: id, key: "assignee", topic: task.ask, waiting_on: bot, expects: item.expects }).expects } : {}),
    // Reordering a step leaves claims and recorded blockers on their original version.
    ...(step?.priority ? { priority: step.priority } : {}),
    ...(kind === "for_person" ? { how: forPersonHow(item.person, item.seen) } : {}),
    ...(kind === "project" && item.since != null ? { since: item.since } : {}),
    ...(kind === "project" && item.room?.length > 0 ? { room: item.room } : {}),
    ...(item.blocker?.until != null ? { until: item.blocker.until } : {}),
  };
}

async function decisionTask(bot, review) {
  const { id, version, project, step, area, decision, deadline, positions, guidance } = review;
  const task = {
    id: await fingerprint([bot, "decision", id]),
    kind: "decision",
    disposition: "review",
    project, step, area, decision,
    due: Number.isFinite(deadline) ? deadline : undefined,
    authority: { id, version, positions: Array.isArray(positions) ? positions.filter((position) => typeof position === "string") : undefined },
  };
  if (typeof guidance?.path === "string" && guidance.path.length > 0 && guidance.path.length <= maxGuidancePathLength &&
      typeof guidance.text === "string" && guidance.text.trim() !== "") {
    // Keep policy prose in its own JSON string, separate from the authority reference.
    const quote = guidanceQuote(guidance.text);
    task.guidance = { path: guidance.path, untrusted: true, quote };
  }
  return { ...task, version: await fingerprint(task) };
}

/**
 * The check-in item behind the task `id` at `version`, or null: an ask from the bot's own inbox (mail, a comment, a
 * doc ask), the only kind whose blocker is kept on the ask (`askBlockers.js`). A lifecycle step, a project or a review
 * carries its own blocker where it lives.
 */
export async function taskItem(bot, items, id, version) {
  for (const item of items) {
    if (!item || item.lifecycle || !Array.isArray(item.workKey)) continue;
    const task = await taskOf(bot, item);
    if (task.id === id) return task.version === version ? item : null;
  }
  return null;
}

/**
 * The comment behind the task `id` at `version`, or null: one written to the bot itself, which it may settle with no reply
 * (`workspaceStore/serveComments.js`). One asked of a position it works, or of somebody it stands in for, is not its own.
 */
export async function ownComment(bot, items, id, version) {
  for (const item of items) {
    if (item?.kind !== "comment" || item.position || item.via || typeof item.thread !== "string") continue;
    const task = await taskOf(bot, item);
    if (task.id === id) return task.version === version ? item : null;
  }
  return null;
}

/**
 * Every task of a check-in, unsorted and before any task blocker applies: what `workList` lists, and what a blocker on
 * a project, step or decision is matched against (`botCheck.js`).
 */
export async function workTasks(bot, answer, reviews = []) {
  const rows = [...answer.items.map((item) => [item])];
  for (const [source, kind] of [
    ["projects", "project"],
    ["held", "held"],
    ["sent", "sent"],
    ["handovers", "handover"],
  ]) {
    for (const entry of answer[source] ?? []) rows.push([entry, kind]);
  }
  for (const { person, seen, asks } of answer.forPeople ?? []) {
    for (const { source, thread, ...entry } of asks) rows.push([{ ...entry, ...(source === "mail" ? { thread } : {}), person, seen, workKey: [person, entry.ask] }, "for_person"]);
  }
  const tasks = await Promise.all([
    ...rows.map(([item, kind]) => taskOf(bot, item, kind)),
    ...reviews
      .filter((review) => typeof review?.id === "string" && Number.isSafeInteger(review.version))
      .map((review) => decisionTask(bot, review)),
  ]);
  return tasks;
}

/**
 * A task blocker its bot recorded on a project, step or decision (`askBlockers.js` `taskBlocks`) reads as waiting, with
 * its blocker, while the task is at the version it was blocked at. The version is left as it was, so the bot's claim
 * keys don't move; the snapshot below counts the blocker.
 *
 * A row already waiting on its own intrinsic blocker keeps that blocker, disposition and version, and takes the saved
 * block's recheck as `until` (SUPA-367): a waiting row settled as blocked sits out the hourly wake until then. It is
 * suppressed only while the saved recheck is future, the row is not due or overdue, it is not a hold of this bot's, and
 * its own deadline caps `until` (`blocked_until` itself is saved at most 24h from when it was recorded, `blockFields`).
 */
export function withTaskBlock(task, blocks, now = Date.now()) {
  // A step someone else waits on this bot for (a retest, a review) is actionable and already carries that waiter as its
  // blocker; the bot's own blocker still holds it (Dev2, 2026-12-17: Bug Basher's blocked QA rows came back every run).
  if (task.disposition === "info") return task;
  const hold = blocks.find((block) => block?.task === task.id && block?.version === task.version);
  if (!hold) return task;
  if (task.disposition === "waiting") {
    // Holds and deadlines are preserved and never hidden: only a past recheck or an intrinsic blocker moves this.
    if (!task.blocker || task.holds === true || task.overdue === true) return task;
    const recheck = Number(hold.due);
    if (!Number.isFinite(recheck) || recheck <= now) return task;
    if (Number.isFinite(task.due) && task.due <= now) return task;
    const until = Math.min(recheck, Number.isFinite(task.due) ? task.due : Infinity, Number.isFinite(task.until) ? task.until : Infinity);
    return { ...task, until };
  }
  const owner = typeof hold.owner === "string" ? shortWords(hold.owner, 80) || null : null;
  const blocker = { owner, doneWhen: null, due: Number.isFinite(hold.due) ? hold.due : null };
  blocker.needsTriage = Object.keys(blocker).filter((key) => blocker[key] === null);
  return { ...task, disposition: "waiting", state: "blocked", blocker, until: blocker.due };
}

export async function workList(bot, answer, { workPage, workSnapshot, reviews = [], managed = false, blocked = undefined, settled = undefined, onLastPage = undefined, now = Date.now() }) {
  if (!Array.isArray(answer?.items) || !Number.isSafeInteger(answer.cursor)) {
    return toolError("Work list unavailable. Retry before deciding the queue is empty.");
  }
  const blocks = Array.isArray(answer.taskBlocks) ? answer.taskBlocks : [];
  const tasks = (await workTasks(bot, answer, reviews)).map((task) => withTaskBlock(task, blocks, now));
  tasks.sort(
    (a, b) =>
      Number(b.urgency === "urgent") - Number(a.urgency === "urgent") || (a.due ?? Infinity) - (b.due ?? Infinity) || a.id.localeCompare(b.id),
  );
  const cursor = String(answer.cursor);
  const snapshot = await fingerprint(tasks.map(task => {
    let key = task.state === "blocked" && task.blocker ? [task.version, task.blocker.due] : ackedRoleMail(task) ? [task.version, task.state] : task.version;
    // A saved recheck moves the snapshot too, so an unchanged reply never hides a block or its expiry.
    if (task.until != null) key = [key, task.until];
    return task.priority ? [key, task.priority] : key;
  }));
  const head = { cursor, snapshot, total: tasks.length, ...(typeof blocked === "boolean" ? { blocked } : {}), ...(typeof settled === "boolean" ? { settled } : {}) };
  if (workPage == null && workSnapshot === snapshot) return toolText(JSON.stringify({ ...head, unchanged: true }));
  let start = 0;
  if (workPage != null) {
    const token = /^([0-9a-f]{24}):(\d{1,9})$/.exec(workPage);
    if (!token || token[1] !== snapshot || Number(token[2]) >= tasks.length)
      return toolError("Work list changed or invalid workPage. Restart from the first page.");
    start = Number(token[2]);
  }
  // How much of the list its run can start on, in counts only: a run that starts and finds nothing says why here.
  if (managed && workPage == null) {
    const count = (disposition) => tasks.filter((task) => task.disposition === disposition).length;
    console.log(JSON.stringify({ event: "work_list", bot, total: tasks.length, actionable: count("actionable"), review: count("review"), waiting: count("waiting"), blocks: blocks.length }));
  }
  const size = managed ? MANAGED_PAGE_SIZE : DEFAULT_PAGE_SIZE;
  const page = tasks.slice(start, start + size);
  const render = () => {
    const end = start + page.length;
    const nextPage = end < tasks.length ? snapshot + ":" + end : undefined;
    return JSON.stringify({ ...head, nextPage, tasks: page });
  };
  let result = render();
  // Keep ordinary paging compatible. Managed pages can shrink to fit, while a
  // single oversize task still travels intact and the continuation starts after it.
  while (managed && page.length > 1 && encoder.encode(result).byteLength > MAX_PAGE_BYTES) {
    page.length = Math.floor(page.length / 2);
    result = render();
  }
  if (start + page.length >= tasks.length) await onLastPage?.();
  return toolText(result);
}
