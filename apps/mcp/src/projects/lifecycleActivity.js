/**
 * A gateway sheet save sees the actual before and after bodies. The workspace object's
 * form watch also gets stale handovers and backfills, so it cannot establish a transition.
 * A sheet is a file. The sibling append has its own conditional write and retry.
 */
import { parseSheet, serializeSheet } from "../../../../packages/shared/src/sheetCsv.cjs";
import { isEncryptedNote } from "../encryption.js";
import { canSee, effectiveVisibility } from "../privacy/engine.js";
import { reviewEvidence } from "../../../../packages/projects/rules/seatSteps.js";

const header = "event_id,timestamp,step_id,event,actor,attempt,duration_min,reason,evidence,run_id,caused_by";
const closed = state => ["done", "cancelled", "skipped", "failed"].includes(state);
const valid = sheet => !sheet.tooLarge && !sheet.errors.length;

function steps(text) {
  const sheet = parseSheet(text);
  if (!valid(sheet) || !["id", "state", "assignee", "depends_on", "blocked_by", "evidence"].every(name => sheet.columns.some(c => c.name === name))) return null;
  const rows = new Map(sheet.rows.map(row => [row.id.trim(), row]));
  return rows.size === sheet.rows.length && !rows.has("") ? rows : null;
}

const reasonOf = (row, event) => row.blocked_by || (event === "failed" && row.type === "review" ? "Review failed. See project mail for findings." : "");

function changes(previous, next) {
  const before = steps(previous);
  const after = steps(next);
  if (!before || !after) return null; // Creation and migration are snapshots, not executions.
  const events = [];
  const failed = new Map();
  const timestamp = new Date().toISOString();
  for (const [id, row] of after) {
    const old = before.get(id);
    const reopened = old && closed(old.state) && !closed(row.state);
    const event = !old ? "added" : reopened ? "reopened" : old.state !== row.state ? row.state :
      old.blocked_by !== row.blocked_by ? "blocker_changed" : old.assignee !== row.assignee ? "reassigned" :
      reviewEvidence(old.evidence) !== reviewEvidence(row.evidence) ? "evidence_changed" : "";
    // The reviewer may fail a step and the builder reopen its prerequisite in separate saves.
    if (row.state === "failed" && row.type === "review") {
      const dependency = row.depends_on.trim();
      failed.set(dependency, failed.has(dependency) ? "" : id);
    }
    if (!event) continue;
    const reason = event === "reassigned" ? old.assignee + " → " + row.assignee : reasonOf(row, event);
    events.push({ event_id: crypto.randomUUID(), timestamp, step_id: id, event, reason, evidence: reviewEvidence(row.evidence) });
  }
  return { events, failed };
}

function append(text, { events, failed }, actor) {
  const sheet = parseSheet(text);
  if (!valid(sheet) || sheet.columns.map(c => c.name).join(",") !== header) return null;
  const seen = new Set();
  const attempts = new Map();
  for (const row of sheet.rows) {
    seen.add(row.event_id);
    attempts.set(row.step_id, Math.max(attempts.get(row.step_id) || 1, Number(row.attempt) || 1));
  }
  const causes = new Map();
  for (const e of [...sheet.rows, ...events]) {
    if (e.event === "failed") causes.set(e.step_id, e.event_id);
    if (e.event === "reopened") causes.delete(e.step_id);
  }
  const added = events.filter(e => !seen.has(e.event_id));
  if (!added.length) return text;
  for (const e of added) {
    const attempt = (attempts.get(e.step_id) || 1) + Number(e.event === "reopened");
    // Unobserved run IDs and actual effort are deliberately left empty.
    const caused_by = e.event === "reopened" ? causes.get(failed.get(e.step_id)) || "" : "";
    sheet.rows.push({ ...e, actor, attempt: String(attempt), caused_by });
  }
  return serializeSheet(sheet);
}

/** The activity sheet beside `path`, or null where it would be seen by others than the lifecycle is. */
function activityOf([, scope, rules, overrides], path, visibility) {
  if (!path.endsWith("/lifecycle.csv")) return null;
  const target = path.slice(0, -"lifecycle.csv".length) + "activity.csv";
  return canSee(target, scope, rules, overrides) && ["team", "private"].includes(visibility)
    && effectiveVisibility(target, rules, overrides) === visibility && effectiveVisibility(path, rules, overrides) === visibility ? target : null;
}

/** Appends what `changeOf(text)` answers from the sheet as it stands, read again when somebody else wrote in between.
 * Throws `code: ACTIVITY_UNREADABLE` where the sheet is not one this can add to, which trying again won't change. */
async function appendActivity(access, save, target, changeOf, actor) {
  const who = await actor;
  const name = who?.bot || (who?.unbound ? "Unbound agent" : who?.name) || "";
  for (let retry = 0; retry < 3; retry++) {
    const current = await access[0].get(target);
    const text = current ? await current.text() : header + "\n";
    if (isEncryptedNote(text)) return;
    const change = await changeOf(text);
    const content = change === null ? text : append(text, change, name);
    if (content === text) return;
    if (content === null) throw Object.assign(new Error("Activity sheet unreadable"), { code: "ACTIVITY_UNREADABLE" });
    // Retry a lost response with the original IDs. A successful prior append is detected above.
    const result = await save(...access, { path: target, content, expected_etag: current?.etag }, { mustCreate: !current }).catch(() => null);
    if (result && !result.isError) return;
  }
  throw new Error("Activity append unavailable");
}

export async function recordLifecycleActivity(access, save, { path, previous, next, visibility, actor, eventId }) {
  if (!previous || isEncryptedNote(previous) || isEncryptedNote(next)) return;
  const target = activityOf(access, path, visibility);
  const change = target && changes(previous, next);
  // A caller that may have to finish this line later names it (`addMissingActivity`).
  if (eventId && change?.events.length === 1) change.events[0].event_id = eventId;
  if (change?.events.length) await appendActivity(access, save, target, () => change, actor);
}

const NAMED = /^check-/;
const NO_STATE = new Set(["added", "blocker_changed", "reassigned", "evidence_changed"]);

/**
 * Adds the line a save of step `id` should have left and did not, under the `eventId` that save gave it, so a line that
 * came late is never there twice. The lifecycle is read again after the activity: a step that has moved on since leaves
 * its own line, which this one's version would then refuse.
 */
export async function addMissingActivity(access, save, { path, text, id, visibility, actor, eventId }) {
  const target = activityOf(access, path, visibility);
  const row = target && steps(text)?.get(id);
  if (!row) return;
  const lost = { event_id: eventId, timestamp: new Date().toISOString(), step_id: id, event: row.state, reason: reasonOf(row, row.state), evidence: reviewEvidence(row.evidence) };
  await appendActivity(access, save, target, async (activity) => {
    const sheet = parseSheet(activity);
    const last = valid(sheet) ? sheet.rows.filter((each) => each.step_id === id && !NO_STATE.has(each.event)).at(-1) : undefined;
    // A line from before lines were named stands for its state.
    if (last?.event === row.state && !NAMED.test(last.event_id)) return null;
    const now = await access[0].get(path);
    const current = now && steps(await now.text())?.get(id);
    return current && current.state === row.state && current.evidence === row.evidence ? { events: [lost], failed: new Map() } : null;
  }, actor);
}
