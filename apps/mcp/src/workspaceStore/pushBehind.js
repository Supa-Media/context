/**
 * A push read before the control plane had this object's own changes (`docs/decisions/storage-and-credentials/
 * object-row-writes.md`, "A push that is behind the object").
 *
 * The object changes a note's place or access itself and tells the control plane behind it. A push rendered in
 * between carries a newer access version and older facts, so the version alone cannot refuse it, and refusing it whole
 * would lose the control plane's own change, which is why it was sent. What the push has not seen is laid over it
 * instead, as the control plane lays the same changes over its own rows when they reach it
 * (`apps/convex/functions/objectAccessMirror.ts`):
 *
 * - access changes still queued, or taken only after the push was read (`mirrorOutbox.js` `unseen`), are made again on
 *   the set just kept. Each is a change to one row, so one the push did carry changes nothing;
 * - the rules are then rendered from that set here, each row at the path it has now, never the path it was sent at.
 *
 * Rendering them here needs this object's rendering shown equal to the control plane's for what was sent. Where it was
 * not, the rules sent are kept and each row this object has moved since has its rule added under its new path.
 */

import { narrowerVisibility } from "../privacy/engine.js";
import { keepRules } from "./accessWrite.js";

const keyOf = (grantee) => `${grantee.kind}:${grantee.id}`;
const equalFor = (parity) => ["member", "guest"].every((audience) => parity.audiences?.[audience]?.equal === true);

/** One of the object's own changes made again on `set` (`{rows: Map, pending}`). Returns whether it changed anything. */
function remake(set, { op, record }, rowOf) {
  const at = (token, kind, path) => set.rows.get(`${kind}:${token}`) ?? { token, kind, path, base: null, grantees: [] };
  const keep = (row) => set.rows.set(`${row.kind}:${row.token}`, row);
  switch (op) {
    case "access": {
      const row = at(record.noteId ?? record.rowId, record.kind, record.path);
      const list = new Map(row.grantees.map((grantee) => [keyOf(grantee), grantee]));
      for (const grantee of record.removed) list.delete(keyOf(grantee));
      for (const grantee of record.added) if (list.get(keyOf(grantee))?.role !== grantee.role) list.set(keyOf(grantee), grantee);
      keep({ ...row, base: record.baseChanged ? record.base : row.base, grantees: record.listChanged ? [...list.values()] : row.grantees });
      return true;
    }
    case "accessPending":
      set.pending = set.pending.filter((entry) => entry.path !== record.path);
      if (record.base !== null) set.pending.push({ path: record.path, kind: record.kind, base: record.base, at: record.version });
      return true;
    case "adopt": {
      // The access that waited for this note's path is the note's own from here on (`accessRows.js` `takePending`).
      const waiting = set.pending.find((entry) => entry.path === record.path && entry.kind === "file");
      if (waiting === undefined) return false;
      set.pending = set.pending.filter((entry) => entry !== waiting);
      keep({ ...at(record.noteId, "file", record.path), base: waiting.base });
      return true;
    }
    case "narrowBases":
      for (const pin of record.rows) {
        const row = rowOf(pin.rowId);
        if (row !== null) keep({ ...at(row.token, row.kind, row.path), base: pin.base });
      }
      return true;
    case "dropGrantee":
      for (const row of [...set.rows.values()]) keep({ ...row, grantees: row.grantees.filter((grantee) => grantee.kind !== record.kind || grantee.id !== record.id) });
      return true;
    default:
      return false;
  }
}

/** The rules sent, with every moved row's own rule under its new path too. Never wider for a path already named. */
function withMovedRows(rules, moved) {
  const add = (list, field, kind) => {
    const named = new Map(list.map((entry) => [entry[field], entry.visibility]));
    const out = new Map(named);
    for (const row of moved) {
      const visibility = row.kind === kind ? named.get(row.sent) : undefined;
      if (visibility !== undefined) out.set(row.live, narrowerVisibility(named.get(row.live), visibility));
    }
    return [...out].map(([path, visibility]) => ({ [field]: path, visibility }));
  };
  return { ...rules, folders: add(rules.folders, "prefix", "folder"), notes: add(rules.notes, "path", "file") };
}

/**
 * Bring a push's access set and rules, just kept, up to what this object has already done. `parity` is how this
 * object's rendering of the set as sent compares with the rules sent; `readAt` is when the control plane read them.
 * Inside the push's transaction.
 */
export function catchUpPush(store, parity, readAt, now) {
  const moved = store.access.moved();
  if (!equalFor(parity)) {
    if (moved.length === 0) return;
    for (const audience of ["member", "guest"]) {
      const held = store.rows.rules(audience);
      if (held !== null) store.rows.putRules(withMovedRows(held, moved), audience);
    }
    return;
  }
  const unseen = store.mirror?.unseen?.(readAt) ?? [];
  if (moved.length === 0 && unseen.length === 0) return;
  const held = store.access.set();
  const set = { rows: new Map(held.rows.map((row) => [`${row.kind}:${row.token}`, row])), pending: held.pending };
  if (unseen.filter((change) => remake(set, change, store.access.rowOf)).length > 0) store.access.amend({ rows: [...set.rows.values()], pending: set.pending });
  keepRules({ access: store.access, rows: store.rows, now }, held.version);
}
