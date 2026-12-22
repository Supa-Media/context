/**
 * Agent Mail's rows in one workspace object (SUPA-292): the parts, joined at their seams. `null` where the switch
 * is off (`switch.js`), so the object carries nothing of it.
 *
 *   writer   rows written from the note            (`writer.js`)
 *   ask      the five reads                        (`reads.js`)
 *   seen     what each person last saw             (`seen.js`)
 *   sockets  the live update, made by the object   (`live.js`)
 */

import { dropMailRows, ensureMailRows } from "./schema.js";
import { mailRowsOn, setMailRows } from "./switch.js";
import { mailChanges, visibleNotes } from "./seams.js";
import { mailRowWriter } from "./writer.js";
import { serveMailRowAsk } from "./reads.js";
import { serveMailSeen } from "./seen.js";

export const MAIL_ROW_OPS = Object.freeze({ ASK: "ws.mailrows.ask", SEEN: "ws.mailrows.seen", STATUS: "ws.mailrows.status", CHECK: "ws.mailrows.check" });
const OPS = new Set(Object.values(MAIL_ROW_OPS));
export const isMailRowOp = (op) => OPS.has(op);

export function workspaceMailRows(sql, env, deps = {}) {
  const enabled = mailRowsOn(env);
  setMailRows(sql, enabled);
  if (!enabled) {
    dropMailRows(sql);
    return null;
  }
  ensureMailRows(sql);
  const changes = mailChanges();
  const writer = mailRowWriter(sql, { now: Date.now, ...deps, changes });
  return {
    changes,
    writer,
    noted: (key, change) => writer.noted(key, change),
    removed: (key) => writer.removed(key),
    treeChanged: (change) => writer.treeChanged(change),
    wake: () => writer.wake(),
    run: async () => await writer.run(),
    current: (noteId) => writer.current(noteId),
    /** Whether `judge`'s reader may see a mail note, by its id: made per call, so access is always judged live. */
    visible: (judge) => visibleNotes((row) => judge.sees(row), (noteId) => deps.rows?.byNoteId?.(noteId) ?? null),
  };
}

/** One `ws.mailrows.*` op answered, or `{served: false}` where the rows are off. */
export function serveMailRows(store, op, fields, judge) {
  if (store.mailRows === null || store.mailRows === undefined) return { served: false };
  if (op === MAIL_ROW_OPS.ASK) return serveMailRowAsk(store, fields, judge);
  if (op === MAIL_ROW_OPS.SEEN) return serveMailSeen(store, fields, judge);
  if (op === MAIL_ROW_OPS.STATUS) return store.mailRows.writer.status(fields, judge);
  if (op === MAIL_ROW_OPS.CHECK) return store.mailRows.writer.check(fields, judge);
  return { served: false };
}
