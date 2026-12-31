/**
 * The open steps this app keeps in tables of its own, beside the same worked out from a sheet's rows in the row index
 * (SUPA-542). The tables answer; this only counts where the two differ, so that reading the rows instead can be judged
 * from real use first:
 *   - after each save of a sheet, for that sheet;
 *   - `some`, a few sheets a check-in until every one was looked at, then not again for `AGAIN_MS`. A table says who had
 *     which inbox when the sheet was last saved, the rows who has it now, and only this shows where that has moved.
 *
 * The log names a sheet's ID, columns and numbers, never a word of it.
 */

import { stepsOfRows } from "../rules/lifecycleSteps.js";
import { stepInteraction } from "./ownSteps.js";
import { askOf } from "./stepRouting.js";

const LOOKED_AT = 10;
const AGAIN_MS = 6 * 60 * 60_000;
/** A step first seen and its ask opened are written in one save, a moment apart. */
const SINCE_MS = 60_000;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const key = (...parts) => parts.join("\u0000");

/** What keyed lists hold alone, and the columns that differ in what both hold. */
function compared(kept, found, columns) {
  const differ = new Set();
  let missing = 0;
  for (const [id, row] of kept) {
    const other = found.get(id);
    if (other === undefined) missing += 1;
    else for (const name of columns) if ((row[name] ?? null) !== (other[name] ?? null)) differ.add(name);
  }
  return { missing, extra: [...found.keys()].filter((id) => !kept.has(id)).length, columns: [...differ].sort() };
}

const ASK = ["step_name", "roles", "via", "due", "owner", "state", "done_when", "prompt", "step_assigned", "expects"];

/**
 * `resting()` says which sheets ask nobody: a parked project's, or one that is no project's any more.
 *
 * @param {{db: any, rows: any, sheets: ((noteIds: string[]) => Map<string, {etag: string, rows: any[]}>) | null, routing: any,
 *   resting: () => (path: string) => boolean, enabled: () => boolean, now: () => number}} deps
 */
export function stepsKept({ db, rows, sheets, routing, resting, enabled, now }) {
  /** `{asks, unknown, own}` of the sheet at `path`, from its rows, or null where they can't answer for its newest save. */
  function fromRows(noteId, path, rests) {
    const kept = sheets([noteId]).get(noteId);
    const etag = rows.byPath?.(path)?.etag;
    if (kept === undefined || kept.etag !== etag) return null;
    const has = kept.rows[0]?.values ?? {};
    const graph = Object.hasOwn(has, "assignee") && Object.hasOwn(has, "depends_on");
    const steps = rests ? [] : routing.stepsOf(path, graph, (builder, position) => stepsOfRows(kept.rows, builder, position));
    const { wanted, unknown, own } = routing.routed(path, steps);
    const log = db.askLog();
    const opened = (id, bot) => log.openedAt(db.askId("lifecycle", noteId, id, bot));
    return { unknown, own, asks: [...wanted.values()].map((each) => ({ ...askOf(each), since: routing.sinceOf(steps, each.step, opened(each.step.id, each.bot)) })) };
  }

  /** What differs for one sheet: `{same, unsure}` or each list's counts. */
  function compare(noteId, path, rests) {
    const found = fromRows(noteId, path, rests);
    if (found === null) return { same: false, unsure: true };
    const byAsk = (list) => new Map(list.map((row) => [key(row.step, row.bot), row]));
    const kept = byAsk(all(db.exec("SELECT * FROM ws_lifecycle_asks WHERE note_id = ?", noteId)));
    const next = byAsk(found.asks);
    const asks = compared(kept, next, ASK);
    const since = [...kept].filter(([id, row]) => next.has(id) && !(Math.abs(Number(row.since) - next.get(id).since) <= SINCE_MS)).length;
    const unknown = compared(
      new Map(all(db.exec("SELECT step, name FROM ws_lifecycle_unknown WHERE note_id = ?", noteId)).map((row) => [key(row.step, row.name), row])),
      new Map(found.unknown.slice(0, 20).map(({ step, name }) => [key(step.id, name.slice(0, 80)), {}])),
      [],
    );
    const requests = compared(
      new Map(all(db.exec("SELECT thread, person, topic, expects FROM ws_step_requests WHERE note_id = ?", noteId)).map((row) => [key(row.thread, row.person), row])),
      new Map(found.own.map(({ step, person, role }) => {
        const { key: thread, body, expects } = stepInteraction(step, role, person);
        return [key(thread, person), { topic: body, expects }];
      })),
      ["topic", "expects"],
    );
    const off = ({ missing, extra, columns }) => missing + extra + columns.length > 0;
    const same = !off(asks) && since === 0 && !off(unknown) && !off(requests);
    return { same, asks: next.size, ...(same ? {} : { ...(off(asks) ? { inbox: asks } : {}), ...(since > 0 ? { since } : {}), ...(off(unknown) ? { unknown } : {}), ...(off(requests) ? { requests } : {}) }) };
  }

  const say = (noteId, found, more) => console.log(JSON.stringify({ event: "lifecycle_steps_check", noteId, ...found, ...more }));

  // The look over every sheet: where it stands, what it has counted, and when the next may start.
  let after = "";
  let notBefore = 0;
  let count = { sheets: 0, same: 0, unsure: 0 };

  return {
    /** The sheet `noteId` was just written to the tables, `rests` as it was judged there. Never fails its save. */
    kept(noteId, path, rests) {
      if (sheets === null) return;
      try {
        say(noteId, compare(noteId, path, rests), { on: "save" });
      } catch (error) {
        console.log(JSON.stringify({ event: "lifecycle_steps_check_failed", error: String(error?.name ?? "Error") }));
      }
    },
    some() {
      if (sheets === null || !enabled() || now() < notBefore) return;
      try {
        const files = all(db.exec("SELECT note_id, path, etag FROM ws_lifecycle_files WHERE note_id > ? ORDER BY note_id LIMIT ?", after, LOOKED_AT));
        // Once for them all: finding the projects folder lists every folder.
        const rests = files.length === 0 ? null : resting();
        for (const { note_id: noteId, path, etag } of files) {
          after = noteId;
          const row = rows.byNoteId?.(noteId);
          // Moved, gone or saved since: the next hand-over reads it, and there is nothing to hold it against until then.
          if (row?.path !== path || row.etag !== etag) continue;
          const found = compare(noteId, path, rests(path));
          count.sheets += 1;
          if (found.same) count.same += 1;
          else if (found.unsure) count.unsure += 1;
          if (!found.same) say(noteId, found, { on: "look" });
        }
        if (files.length === LOOKED_AT) return;
        console.log(JSON.stringify({ event: "lifecycle_steps_looked", ...count }));
      } catch (error) {
        console.log(JSON.stringify({ event: "lifecycle_steps_check_failed", error: String(error?.name ?? "Error") }));
      }
      after = "";
      count = { sheets: 0, same: 0, unsure: 0 };
      notBefore = now() + AGAIN_MS;
    },
  };
}
