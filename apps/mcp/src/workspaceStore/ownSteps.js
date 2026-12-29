/**
 * A project's open steps that wait on a person whose assistant is Tex (SUPA-292). With a bot for an assistant a step
 * goes to that bot's own queue (`lifecycleAsks.js`); Tex has no queue, so the step is an ask on the person, for their Tex
 * to go through with the rest. It clears as the sheet moves on, never by a close (`askCloses.js` `step`).
 */
import { obligations } from "./obligations.js";

const THREAD = "lifecycle:";
const all = (cursor) => cursor.toArray();

/** Opens one ask for each of `steps` (`{step, person, due}`), and ends those of this note that wait on them no more. */
export function keepOwnSteps(sql, { noteId, steps, at }) {
  const owed = obligations(sql);
  const wanted = new Set(steps.map(({ step, person }) => JSON.stringify([THREAD + step, person])));
  const open = all(sql.exec("SELECT id, thread, owed_by FROM ws_obligations WHERE source = 'comment' AND note_id = ? AND thread LIKE 'lifecycle:%' AND owed_by LIKE '@%' AND receipt IS NULL", noteId));
  for (const row of open) if (!wanted.has(JSON.stringify([row.thread, row.owed_by]))) owed.settle(row.id, { by: "note", kind: "resolve", at });
  const held = new Set(open.map((row) => JSON.stringify([row.thread, row.owed_by])));
  for (const { step, person, due } of steps) {
    if (held.has(JSON.stringify([THREAD + step, person]))) continue;
    owed.open({ source: "comment", noteId, thread: THREAD + step, owedBy: person, at, due: Number.isSafeInteger(due) ? due : null });
  }
}
