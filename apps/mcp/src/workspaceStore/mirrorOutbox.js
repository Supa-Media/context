/**
 * The changes a workspace object has taken and not yet mirrored to the control plane
 * (`docs/decisions/storage-and-credentials/object-row-writes.md`, "Convex keeps a mirror, written behind").
 * One row per change, in the object's own SQLite, written in the same storage transaction as the change it
 * describes (`workspaceStore/serveWrites.js`), so a change is queued if and only if it landed. Pure over a `sql`
 * with the Durable Object's shape (`exec(query, ...binds)` → cursor with `toArray()`), like `rows.js`.
 *
 * Counters (`skipped`, `failures`) are kept beside the queue for the app's and the operator's readout only.
 */

import { apartRows } from "./apartRows.js";
import { refusedAccess } from "./refusedAccess.js";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ws_mirror (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    change TEXT NOT NULL,
    at INTEGER NOT NULL
  )`,
  // Access changes and moves the control plane has taken, kept a while for the pushes that follow (`unseen`).
  `CREATE TABLE IF NOT EXISTS ws_mirror_taken (seq INTEGER PRIMARY KEY, change TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ws_mirror_taken_at ON ws_mirror_taken (at)`,
  `CREATE TABLE IF NOT EXISTS ws_mirror_meta (name TEXT PRIMARY KEY, value INTEGER NOT NULL)`,
];

/** The changes that say who may see a note (`pushBehind.js` makes them again on a push that had not seen them). */
const ACCESS_CHANGES = `('access', 'accessPending', 'adopt', 'narrowBases', 'dropGrantee')`;
/** And those that moved a row, whose rules a push names by the path it had (`pushBehind.js` `pathsHeld`). */
const MOVES = "(json_extract(change, '$.op') = 'tree' AND json_array_length(change, '$.record.moves') > 0)";
/** How long a taken access change is kept: far past the time a push is on its way. */
const TAKEN_KEPT_MS = 10 * 60 * 1000;
/** How far the control plane's clock may run ahead of this object's, as a mark allows (`marks.js`). */
const CLOCK_MARGIN_MS = 2000;
/** Fresh pushes asked for in a row before this object waits for the next one that comes on its own. */
const MAX_ASKS = 5;
/** The control plane's word for a change it leaves to this object (`treeCopyStop.ts` `TREE_COPY_STOPPED`). */
const COPY_STOPPED = "stopped";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

export function mirrorOutbox(sql) {
  for (const statement of SCHEMA) sql.exec(statement);
  const apart = apartRows(sql);
  const refused = refusedAccess(sql);
  const accessChange = (seq) => all(sql.exec(`SELECT change FROM ws_mirror WHERE seq = ? AND json_extract(change, '$.op') IN ${ACCESS_CHANGES}`, seq)).map((row) => JSON.parse(row.change))[0] ?? null;
  const counter = (name) => Number(all(sql.exec("SELECT value FROM ws_mirror_meta WHERE name = ?", name))[0]?.value ?? 0);
  const bump = (name, by) => sql.exec("INSERT INTO ws_mirror_meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = value + excluded.value", name, by);

  const outbox = {
    /** Queue one change for `workspaceId`; returns its sequence number (the order the mirror applies them in). */
    enqueue(workspaceId, change, now) {
      if (typeof workspaceId !== "string" || workspaceId === "") throw new TypeError("a mirrored change names its workspace");
      if (!change || typeof change !== "object") throw new TypeError("a mirrored change is an object");
      if (!Number.isFinite(now)) throw new TypeError("a mirrored change carries its clock");
      sql.exec("INSERT INTO ws_mirror (workspace_id, change, at) VALUES (?, ?, ?)", workspaceId, JSON.stringify(change), now);
      // Read back inside the caller's transaction, so no other write can land between the insert and this read.
      return Number(all(sql.exec("SELECT MAX(seq) AS seq FROM ws_mirror"))[0].seq);
    },

    /** The oldest queued changes, in the order they were taken: `[{seq, workspaceId, change}]`. */
    pending(limit = 100) {
      return all(sql.exec("SELECT seq, workspace_id, change FROM ws_mirror ORDER BY seq LIMIT ?", limit)).map((row) => ({
        seq: Number(row.seq),
        workspaceId: row.workspace_id,
        change: JSON.parse(row.change),
      }));
    },

    /**
     * What the control plane said of `items` (`pending`'s): the seqs it `applied`, and those it `skipped`
     * (`[{seq, reason}]`), which are dropped. A move it did not take is remembered as it goes (`apartRows.js`), so this
     * runs in one transaction. Only locally held moves also need the short-lived path history. Access changes
     * stay in the stopped-access log until the control plane catches up.
     */
    answered(items, applied, skipped, now = Date.now(), heldMoves = []) {
      const took = new Set(applied);
      const reasons = new Map(skipped.map((entry) => [entry.seq, entry.reason ?? null]));
      apart.answered(
        items.flatMap(({ seq, change }) => (took.has(seq) ? [{ change, taken: true }] : reasons.has(seq) ? [{ change, taken: false, reason: reasons.get(seq) }] : [])),
        now,
      );
      // Before the changes taken: one of those may be the later word on the same row.
      outbox.stopped([...reasons].filter(([, reason]) => reason === COPY_STOPPED).map(([seq]) => seq), now);
      outbox.taken([...applied, ...heldMoves], now);
      outbox.drop([...reasons.keys()]);
      outbox.noteSkipped(skipped.length);
    },

    /** Whether the control plane said, recently enough to be believed, that it keeps no copy of `workspaceId`. */
    copyStopped(workspaceId, now) {
      return counter(`stopped:${workspaceId}`) > now;
    },

    noteCopyStopped(workspaceId, until) {
      sql.exec("INSERT OR REPLACE INTO ws_mirror_meta (name, value) VALUES (?, ?)", `stopped:${workspaceId}`, until);
    },

    noteCopyKept(workspaceId) {
      sql.exec("DELETE FROM ws_mirror_meta WHERE name = ?", `stopped:${workspaceId}`);
    },

    /** The mirror applied these: forgotten, but for the access changes and moves a push may still arrive without. */
    taken(seqs, now = Date.now()) {
      for (const seq of seqs) {
        const change = accessChange(seq);
        if (change !== null) refused.took(seq, change, now);
        sql.exec(`INSERT OR REPLACE INTO ws_mirror_taken (seq, change, at) SELECT seq, change, ? FROM ws_mirror WHERE seq = ? AND (json_extract(change, '$.op') IN ${ACCESS_CHANGES} OR ${MOVES})`, now, seq);
      }
      sql.exec("DELETE FROM ws_mirror_taken WHERE at < ?", now - TAKEN_KEPT_MS);
      outbox.drop(seqs);
    },

    /** The mirror answered `stopped` to these: what the access changes among them said is kept (`refusedAccess.js`). Called before they are dropped. */
    stopped(seqs, now = Date.now()) {
      for (const seq of [...seqs].sort((a, b) => a - b)) {
        const change = accessChange(seq);
        if (change !== null) refused.keep(seq, change, now);
      }
    },

    /** End the kept words that `set`, read at `readAt`, says for itself. */
    settleStopped(set, readAt) {
      refused.settle(set, readAt - CLOCK_MARGIN_MS);
    },

    /**
     * The access changes a push read at `readAt` may not have seen, oldest first: taken since then, still queued, or
     * kept (`stopped`). Not a push asked for (`askPush`), which changes nothing. `coming`: only those a fresh push would
     * have.
     */
    unseen(readAt, { coming = false } = {}) {
      const taken = all(sql.exec(`SELECT seq, change FROM ws_mirror_taken WHERE at >= ? AND json_extract(change, '$.op') IN ${ACCESS_CHANGES}`, readAt - CLOCK_MARGIN_MS));
      // full-scan-ok: the queue holds only what the mirror has not taken yet, and every queued access change is wanted.
      const queued = all(sql.exec(`SELECT seq, change FROM ws_mirror WHERE json_extract(change, '$.op') IN ${ACCESS_CHANGES}`));
      const known = [...taken, ...queued].map((row) => ({ seq: Number(row.seq), change: JSON.parse(row.change) }));
      const changes = coming ? known : [...known, ...refused.changes()];
      return changes.sort((a, b) => a.seq - b.seq).map(({ change }) => change).filter((change) => change.record.rows?.length !== 0);
    },

    /** The moves a push read at `readAt` may not have seen, trash and restore among them, oldest first: `[{kind, from, to}]`. `queue: false` leaves out those not taken yet. */
    unseenMoves(readAt, { queue = true } = {}) {
      const taken = all(sql.exec(`SELECT seq, change FROM ws_mirror_taken WHERE at >= ? AND ${MOVES}`, readAt - CLOCK_MARGIN_MS));
      // full-scan-ok: the queue holds only what the mirror has not taken yet, and every queued move is wanted.
      const queued = queue ? all(sql.exec(`SELECT seq, change FROM ws_mirror WHERE ${MOVES}`)) : [];
      return [...taken, ...queued].sort((a, b) => Number(a.seq) - Number(b.seq)).flatMap((row) => JSON.parse(row.change).record.moves);
    },

    /** Whether the access changes kept here last put `kind:id` on any row. */
    lastPut(kind, id) {
      const on = new Set();
      const holds = (grantee) => grantee.kind === kind && grantee.id === id;
      for (const { op, record } of outbox.unseen(0)) {
        if (op === "dropGrantee" && holds(record)) on.clear();
        if (op !== "access") continue;
        const row = `${record.kind}:${record.noteId ?? record.rowId}`;
        if ((record.removed ?? []).some(holds)) on.delete(row);
        if ((record.added ?? []).some(holds)) on.add(row);
      }
      return on.size > 0;
    },

    /** Who the access changes kept here last put on a row: `kind:id` to `{kind, id, role}`. Whoever they last took off is not named. */
    lastList(token, kind) {
      const list = new Map();
      for (const { op, record } of outbox.unseen(0)) {
        if (op === "dropGrantee") list.delete(`${record.kind}:${record.id}`);
        if (op !== "access" || (record.noteId ?? record.rowId) !== token || record.kind !== kind) continue;
        for (const grantee of record.removed ?? []) list.delete(`${grantee.kind}:${grantee.id}`);
        for (const grantee of record.added ?? []) list.set(`${grantee.kind}:${grantee.id}`, { kind: grantee.kind, id: grantee.id, role: grantee.role });
      }
      return list;
    },

    /**
     * Ask the control plane for a push of its access as it is after everything queued: a change of nothing, judged
     * against a version it never holds (`objectAccessMirror.ts` `settleVersion`). Returns whether it was queued.
     */
    askPush(workspaceId, version, now) {
      const asked = counter("asks");
      if (asked >= MAX_ASKS) return false;
      bump("asks", 1);
      outbox.enqueue(workspaceId, { op: "narrowBases", record: { rows: [], baseVersion: -1, version }, objectAt: now }, now);
      return true;
    },

    /** A push came that needed no other after it. */
    pushSettled() {
      sql.exec("DELETE FROM ws_mirror_meta WHERE name = 'asks'");
    },

    /** Forget changes the mirror has refused for good. */
    drop(seqs) {
      for (const seq of seqs) sql.exec("DELETE FROM ws_mirror WHERE seq = ?", seq);
    },

    count() {
      return Number(all(sql.exec("SELECT COUNT(*) AS n FROM ws_mirror"))[0].n);
    },

    noteSkipped(n) {
      if (n > 0) bump("skipped", n);
    },

    noteFailure() {
      bump("failures", 1);
    },

    stats() {
      return { pending: outbox.count(), skipped: counter("skipped"), failures: counter("failures") };
    },
  };
  return outbox;
}
