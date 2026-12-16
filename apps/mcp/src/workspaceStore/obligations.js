/**
 * Obligations and receipts: one model for what a position owes, whether it was asked in mail or in a doc comment
 * (SUPA-228 Step 0, "Obligation: one object and receipt for mail and comments", `@supa
 * projects/organization-and-authority/brief.md`; approved by Dev2 2026-12-16).
 *
 * An **obligation** is opened when an ask reaches someone who must answer it: role mail to a position
 * (`positionMail.js`) or a tag in a doc or comment (`docAsks.js`). It names who owes it (`owed_by`, the position's
 * holder or the tagged bot), who handles it (`handled_by`, an executive assistant acting under a named power, or the
 * same name), and when it is due.
 *
 * A **receipt** is the only thing that clears one. It records who answered, how (`reply`, `close`, `resolve`), and,
 * when an assistant answered, for whom and under which power, so every act reads "assistant for person, under power".
 * There is no other path that marks an obligation done: no expiry, no holder change, no edit.
 *
 * Lives in the workspace's own object, beside the chart (`ws_decisions`), never in the control plane. What it keeps:
 * position ids, names, note ids, thread keys and times. Never a message's words.
 */

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_obligations (id TEXT PRIMARY KEY, source TEXT NOT NULL, note_id TEXT NOT NULL, thread TEXT NOT NULL, position TEXT, owed_by TEXT NOT NULL, handled_by TEXT NOT NULL, power TEXT, via TEXT, opened_at INTEGER NOT NULL, due_at INTEGER, receipt TEXT)",
  "CREATE INDEX IF NOT EXISTS ws_obligations_thread ON ws_obligations (source, note_id, thread)",
  "CREATE INDEX IF NOT EXISTS ws_obligations_open ON ws_obligations (receipt, handled_by)",
  "CREATE TABLE IF NOT EXISTS ws_obligation_receipts (id TEXT PRIMARY KEY, obligation TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, by TEXT NOT NULL, for_whom TEXT, power TEXT, at INTEGER NOT NULL)",
];

export const SOURCES = Object.freeze(["mail", "comment"]);
export const RECEIPT_KINDS = Object.freeze(["reply", "close", "resolve"]);
/** How a handler was reached: the position's own holder, its assistant's power, or its manager while it is vacant. */
export const VIAS = Object.freeze(["holder", "assistant", "manager"]);
/** A cleared obligation and its receipt are kept this long, so whoever asked can still see how it ended. */
export const OBLIGATIONS_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const name = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 256;

/** The obligation's id: one per source, note, thread and debtor, so the same ask saved twice is one obligation. */
export function obligationId(source, noteId, thread, owedBy) {
  return [source, noteId, thread, owedBy].map((part) => encodeURIComponent(part)).join(":");
}

const made = new WeakMap();

/** @param {any} sql the workspace object's SQL (or `node:sqlite` in tests); one store per `sql`, its tables made once. */
export function obligations(sql) {
  if (made.has(sql)) return made.get(sql);
  for (const statement of SCHEMA) sql.exec(statement);
  const store = {
    /**
     * Open (or reopen with a newer ask) the obligation for one ask. An obligation already cleared by a receipt is
     * opened again only by an ask newer than its receipt: a repeated save cannot undo an answer.
     *
     * @returns {string | null} its id, or null when the fields are not a valid obligation
     */
    open({ source, noteId, thread, position = null, owedBy, handledBy = owedBy, power = null, via = "holder", at, due = null }) {
      if (!SOURCES.includes(source) || !name(noteId) || !name(thread) || !name(owedBy) || !name(handledBy)) return null;
      if (!VIAS.includes(via) || !Number.isSafeInteger(at) || (due !== null && !Number.isSafeInteger(due))) return null;
      // An assistant always acts under a power; a holder never does; a manager may (its assistant's `mail`).
      if ((via === "assistant" && power === null) || (via === "holder" && power !== null)) return null;
      const id = obligationId(source, noteId, thread, owedBy);
      const held = all(sql.exec("SELECT o.opened_at, o.receipt, r.at AS cleared_at FROM ws_obligations o LEFT JOIN ws_obligation_receipts r ON r.id = o.receipt WHERE o.id = ?", id))[0];
      if (held && (held.opened_at >= at || (held.receipt !== null && held.cleared_at >= at))) return id;
      if (held?.receipt) sql.exec("DELETE FROM ws_obligation_receipts WHERE id = ?", held.receipt);
      sql.exec(
        "INSERT INTO ws_obligations (id, source, note_id, thread, position, owed_by, handled_by, power, via, opened_at, due_at, receipt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(id) DO UPDATE SET position = excluded.position, handled_by = excluded.handled_by, power = excluded.power, via = excluded.via, opened_at = excluded.opened_at, due_at = excluded.due_at, receipt = NULL",
        id, source, noteId, thread, position, owedBy, handledBy, power, via, at, due,
      );
      return id;
    },

    /**
     * Write a receipt: the one way an obligation clears. `by` must be the one who owes it or the one handling it; any
     * other writer clears nothing, except a `close` or a `resolve`, which anyone in the thread may write (as a mail
     * close or a resolved comment thread does today; a doc ask that left its note is a `resolve` by `note`).
     * An answer older than the ask is no answer to it.
     *
     * @returns {string[]} the ids cleared
     */
    receipt({ source, noteId, thread, by, kind, at }) {
      if (!SOURCES.includes(source) || !RECEIPT_KINDS.includes(kind) || !name(by) || !Number.isSafeInteger(at)) return [];
      const open = all(sql.exec("SELECT * FROM ws_obligations WHERE source = ? AND note_id = ? AND thread = ? AND receipt IS NULL", source, noteId, thread));
      const cleared = [];
      for (const row of open) {
        if (row.opened_at > at) continue;
        const debtor = by === row.owed_by;
        const handler = by === row.handled_by;
        if (!debtor && !handler && kind === "reply") continue;
        // "assistant for person, under power": only when the handler, not the person, answered.
        const acting = handler && !debtor && row.via !== "holder";
        const receiptId = `${row.id}@${at}`;
        sql.exec(
          "INSERT INTO ws_obligation_receipts (id, obligation, kind, by, for_whom, power, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(obligation) DO NOTHING",
          receiptId, row.id, kind, by, acting ? row.owed_by : null, acting ? row.power : null, at,
        );
        sql.exec("UPDATE ws_obligations SET receipt = ? WHERE id = ? AND receipt IS NULL", receiptId, row.id);
        cleared.push(row.id);
      }
      return cleared;
    },

    /** The open obligations a name handles or owes, oldest first. */
    openFor(who) {
      if (!name(who)) return [];
      return all(sql.exec("SELECT * FROM ws_obligations WHERE receipt IS NULL AND (handled_by = ? OR owed_by = ?) ORDER BY opened_at, id", who, who));
    },

    /** One obligation with its receipt, or null. */
    get(id) {
      const row = all(sql.exec("SELECT * FROM ws_obligations WHERE id = ?", id))[0];
      if (!row) return null;
      const receipt = row.receipt === null ? null : all(sql.exec("SELECT * FROM ws_obligation_receipts WHERE id = ?", row.receipt))[0] ?? null;
      return { ...row, receipt };
    },

    /**
     * Open obligations an assistant left past their due time. They go back to the person who owes them, never to
     * another bot (brief: the `dead_letter:` fallback becomes the manager route).
     */
    overdue(now) {
      if (!Number.isSafeInteger(now)) return [];
      return all(sql.exec("SELECT * FROM ws_obligations WHERE receipt IS NULL AND power IS NOT NULL AND due_at IS NOT NULL AND due_at < ? ORDER BY due_at, id", now))
        .map((row) => ({ ...row, returnTo: row.owed_by }));
    },

    /** Forget cleared obligations (and their receipts) older than the keep window. Open ones stay. */
    prune(now) {
      if (!Number.isSafeInteger(now)) return;
      const before = now - OBLIGATIONS_KEPT_MS;
      sql.exec("DELETE FROM ws_obligation_receipts WHERE at < ?", before);
      sql.exec("DELETE FROM ws_obligations WHERE receipt IS NOT NULL AND receipt NOT IN (SELECT id FROM ws_obligation_receipts)");
    },
  };
  made.set(sql, store);
  return store;
}
