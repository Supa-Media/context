/**
 * Agent Mail's rows in one workspace object (SUPA-292): the parts, joined at their seams. `null` where the switch
 * is off (`switch.js`), so the object carries nothing of it.
 *
 *   writer   rows written from the note            (`writer.js`)
 *   ask      the five reads                        (`reads.js`)
 *   seen     what each person last saw             (`seen.js`)
 *   pins     the chats each person pinned          (`pins.js`)
 *   sockets  the live update, made by the object   (`live.js`)
 */

import { dropMailRows, ensureMailRows } from "./schema.js";
import { fourMessagesOn, mailRowsOn, mailTidyOn, setFourMessages, setMailRows } from "./switch.js";
import { mailChanges, visibleNotes } from "./seams.js";
import { mailRowWriter } from "./writer.js";
import { serveMailLater, serveMailMute, serveMailPins, serveMailRowAsk } from "./reads.js";
import { serveMailSeen } from "./seen.js";
import { checkInShares } from "./check.js";
import { lookAtAsks, settleAsks } from "../askCloses.js";
import { serveReopen } from "../asks/reopenAsks.js";
import { nextToTidy } from "./tidy.js";
import { serveWho } from "./who.js";
import { serveAskRules } from "../asks/rules.js";
import { keepAges } from "../asks/unanswered.js";

export const MAIL_ROW_OPS = Object.freeze({ ASK: "ws.mailrows.ask", SEEN: "ws.mailrows.seen", PIN: "ws.mailrows.pin", LATER: "ws.mailrows.later", MUTE: "ws.mailrows.mute", STATUS: "ws.mailrows.status", CHECK: "ws.mailrows.check", TIDY: "ws.mailrows.tidy", LOOK: "ws.mailrows.look", SETTLE: "ws.mailrows.settle", REOPEN: "ws.mailrows.reopen", RULES: "ws.mailrows.rules", AGED: "ws.mailrows.aged", WHO: "ws.mailrows.who" });
const OPS = new Set(Object.values(MAIL_ROW_OPS));
export const isMailRowOp = (op) => OPS.has(op);

export function workspaceMailRows(sql, env, deps = {}) {
  const enabled = mailRowsOn(env);
  setMailRows(sql, enabled);
  setFourMessages(sql, fourMessagesOn(env));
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
    /** The notes to tidy next (`tidy.js`), or not served while that switch is off. */
    tidy: (fields, judge) => (mailTidyOn(env) ? nextToTidy(sql, { rows: deps.rows, objects: deps.objects, ready: writer.ready, now: deps.now ?? Date.now }, fields, judge) : { served: false }),
    current: (noteId) => writer.current(noteId),
    whole: (noteId) => writer.whole(noteId),
    /** Whether `judge`'s reader may see a mail note, by its id: made per call, so access is always judged live. */
    visible: (judge, rowOf = (noteId) => deps.rows?.byNoteId?.(noteId) ?? null) => visibleNotes((row) => judge.sees(row), rowOf),
  };
}

/** One `ws.mailrows.*` op answered, or `{served: false}` where the rows are off. */
export function serveMailRows(store, op, fields, judge) {
  if (store.mailRows === null || store.mailRows === undefined) return { served: false };
  if (op === MAIL_ROW_OPS.ASK) return serveMailRowAsk(store, fields, judge, { leftFirst: true });
  if (op === MAIL_ROW_OPS.SEEN) return serveMailSeen(store, fields, judge);
  if (op === MAIL_ROW_OPS.PIN) return serveMailPins(store, fields, judge);
  if (op === MAIL_ROW_OPS.MUTE) return serveMailMute(store, fields, judge);
  if (op === MAIL_ROW_OPS.LATER) return serveMailLater(store, fields, judge);
  if (op === MAIL_ROW_OPS.STATUS) return store.mailRows.writer.status(fields, judge);
  if (op === MAIL_ROW_OPS.CHECK) return checkInShares((cursor) => store.mailRows.writer.check({ ...fields, cursor }), { cursor: fields?.cursor ?? null });
  if (op === MAIL_ROW_OPS.LOOK) return lookAtAsks(store, fields, judge);
  if (op === MAIL_ROW_OPS.SETTLE) return settleAsks(store, fields, judge);
  if (op === MAIL_ROW_OPS.REOPEN) return serveReopen(store, fields, judge);
  if (op === MAIL_ROW_OPS.RULES) return serveAskRules(store, fields, judge);
  if (op === MAIL_ROW_OPS.AGED) return keepAges(store, fields, judge);
  if (op === MAIL_ROW_OPS.WHO) return serveWho(store, fields, judge);
  if (op === MAIL_ROW_OPS.TIDY) return store.mailRows.tidy(fields, judge);
  return { served: false };
}
