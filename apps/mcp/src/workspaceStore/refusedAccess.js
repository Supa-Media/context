/**
 * What the access changes the control plane answered `stopped` to said, kept in the workspace object and laid over each
 * later push as the object's own changes are (`pushBehind.js`). `stopped` means the control plane declined to copy the
 * object's own change while `files.tree-copy-stopped` is on, not that it denied the grant: access rows live in the
 * workspace object. `lay()` never adds a grantee to the pushed set: for an add missing from the push it sets `skipped`
 * and records `leftOut` for row-name resolution only, and it can only narrow a role or giver/time.
 *
 * One word per thing changed: a row's base, one person on a row, one person dropped from every row (`EVERYWHERE`), or a
 * base waiting for a new note. A later change to the same thing takes its place, a set read since that says the same
 * ends it, and a waiting base lasts as long as any other does (`PENDING_TTL_MS`).
 *
 * Pure over a `sql` with the Durable Object's shape, as `rows.js` is.
 */

import { PENDING_TTL_MS } from "./accessRows.js";
import { underHiddenRoot } from "./treeOps.js";

const SCHEMA = `CREATE TABLE IF NOT EXISTS ws_refused_access (
  place TEXT NOT NULL, part TEXT NOT NULL, seq INTEGER NOT NULL, said TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (part, place)
)`;

const EVERYWHERE = "*";
const BASE = "base";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const personOf = (grantee) => `${grantee.kind}:${grantee.id}`;
const rowPlace = (kind, token) => `${kind}:${token}`;
const waitingPlace = (path) => `waiting:${path}`;
const baseWord = (token, kind, path, base) => ({ place: rowPlace(kind, token), part: BASE, said: { token, kind, path, base } });

export function refusedAccess(sql) {
  sql.exec(SCHEMA);
  const read = (row) => ({ place: row.place, part: row.part, seq: Number(row.seq), at: Number(row.at), said: JSON.parse(row.said) });
  // full-scan-ok: one row for each thing changed here while the copy was stopped, and every one of them is wanted.
  const words = () => all(sql.exec("SELECT place, part, seq, said, at FROM ws_refused_access ORDER BY seq")).map(read);
  const wordAt = (place, part) => all(sql.exec("SELECT place, part, seq, said, at FROM ws_refused_access WHERE place = ? AND part = ?", place, part)).map(read)[0] ?? null;
  const forget = (place, part) => sql.exec("DELETE FROM ws_refused_access WHERE place = ? AND part = ?", place, part);
  const put = ({ place, part, said }, seq, at) =>
    sql.exec(
      "INSERT INTO ws_refused_access (place, part, seq, said, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(part, place) DO UPDATE SET seq = excluded.seq, said = excluded.said, at = excluded.at WHERE excluded.seq > ws_refused_access.seq",
      place, part, seq, JSON.stringify(said), at,
    );
  // full-scan-ok: stops at the first row.
  const any = () => all(sql.exec("SELECT 1 AS found FROM ws_refused_access LIMIT 1")).length > 0;
  /**
   * A row this object held and has erased. A folder a move left empty is gone too, at its own path, and is not erased: its
   * name brings the same row back. What is kept of an erased row only takes its old entry out of the way, so far as that
   * shows nobody more, and never makes one.
   */
  const erased = ({ token, kind }) => {
    const found = all(sql.exec("SELECT gone, path FROM ws_rows WHERE note_id = ? UNION ALL SELECT gone, path FROM ws_rows WHERE id = ?", token, token));
    return found.length > 0 && found.every((row) => Number(row.gone) === 1 && (kind === "file" || underHiddenRoot(row.path)));
  };
  /** Whether a waiting base has had its hour. Not while a note born within it is still to be answered for. */
  const lapsed = ({ path, at }, now) =>
    at < now - PENDING_TTL_MS &&
    // full-scan-ok: the queue holds only what the mirror has not taken yet, and is read only for a wait past its hour.
    !all(sql.exec("SELECT change FROM ws_mirror WHERE json_extract(change, '$.op') = 'adopt' AND json_extract(change, '$.record.path') = ?", path))
      .some((row) => JSON.parse(row.change).record.at - PENDING_TTL_MS <= at);
  /** Whether `grant`, as a set sends it, is the one a word gave: by the same hand and time, where the set says them. */
  const sameGrant = (set, grant, { person, by }) => {
    const writer = person.kind === "user" || person.kind === "email" ? ((person.grantedAt === undefined ? by : person.grantedBy) ?? null) : null;
    const theirs = grant.kind === "user" || grant.kind === "email" ? (grant.grantedBy ?? null) : null;
    return !(set.granters && theirs !== writer) && !(set.dated && person.grantedAt !== undefined && grant.grantedAt !== person.grantedAt);
  };
  /** A person dropped from every row: their earlier words on single rows are over. */
  const forgetPerson = (part, seq) => sql.exec("DELETE FROM ws_refused_access WHERE part = ? AND seq < ?", part, seq);

  /** What one access change says, a word for each thing it says it of. */
  function wordsOf({ op, record }) {
    if (op === "access") {
      const token = record.noteId ?? record.rowId;
      const { kind, path } = record;
      const person = (grantee, role) => ({
        place: rowPlace(kind, token),
        part: personOf(grantee),
        said: {
          token, kind, path, role,
          // Who gave it and when, as the change said them (`pushBehind.js` `lastWords`).
          person: {
            kind: grantee.kind,
            id: grantee.id,
            ...(grantee.grantedBy !== undefined ? { grantedBy: grantee.grantedBy } : {}),
            ...(grantee.grantedAt !== undefined ? { grantedAt: grantee.grantedAt } : {}),
          },
          ...(role !== null && record.actorUserId !== undefined ? { by: record.actorUserId } : {}),
        },
      });
      return [
        ...(record.baseChanged ? [baseWord(token, kind, path, record.base)] : []),
        ...(record.listChanged ? [...record.removed.map((grantee) => person(grantee, null)), ...record.added.map((grantee) => person(grantee, grantee.role))] : []),
      ];
    }
    if (op === "narrowBases") {
      return record.rows.flatMap((pin) => {
        const row = all(sql.exec("SELECT COALESCE(note_id, id) AS token, kind, path FROM ws_rows WHERE id = ?", pin.rowId))[0];
        return row === undefined ? [] : [baseWord(row.token, row.kind, row.path, pin.base)];
      });
    }
    if (op === "dropGrantee") return [{ place: EVERYWHERE, part: personOf(record), said: { person: { kind: record.kind, id: record.id } } }];
    if (op === "accessPending") return [{ place: waitingPlace(record.path), part: BASE, said: { path: record.path, kind: record.kind, base: record.base, at: record.version } }];
    return [];
  }

  /** A new note at a path a kept base waits for: the base is the note's from here on. */
  function bornAt(record, seq, at) {
    const waiting = wordAt(waitingPlace(record.path), BASE);
    if (waiting === null || waiting.seq > seq || waiting.said.kind !== "file") return false;
    forget(waiting.place, waiting.part);
    if (waiting.said.at < record.at - PENDING_TTL_MS) return false;
    if (waiting.said.base !== null) put(baseWord(record.noteId, "file", record.path, waiting.said.base), seq, at);
    return true;
  }

  return {
    /** Keep what a change the control plane answered `stopped` to said. */
    keep(seq, change, at) {
      if (change.op === "adopt") {
        if (bornAt(change.record, seq, at)) return;
        const held = all(sql.exec("SELECT base FROM ws_access WHERE token = ? AND kind = 'file'", change.record.noteId))[0];
        if (typeof held?.base === "string") put(baseWord(change.record.noteId, "file", change.record.path, held.base), seq, at);
        return;
      }
      for (const word of wordsOf(change)) {
        if (word.place === EVERYWHERE) forgetPerson(word.part, seq);
        put(word, seq, at); // replaces an older word only
      }
    },

    /** The control plane took a change: what was kept of the same things is over. */
    took(seq, change, at) {
      if (!any()) return;
      if (change.op === "adopt") {
        bornAt(change.record, seq, at);
        return;
      }
      for (const word of wordsOf(change)) {
        if (word.place === EVERYWHERE) forgetPerson(word.part, seq);
        // Put on a row again since a drop still kept: remembered with it.
        else if (typeof word.said.role === "string" && (wordAt(EVERYWHERE, word.part)?.seq ?? Infinity) < seq) put(word, seq, at);
        else sql.exec("DELETE FROM ws_refused_access WHERE place = ? AND part = ? AND seq < ?", word.place, word.part, seq);
      }
    },

    /** End the words a set says for itself: `set` as sent, read at `before`. */
    settle(set, before, now = Date.now()) {
      const { rows } = set;
      const kept = words();
      if (kept.length === 0) return;
      const sent = new Map(rows.map((row) => [rowPlace(row.kind, row.token), row]));
      const grantOn = (row, part) => row?.grantees.find((grantee) => personOf(grantee) === part) ?? null;
      const roleOn = (row, part) => grantOn(row, part)?.role ?? null;
      const dropped = new Map(kept.filter((word) => word.place === EVERYWHERE).map((word) => [word.part, word.seq]));
      const addedTo = new Set(
        kept
          .filter((word) => typeof word.said.role === "string" && dropped.get(word.part) < word.seq)
          .map((word) => `${word.place} ${word.part}`),
      );
      for (const { place, part, at, said } of kept) {
        if (place !== EVERYWHERE && said.token === undefined) {
          if (lapsed(said, now)) forget(place, part);
          continue;
        }
        if (at > before) continue;
        let same;
        if (place === EVERYWHERE) same = rows.every((row) => roleOn(row, part) === null || addedTo.has(`${rowPlace(row.kind, row.token)} ${part}`));
        else if (part === BASE) same = (sent.get(place)?.base ?? null) === said.base;
        else if (said.role === null) same = grantOn(sent.get(place), part) === null;
        else same = !dropped.has(part) && roleOn(sent.get(place), part) === said.role && sameGrant(set, grantOn(sent.get(place), part), said);
        if (same) forget(place, part);
      }
    },

    /** What is kept, as the changes that would say it, oldest first: `[{seq, change}]`. */
    changes(now = Date.now()) {
      return words().flatMap(({ place, seq, said }) => {
        if (place === EVERYWHERE) return [{ seq, change: { op: "dropGrantee", record: said.person } }];
        if (said.token === undefined) {
          if (lapsed(said, now)) return [];
          return [{ seq, change: { op: "accessPending", record: { path: said.path, kind: said.kind, base: said.base, version: said.at } } }];
        }
        const dead = erased(said);
        const row = { rowId: said.token, noteId: said.token, kind: said.kind, path: said.path };
        if (said.person === undefined) return [{ seq, change: { op: "access", record: { ...row, baseChanged: true, base: dead ? null : said.base, listChanged: false, added: [], removed: [] } } }];
        const list = dead || said.role === null ? { added: [], removed: [said.person] } : { added: [{ ...said.person, role: said.role }], removed: [] };
        return [{ seq, change: { op: "access", record: { ...row, baseChanged: false, listChanged: true, ...list, ...(said.by !== undefined ? { actorUserId: said.by } : {}) } } }];
      });
    },
  };
}
