/**
 * `ws.createLinked`: the note a link to a missing note makes, made once however many times its save is sent
 * (SUPA-416). The app keeps the press on the device and sends it until it is answered, so a save that landed with
 * its answer lost is sent again. Judged by name alone, that second send makes the note again once it has been
 * renamed or deleted.
 *
 * So every send of one press names one note id (`store/noteIdKeys.js` `linkedNoteId`), and the object keeps a marker
 * for each id it has made, committed in the same transaction as the note's row. A marker, or any row holding the id
 * (live, trashed or erased), answers `repeat`: nothing is written, and nothing about the note is said. Bytes with no
 * row are an unfinished send, finished here, never reported made. The bytes of a refused send are never removed: with
 * one id for every send, they can be the live note's.
 *
 * Both save routes (the gateway's and the control plane's) reach this one op through their store, after judging the
 * person's access themselves. Calls for one workspace are taken one at a time.
 *
 * Answers: `{outcome: "created", etag, size, writes}`, `{outcome: "repeat"}`, `{outcome: "taken", etag}` (another note
 * holds the name), `{outcome: "twin"}` (the caller found a name differing only in case), `{outcome: "cap"}`, or `{outcome: "retry", reason}` (nothing can be said; send it again later).
 */

import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { HOMES } from "./api.js";
import { WRITE_OPS, WriteOpRefused } from "./writeOps.js";
import { runWriteOp } from "./serveWrites.js";
import { committed } from "./committed.js";
import { idKeyFor, linkedNoteId, isPressTime } from "../store/noteIdKeys.js";
import { liveRowByPath } from "./rowsByPath.js";
import { memoRefusedHere } from "./memoCheck.js";
import { seatRefusedHere } from "./seatCheck.js";

/** Longer than the 29 days a device keeps an untouched press, so a marker outlives every send of it. */
export const MARKER_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_PATH = 1024;

/** The markers: an id and when it was made, never a body, a path or anybody's access. */
export function linkedCreateLedger(sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_linked_creates (note_id TEXT PRIMARY KEY, completed_at INTEGER NOT NULL)");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_linked_creates_completed ON ws_linked_creates (completed_at)");
  return {
    completed: (noteId) => sql.exec("SELECT note_id FROM ws_linked_creates WHERE note_id = ? LIMIT 1", noteId).toArray().length > 0,
    complete: (noteId, now) => sql.exec("INSERT INTO ws_linked_creates (note_id, completed_at) VALUES (?, ?) ON CONFLICT(note_id) DO NOTHING", noteId, now),
    prune: (now) => sql.exec("DELETE FROM ws_linked_creates WHERE completed_at <= ?", now - MARKER_RETENTION_MS),
  };
}

/** One linked create at a time for each workspace object: the check and the commit cannot interleave. */
const queues = new WeakMap();
function inTurn(sql, run) {
  const next = (queues.get(sql) ?? Promise.resolve()).then(run, run);
  queues.set(sql, next.catch(() => {}));
  return next;
}

const retry = (reason) => ({ outcome: "retry", reason });

/**
 * `store` is the object's ready store. `fields`: `{workspaceId, path, identityPath, actor, pressedAt, text, tier, at,
 * atCap?, twinned?, writer?}`. `path` is where the note goes; `identityPath` is the path the app sent, before any folder name
 * was swapped for the workspace's own, so both routes derive one id. `actor` and `workspaceId` come from the sign-in.
 */
export async function serveCreateLinked(store, fields) {
  const { workspaceId, path, identityPath, actor, pressedAt, text, tier, at } = fields ?? {};
  if (
    typeof workspaceId !== "string" || !WORKSPACE_ID.test(workspaceId) ||
    typeof path !== "string" || !isNotePath(path) || path.length > MAX_PATH ||
    typeof identityPath !== "string" || identityPath === "" || identityPath.length > MAX_PATH ||
    typeof actor !== "string" || actor === "" || actor.length > 256 || !isPressTime(pressedAt) ||
    typeof text !== "string" || (tier !== "private" && tier !== "team") || !Number.isFinite(at)
  ) {
    return retry("bad_call");
  }
  const { rows, sql, objects } = store;
  if (!sql || !objects || typeof store.transact !== "function" || typeof store.mirror?.enqueue !== "function") return retry("not_held");
  if (rows.home() !== HOMES.OBJECT || typeof rows.backfilledAt() !== "number") return retry("not_held");
  // A note in Tex's folder is kept in Tex's own store, which this op does not write: nothing goes here instead.
  if (/^tex\//i.test(path)) return retry("tex");
  rows.pinWorkspace(workspaceId);
  const noteId = await linkedNoteId({ actor, workspace: workspaceId, path: identityPath, pressTime: pressedAt });
  return await inTurn(sql, async () => await create(store, { ...fields, noteId }));
}

async function create(store, { workspaceId, path, noteId, text, tier, at, atCap, twinned, writer }) {
  const { sql, objects } = store;
  const ledger = linkedCreateLedger(sql);
  const now = Date.now();
  ledger.prune(now);
  if (ledger.completed(noteId)) return { outcome: "repeat" };
  // A row holding the id, whatever became of it, is proof the note was made.
  if (sql.exec("SELECT id FROM ws_rows WHERE note_id = ? LIMIT 1", noteId).toArray().length > 0) {
    ledger.complete(noteId, now);
    return { outcome: "repeat" };
  }
  const there = liveRowByPath(sql, path);
  if (there !== null) {
    const etag = sql.exec("SELECT etag FROM ws_rows WHERE id = ?", there.id).toArray()[0]?.etag;
    return { outcome: "taken", ...(typeof etag === "string" ? { etag } : {}) };
  }
  // Refused only now, so a repeat is answered alike when its note has since been renamed in case alone.
  if (twinned === true) return { outcome: "twin" };
  if (atCap === true) return { outcome: "cap" };
  const refused =
    memoRefusedHere(store, { path, stored: null, next: text, writer }) ??
    seatRefusedHere({ setting: store.seatSetting?.(), root: store.areasRootNow?.(), path, stored: null, next: text, writer });
  if (refused !== null) return { outcome: "refused", code: refused.code, message: refused.message };

  const key = idKeyFor(noteId, path);
  const saver = typeof writer?.userId === "string" && writer.userId !== "" ? { saver: writer.userId } : {};
  let held = await objects.put(key, text, { httpMetadata: { contentType: "text/markdown; charset=utf-8" }, onlyIf: { etagDoesNotMatch: "*" }, ...saver });
  let body = text;
  if (held === null) {
    // An earlier send stored its text and stopped before the row. Those bytes are kept, and the note is made of them.
    const stored = await objects.get(key);
    if (stored === null || stored.body === undefined) return retry("key_held");
    body = new TextDecoder().decode(stored.body);
    held = { etag: stored.etag, size: stored.size };
  }

  const ws = WRITE_OPS["ws.write.adopt"];
  let outcome;
  try {
    outcome = runWriteOp(store, (ctx, fieldsOf) => {
      const result = ws(ctx, fieldsOf);
      if (result.answer?.adopted === true) ledger.complete(noteId, now);
      return result;
    }, { workspaceId, path, noteId, key, etag: held.etag, size: held.size, at, tier });
  } catch (error) {
    if (!(error instanceof WriteOpRefused)) throw error;
    return retry("refused");
  }
  if (outcome.answer?.adopted !== true) return retry(typeof outcome.answer?.reason === "string" ? outcome.answer.reason : "deferred");
  if (typeof store.mirrorSoon === "function") await store.mirrorSoon();
  await committed(store);
  const writes = [{ key, body }];
  // Made from an earlier send's text, and this send holds other words: said as the name being taken, so the words are
  // kept on the device and offered as any conflict is.
  if (body !== text) return { outcome: "taken", etag: held.etag, writes };
  return { outcome: "created", noteId, etag: held.etag, size: held.size, writes };
}
