/**
 * The files of a workspace that moves between Context Cloud and its owner's Mac: pictures, PDFs, sheets, audio and
 * anything else that is not a note (`docs/decisions/storage-and-credentials/hosting-moves.md`).
 *
 * Their bytes are in the workspace's bucket, which only the gateway opens (`http/movingFiles.js`). What it finds there
 * travels with a step as `bucket`, and this side says which rows those bytes belong to, who may read them, and what is
 * missing. A picture inside a note has no row: it is known by its name among the attachments, and by nothing else.
 */

import { TexObjectRefused } from "../../../../packages/shared/src/texContract/texStoreWire.cjs";
import { isPlumbing } from "../privacy/engine.js";
import { idKeyFor, isNoteId } from "../store/noteIdKeys.js";
import { runWriteOp } from "./serveWrites.js";
import { WRITE_OPS } from "./writeOps.js";
import { WriteBatchStopped, WriteOpRefused } from "./writeRefusal.js";

export const FILES = "files/";
export const ATTACHMENTS = ".context/assets/images/";
/** The largest file a move carries. The Mac's engine keeps the same line (`engine/src/files.rs` `LARGEST`). */
export const LARGEST_FILE = 25 * 1024 * 1024;
/** What sealing in a managed bucket may add to a file, so one right at the line is judged by its own bytes. */
export const SEALED_EXTRA = 1024;
/** The names the Mac's engine keeps for an attachment: a leaf, never a way out of the folder. */
const LEAF = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

export const attachmentName = (name) => typeof name === "string" && LEAF.test(name);

/** What the bucket holds, as the gateway sent it; `null` from a step that did not look. */
export function bucketOf(body) {
  const { files, attachments } = body?.bucket ?? {};
  if (!Array.isArray(files) || !Array.isArray(attachments)) return null;
  return { files: new Map(files.map(([key, etag, size]) => [key, { etag, size }])), attachments };
}

/** The pictures and files inside notes, as items of a move, and the ones no Mac could keep. */
export function attachmentItems(bucket) {
  const items = [];
  const odd = { names: [], large: [] };
  for (const [name, etag, size] of bucket.attachments) {
    if (!attachmentName(name)) odd.names.push(name);
    else if (size > LARGEST_FILE + SEALED_EXTRA) odd.large.push(name);
    else items.push({ id: name, path: `${ATTACHMENTS}${name}`, kind: "attachment", etag, size, team: false });
  }
  return { items: items.sort((a, b) => (a.path < b.path ? -1 : 1)), odd };
}

const refuse = (code) => ({ ok: false, code });
const text = (value) => typeof value === "string" && value !== "" && value.length <= 1024;

/** Where one file's bytes are, for its owner's Mac to copy. */
export function fileKey(store, owner, { id }) {
  const row = isNoteId(id) ? store.rows.byNoteId(id) : null;
  if (row === null || row.kind !== "file" || !row.storageKey?.startsWith(FILES) || !owner.sees(row)) return refuse("NOT_FOUND");
  return { ok: true, key: row.storageKey };
}

const itsMac = (store, server) => {
  const mark = store.hosting.get();
  return mark?.place === "mac" && mark.server === server;
};

/** Where a file the Mac holds goes. The key is this side's to say, never the Mac's. */
export function fileSlot(store, { server, id, path }, plainName) {
  if (!itsMac(store, server)) return refuse("ANOTHER_MAC");
  // A file inside a note: it has no row, and the gateway has checked its name.
  if (id === undefined) return { ok: true };
  if (!isNoteId(id)) return refuse("BAD_CALL");
  const row = store.rows.byNoteId(id);
  if (row !== null) return row.kind === "file" && row.storageKey?.startsWith(FILES) ? { ok: true, key: row.storageKey } : refuse("BAD_CALL");
  if (!text(path) || isPlumbing(path) || !path.split("/").every(plainName)) return refuse("BAD_CALL");
  const key = idKeyFor(id, path);
  return key.startsWith(FILES) ? { ok: true, key, made: true } : refuse("BAD_CALL");
}

/**
 * The bytes are in the bucket: its row says so. A new one is closed to everyone but the owner in the same step, as a
 * note made on the Mac is, or not kept at all. An open folder never opens it.
 */
export async function fileFiled(store, actor, workspaceId, { server, id, path, key, etag, size, placed }, { teamReads, plainName }) {
  const slot = fileSlot(store, { server, id, path }, plainName);
  if (slot.ok !== true) return slot;
  if (slot.key !== key || typeof etag !== "string" || !Number.isSafeInteger(size)) return refuse("BAD_CALL");
  const caller = { workspaceId, scope: "private", userId: actor };
  const run = (name, fields) => runWriteOp(store, WRITE_OPS[name], { ...caller, ...fields }).answer;
  const at = store.hosting.now();
  return await store.hosting.during(async () => {
    try {
      if (slot.made !== true) {
        run("ws.write.wrote", { path: store.rows.byNoteId(id).path, key, etag, size, at, keyed: true });
        return { ok: true };
      }
      const made = run("ws.write.adopt", { path, noteId: id, key, etag, size, at, tier: "team" });
      if (made?.adopted === false || made?.ok === false) return refuse(typeof made.reason === "string" ? made.reason.toUpperCase() : "REFUSED");
      // One whoever reads its folder already read on the Mac is not, as a note is not.
      if (placed !== true && teamReads()(path)) {
        const closed = run("ws.write.sharing", { path, kind: "file", visibility: "private", actor: { userId: actor, role: "owner" } });
        if (closed.ok !== true) {
          run("ws.write.trash", { path });
          return refuse("PRIVATE");
        }
      }
      return { ok: true };
    } catch (error) {
      if (error instanceof WriteBatchStopped) return error.answer;
      if (error instanceof WriteOpRefused || error instanceof TexObjectRefused) return refuse("REFUSED");
      throw error;
    }
  });
}
