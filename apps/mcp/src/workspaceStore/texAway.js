/**
 * A person's Tex notes once their text lives in Tex's own object (Dev2, 2026-12-31: "move everything"; Tex's
 * `docs/decisions/texting-assistant/stores-in-tex.md`, "1:1 chats: everything moves"). The workspace's object goes on
 * holding each note's row, so who may see it is decided here as before. Of the text it keeps the key, the etag, the size
 * and whether it is encrypted (`tex_away`), which is all search needs to say what changed and who may see a result.
 *
 * Every write to those notes still comes in through this object (`texHost.js`), so the list is kept right in passing: a
 * key is marked unsettled before its write is passed on, and takes the new etag from the answer. Writes to one key go one
 * at a time. A key left unsettled (the answer was lost) is in no search result until it has been asked for again.
 *
 * The copy of the notes this object had (`tex_objects`, `tex_chunks`) is never read again and never changed.
 */

import { META, unpack } from "../../../../packages/shared/src/texContract/texStoreWire.cjs";
import { isEncryptedNote } from "../encryption.js";
import { TEX_TABLES } from "../texStore/objects.js";
import { hasTable } from "./hasTable.js";

export const AWAY_TABLE = "tex_away";
/** The etag of a note whose newest write has not answered: no candidate and no indexed copy ever has it, and search asks for the note whatever its size. */
export const UNSETTLED = "";
const HEAD_BYTES = 4096;

const rows = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
/** Only notes are searched: the chat's own bookkeeping (`state/`) is in no list. */
const isNote = (key) => typeof key === "string" && key.startsWith("notes/");
const decoder = new TextDecoder();
const sealedText = (bytes) => (isEncryptedNote(decoder.decode(bytes)) ? 1 : 0);

/** Whether this person's Tex notes have left the object. */
export const isAway = (sql) => hasTable(sql, AWAY_TABLE);

/**
 * The list, made from the copy that was just handed over: one synchronous step with the hand-over itself, so no write
 * falls between. Nothing changed, so nothing is told to search: its triggers come after (`searchOutbox.js` `ensure`).
 */
export function leave(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS ${AWAY_TABLE} (key TEXT PRIMARY KEY, etag TEXT NOT NULL, size INTEGER NOT NULL, sealed INTEGER NOT NULL DEFAULT 0)`);
  sql.exec(`INSERT OR REPLACE INTO ${AWAY_TABLE} (key, etag, size, sealed) SELECT key, etag, size, 0 FROM ${TEX_TABLES.objects} WHERE key >= 'notes/' AND key < 'notes0'`);
  const heads = rows(sql.exec(`SELECT key, SUBSTR(data, 1, ${HEAD_BYTES}) AS head FROM ${TEX_TABLES.chunks} WHERE key >= 'notes/' AND key < 'notes0' AND n = 0 AND SUBSTR(data, 1, 3) = CAST('---' AS BLOB)`));
  for (const { key, head } of heads) if (sealedText(new Uint8Array(head)) === 1) sql.exec(`UPDATE ${AWAY_TABLE} SET sealed = 1 WHERE key = ?`, key);
}

/** The whole list gone, with the person's Tex. */
export const forgetAway = (sql) => void (isAway(sql) && sql.exec(`DELETE FROM ${AWAY_TABLE}`));

/**
 * @param {{exec: Function}} sql
 * @param {(call: object, body?: ArrayBuffer) => Promise<Response>} ask one call to the person's Tex, where it lives now
 */
export function texAway(sql, ask) {
  /** key → the end of the last write or repair begun on it. */
  const queues = new Map();
  /** The end of the last wipe begun: a write asked for after it lands after it. */
  let wiped = null;
  const inTurn = (keys, work) => {
    const before = Promise.all([wiped, ...keys.map((key) => queues.get(key))]);
    const done = before.then(work);
    const settled = done.then(() => {}, () => {});
    for (const key of keys) queues.set(key, settled);
    void settled.then(() => {
      for (const key of keys) if (queues.get(key) === settled) queues.delete(key);
    });
    return done;
  };
  const held = (key) => rows(sql.exec(`SELECT etag, size, sealed FROM ${AWAY_TABLE} WHERE key = ?`, key))[0] ?? null;
  const keep = (key, { etag, size, sealed }) =>
    sql.exec(
      `INSERT INTO ${AWAY_TABLE} (key, etag, size, sealed) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET etag = excluded.etag, size = excluded.size, sealed = excluded.sealed
       WHERE etag != excluded.etag OR size != excluded.size OR sealed != excluded.sealed`,
      key, etag, size, sealed,
    );
  const drop = (key) => sql.exec(`DELETE FROM ${AWAY_TABLE} WHERE key = ?`, key);
  const unsettle = (key) => keep(key, { size: 0, sealed: 0, ...(held(key) ?? {}), etag: UNSETTLED });

  /** The note as Tex holds it now, and the list made right by it: `{etag, size, sealed, bytes}`, or null when it is gone. */
  const read = async (key) => {
    const answer = await ask({ op: "get", key });
    if (!answer.ok) throw new Error(`tex_away_read_${answer.status}`);
    const meta = unpack(answer.headers.get(META));
    if (meta === null) return void drop(key) ?? null;
    const bytes = new Uint8Array(await answer.arrayBuffer());
    const now = { etag: String(meta.etag), size: Number(meta.size), sealed: sealedText(bytes) };
    keep(key, now);
    return { ...now, bytes };
  };

  return {
    /** One note's text, or null when it is gone. */
    read: (key) => inTurn([key], () => read(key)),

    /** A `put`, `delete` or `wipe` passed on by `send`, the list settled by its answer. Any other call changes no note. */
    async write(call, body, send) {
      if (call?.op === "wipe") {
        // Every write already on its way first: one that landed after the wipe would outlive it.
        const done = Promise.all([wiped, ...queues.values()]).then(send);
        wiped = done.then(() => {}, () => {});
        return await done;
      }
      const named = call?.op === "put" ? [call.key] : call?.op === "delete" ? [call.keys].flat() : [];
      const keys = [...new Set(named.filter(isNote))];
      if (keys.length === 0) return await send();
      return await inTurn(keys, async () => {
        const before = new Map(keys.map((key) => [key, held(key)]));
        for (const key of keys) if (before.get(key) !== null || call.op === "put") unsettle(key);
        const answer = await send();
        if (answer.status === 422 || (answer.ok && call.op === "put" && unpack(answer.headers.get(META)) === null)) {
          // Refused, or its condition failed: nothing was written.
          for (const [key, was] of before) if (was === null) drop(key); else keep(key, was);
        } else if (answer.ok && call.op === "delete") for (const key of keys) drop(key);
        else if (answer.ok) {
          const meta = unpack(answer.headers.get(META));
          keep(call.key, { etag: String(meta.etag), size: Number(meta.size), sealed: sealedText(new Uint8Array(body)) });
        }
        return answer;
      });
    },
  };
}
