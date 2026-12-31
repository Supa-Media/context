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
import { PROJECT_META } from "./lifecycleAskSchema.js";
import { askOf } from "./stepRouting.js";

const LOOKED_AT = 10;
const AGAIN_MS = 6 * 60 * 60_000;
/** A step first seen and its ask opened are written in one save, a moment apart. */
const SINCE_MS = 60_000;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const key = (...parts) => parts.map(told).join("\u0000");

/** A value as a table gives it back: a character cut in half by a length limit is stored as U+FFFD. */
const told = (value) => (typeof value === "string" ? value.toWellFormed() : value ?? null);

/** What keyed lists hold alone, and the columns that differ in what both hold. */
function compared(kept, found, columns) {
  const differ = new Set();
  let missing = 0;
  for (const [id, row] of kept) {
    const other = found.get(id);
    if (other === undefined) missing += 1;
    else for (const name of columns) if (told(row[name]) !== told(other[name])) differ.add(name);
  }
  return { missing, extra: [...found.keys()].filter((id) => !kept.has(id)).length, columns: [...differ].sort() };
}

const ASK = ["step_name", "roles", "via", "due", "owner", "state", "done_when", "prompt", "step_assigned", "expects"];

/**
 * `rules()` names the rules a sheet is read under now, as `ws_lifecycle_files.mode` keeps them. `resting()` says which sheets ask nobody: a parked project's, or one that is no project's any more.
 *
 * @param {{db: any, rows: any, sheets: ((noteIds: string[]) => Map<string, {etag: string, rows: any[]}>) | null, routing: any,
 *   resting: () => (path: string) => boolean, rules: () => string, enabled: () => boolean, now: () => number}} deps
 */
export function stepsKept({ db, rows, sheets, routing, resting, rules, enabled, now }) {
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
    // A step is asked of several at once, and one asked later waits as long as the step has.
    const seen = new Map();
    for (const { step, bot } of wanted.values()) {
      const at = log.openedAt(db.askId("lifecycle", noteId, step.id, bot));
      if (at !== null) seen.set(step.id, Math.min(at, seen.get(step.id) ?? at));
    }
    return { unknown, own, asks: [...wanted.values()].map((each) => ({ ...askOf(each), since: routing.sinceOf(steps, each.step, seen.get(each.step.id) ?? Infinity) })) };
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

  // The look over every sheet: where it stands, what it has counted, and when the next may start. Kept in the table, as an
  // object that restarts often would never get past the first few.
  const LOOK = "steps_look";
  const NEW = { after: "", notBefore: 0, sheets: 0, same: 0, unsure: 0 };
  let look = null;
  function lookNow() {
    if (look !== null) return look;
    db.exec(PROJECT_META);
    const held = all(db.exec("SELECT v FROM ws_project_meta WHERE k = ?", LOOK))[0]?.v;
    return (look = held === undefined ? { ...NEW } : { ...NEW, ...JSON.parse(held) });
  }
  function keep(next) {
    look = next;
    db.exec("INSERT INTO ws_project_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", LOOK, JSON.stringify(next));
  }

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
      if (sheets === null || !enabled()) return;
      try {
        const { notBefore, after, ...count } = lookNow();
        if (now() < notBefore) return;
        let last = after;
        const files = all(db.exec("SELECT note_id, path, etag, mode FROM ws_lifecycle_files WHERE note_id > ? ORDER BY note_id LIMIT ?", after, LOOKED_AT));
        // Once for them all: finding the projects folder lists every folder.
        const rests = files.length === 0 ? null : resting();
        for (const { note_id: noteId, path, etag, mode } of files) {
          last = noteId;
          const row = rows.byNoteId?.(noteId);
          // Moved, gone, saved since or read under other rules: the next hand-over reads it, and there is nothing to hold it against until then.
          if (row?.path !== path || row.etag !== etag) continue;
          const resting = rests(path);
          if (resting ? !mode.startsWith("project-") : mode !== rules()) continue;
          const found = compare(noteId, path, resting);
          count.sheets += 1;
          if (found.same) count.same += 1;
          else if (found.unsure) count.unsure += 1;
          if (!found.same) say(noteId, found, { on: "look" });
        }
        if (files.length === LOOKED_AT) return keep({ ...count, after: last, notBefore: 0 });
        keep({ ...NEW, notBefore: now() + AGAIN_MS });
        console.log(JSON.stringify({ event: "lifecycle_steps_looked", ...count }));
      } catch (error) {
        look = { ...NEW, notBefore: now() + AGAIN_MS };
        console.log(JSON.stringify({ event: "lifecycle_steps_check_failed", error: String(error?.name ?? "Error") }));
      }
    },
  };
}
