/** The sheet owns completion. A person's inbox and their delegate's queue share the step reference. */
import { interactionOf } from "../../../../../packages/sdk/interactions.js";
import { obligations, obligationId } from "../../workspaceStore/obligations.js";
import { hasTable } from "../../workspaceStore/hasTable.js";
import { parseDue } from "../../workspaceStore/dueWords.js";
import { runsSeatCheck } from "../seatSteps.js";

const THREAD = "lifecycle:";
const all = (cursor) => cursor.toArray();

/** A bounded projection of open human steps, including those with no bot queue. */
export const STEP_REQUESTS = `CREATE TABLE IF NOT EXISTS ws_step_requests (
  note_id TEXT NOT NULL, thread TEXT NOT NULL, person TEXT NOT NULL, topic TEXT NOT NULL, expects TEXT NOT NULL,
  PRIMARY KEY (note_id, thread, person)) WITHOUT ROWID`;

/** Only call after checking access to the sheet. */
export function lifecycleRequest(sql, row) {
  if (!row.thread?.startsWith(THREAD) || !hasTable(sql, "ws_step_requests")) return null;
  return all(sql.exec("SELECT topic, expects FROM ws_step_requests WHERE note_id = ? AND thread = ? AND person = ?", row.note_id, row.thread, row.owed_by))[0] ?? null;
}

/** A delegated step already queued for this bot gets no second assistant task or wake. */
export function queuedStep(sql, bot, noteId, thread) {
  return !!noteId && thread?.startsWith(THREAD) && hasTable(sql, "ws_bot_asks") &&
    all(sql.exec("SELECT 1 FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND thread_key = ? AND kind = 'doc'", bot, noteId, thread)).length > 0;
}

/** A failed review asks for repairs. No hint can ever supply a verdict or grant authority. */
export function stepInteraction(noteId, step, role, to) {
  const key = THREAD + step.id;
  const repair = role === "cant" || ["failed", "blocked"].includes(step.state);
  const review = role?.split(",").includes("approve") || step.type === "review" || runsSeatCheck(step.prompt);
  const expects = repair ? "work" : review ? "approval" : step.type === "decision" ? "decision" : role === "waiting" ? "response" : "work";
  const instruction = step.instructions || (step.assignee ? "" : step.prompt);
  const text = repair && step.blocked_by ? step.blocked_by : instruction || step.doneWhen;
  const topic = [step.step, text && text !== step.step ? text : ""].filter(Boolean).join(" — ").replace(/\s+/g, " ");
  return interactionOf({ ask: obligationId("lifecycle", noteId, step.id, to), source: "lifecycle", key, waiting_on: to,
    topic: topic.length > 600 ? topic.slice(0, 599) + "…" : topic, expects });
}

/** One open obligation per sheet, step and person. Only a save can move it. */
export function keepOwnSteps(sql, { noteId, steps, at }) {
  const owed = obligations(sql);
  const wanted = new Map();
  for (const { step, person, role } of steps) {
    const entry = stepInteraction(noteId, step, role, person);
    wanted.set(JSON.stringify([entry.key, person]), { entry, person, due: parseDue(step.due) });
  }
  const open = all(sql.exec("SELECT id, thread, owed_by FROM ws_obligations WHERE source = 'comment' AND note_id = ? AND thread LIKE 'lifecycle:%' AND owed_by LIKE '@%' AND receipt IS NULL", noteId));
  const held = new Set();
  for (const row of open) {
    const key = JSON.stringify([row.thread, row.owed_by]);
    if (wanted.has(key)) held.add(key);
    else {
      owed.settle(row.id, { by: "note", kind: "resolve", at });
      sql.exec("DELETE FROM ws_step_requests WHERE note_id = ? AND thread = ? AND person = ?", noteId, row.thread, row.owed_by);
    }
  }
  for (const [key, { entry, person, due }] of wanted) {
    if (!held.has(key)) owed.open({ source: "comment", noteId, thread: entry.key, owedBy: person, at, due: Number.isSafeInteger(due) ? due : null });
    sql.exec(`INSERT INTO ws_step_requests (note_id, thread, person, topic, expects) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(note_id, thread, person) DO UPDATE SET topic = excluded.topic, expects = excluded.expects
      WHERE topic != excluded.topic OR expects != excluded.expects`, noteId, entry.key, person, entry.body, entry.expects);
  }
}
