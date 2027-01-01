import { meetingMonths } from "./meetingMonths.js";
/**
 * The workspace object's write ops (`docs/decisions/storage-and-credentials/object-row-writes.md`). Each is
 * `(ctx, body) => {answer, change?, narrows}`, run inside the object's storage transaction by `serveWrites.js`:
 * `ctx` is `{rows, sql, members, now, lookupLive, mintId}`: the rows and the object's SQL, the membership store (or null) that
 * judges a member's reading, the clock, a lookup of the live row at a path, and `mintId` for a row the object makes. `change` is what the mirror gets (`workspaceStore/mirrorOutbox.js`);
 * `narrows` says whether the answer waits for the mirror (taking access away does; a save does not).
 */

import { writeAccess } from "./accessWrite.js";
import { dropGrantee } from "./accessDrop.js";
import { narrowMoves } from "./accessMove.js";
import { SHARING_OP, writeSharing } from "./sharingWrite.js";
import { TREE_WRITE_OPS } from "./treeWrites.js";
import { FOLDER_JOB_WRITE_OPS } from "./folderJobWrites.js";
import { ARRANGE_WRITE_OPS } from "./arrangeWrites.js";
import { MOVE_WRITE_OPS } from "./moveWrites.js";
import { PAGE_COPY_WRITE_OPS } from "./pageCopies.js";
import { MOVE_MANY_WRITE_OPS } from "./moveManyWrites.js";
import { CHAT_HOME_WRITE_OPS } from "./chatHomeWrite.js";
import { WriteOpRefused } from "./writeRefusal.js";
import { noteBorn } from "./moveLog.js";
import { treeOps } from "./treeOps.js";
import folderRoles from "../../../../packages/shared/src/folderRoles.cjs";
import { effectiveVisibility, isPlumbing, PrivacyOverrides } from "../privacy/engine.js";
import { idKeyFor, isNoteId } from "../store/noteIdKeys.js";
import { texKeyFor } from "../store/texRouting.js";
import { texHomeOwner } from "./lookupMiss.js";

export { WriteOpRefused };

const MAX_TEXT = 1024;
const text = (value) => typeof value === "string" && value !== "" && value.length <= MAX_TEXT && !value.includes("\0");
const optionalText = (value) => value === undefined || text(value);
const NOT_FOUND = Object.freeze({ answer: Object.freeze({ ok: false, code: "NOT_FOUND" }), change: null, narrows: false });

/** `ws.write.wrote`: a file's bytes were written to storage; its row takes the new etag, size and time. */
function wrote(ctx, body) {
  if (!text(body.path)) throw new WriteOpRefused("a write names its path");
  if (!text(body.key)) throw new WriteOpRefused("a write names its storage key");
  if (!text(body.etag)) throw new WriteOpRefused("a write names its etag");
  if (body.size !== undefined && !(Number.isFinite(body.size) && body.size >= 0)) throw new WriteOpRefused("a size is a number of bytes");
  if (body.at !== undefined && !Number.isFinite(body.at)) throw new WriteOpRefused("a clock is a finite number");
  if (typeof body.keyed !== "boolean") throw new WriteOpRefused("a write says whether it is keyed");
  if (!optionalText(body.keyEtag)) throw new WriteOpRefused("a key etag is text");

  const found = ctx.lookupLive(body.path);
  if (found === null || found.kind !== "file") return { ...NOT_FOUND };
  // A write to another key than the row's (the row moved on to a new key since) is the control plane's to judge.
  if (typeof found.storageKey === "string" && found.storageKey !== body.key) return { ...NOT_FOUND };
  // The write is when the note changed, as the control plane's rows say it (`observeRows.ts`), at the same clock. Without
  // it a listing kept a saved note's old time, so nothing asking "changed since" saw the save.
  const changed = found.etag !== body.etag || (body.size !== undefined && found.size !== body.size);
  const fields = { etag: body.etag, ...(body.size !== undefined ? { size: body.size } : {}), ...(changed ? { uploaded: body.at ?? ctx.now } : {}) };
  const row = ctx.rows.originate({ id: found.id, fields }, ctx.now);
  if (row === null) return { ...NOT_FOUND };

  const record = {
    path: found.path,
    key: body.key,
    etag: body.etag,
    ...(body.size !== undefined ? { size: body.size } : {}),
    ...(body.at !== undefined ? { at: body.at } : {}),
    keyed: body.keyed,
    ...(body.keyEtag !== undefined ? { keyEtag: body.keyEtag } : {}),
  };
  return { answer: { ok: true, at: row.at }, change: { op: "wrote", record, objectAt: row.at }, narrows: false };
}

/** The answer for a new note the object leaves to the control plane: nothing was written, and the caller asks there. */
const DEFER = Object.freeze({ answer: Object.freeze({ ok: false, code: "DEFER" }), change: null, narrows: false });
/** DEFER with why, for the gateway's log (`workspace_object_adopt_deferred`): a short code, never a path. */
const deferred = (reason) => ({ answer: { ok: false, code: "DEFER", reason }, change: null, narrows: false });
/** A path's visibility under the rules the object holds, read as `serve.js` `parsedRules` reads them for `canSee`. */
function heldVisibility(held, path) {
  const overrides = new PrivacyOverrides();
  for (const note of held.notes) overrides.set(note.path, note.visibility);
  return effectiveVisibility(path, held.folders.map((folder) => ({ prefix: folder.prefix, vis: folder.visibility })), overrides);
}
/** Whether `path` is private only while a record stands (`accessRows.js` `memberRules`). */
function closedForNow(ctx, path) {
  const member = ctx.access?.memberRules?.(ctx.now) ?? null;
  return member !== null && member.lasting !== member.rules && heldVisibility(member.lasting, path) !== "private";
}
const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/**
 * `ws.write.adopt`: a new note's row, made here at the object's clock, for bytes the gateway just wrote at the note's
 * own id key. Only the plain case is taken; every other answers DEFER and the control plane adopts it as before:
 *  - the key is the id key for the path (a Tex home's key is the control plane's), and the path is not plumbing;
 *  - its folder is a live folder here (standing up folders, and a built-in folder's default name, are not done here);
 *  - nothing live holds the path, and no live row holds the note id (a name taken is the control plane's to name), but
 *    for this same note, whose adoption is being asked again;
 *  - the note is no wider here than the writer asked (`tier`): a note meant to be private is adopted only where the
 *    rules held here already make it private, and not only for as long as a record stands (`apartRows.js`), so no reader
 *    of the object sees it before its narrowing lands.
 */
function adopt(ctx, body) {
  if (!text(body.path)) throw new WriteOpRefused("an adoption names its path");
  if (!isNoteId(body.noteId)) throw new WriteOpRefused("an adoption names its note id");
  if (!text(body.key)) throw new WriteOpRefused("an adoption names its storage key");
  if (!text(body.etag)) throw new WriteOpRefused("an adoption names its etag");
  if (body.size !== undefined && !(Number.isFinite(body.size) && body.size >= 0)) throw new WriteOpRefused("a size is a number of bytes");
  if (!Number.isFinite(body.at)) throw new WriteOpRefused("an adoption carries its clock");
  if (body.tier !== "private" && body.tier !== "team") throw new WriteOpRefused("an adoption names the tier it was written for");

  const { path, noteId, key } = body;
  // The same adoption asked twice, its first answer lost: the row is this note's already, wherever it was moved since.
  const own = ctx.rows.byNoteId(noteId);
  if (own !== null && own.storageKey === key) return { answer: { ok: true, adopted: true, at: ctx.now }, change: null, narrows: false };
  if (isPlumbing(path)) return deferred("plumbing");
  // A new note in a Tex home is kept in that Tex object (`lookupMiss.js` `texHomeOwner`): its key is that object's, and
  // its folder must already be here. Any other key that is not the note's id key is the control plane's.
  const texOwner =
    key === idKeyFor(noteId, path)
      ? null
      : texHomeOwner(ctx.rows, path, {
          workspaceId: body.workspaceId,
          workspaceKind: body.workspaceKind ?? null,
          sealsChats: ctx.access?.sealsChats?.() ?? null,
          chatHomes: ctx.access?.chatHomes?.() ?? null,
          chatHome: body.chatHome ?? null,
        });
  if (key !== idKeyFor(noteId, path) && (texOwner === null || key !== texKeyFor(texOwner, idKeyFor(noteId, path)))) return deferred("key");
  const parent = parentOf(path);
  const folder = parent === "" ? null : ctx.lookupLive(parent);
  if (folder !== null && folder.kind !== "folder") return deferred("parent_file");
  // A missing folder is stood up here, unless the path's first name is a built-in folder's that no root folder has:
  // Convex reads that name as the folder doing the job now (`folderJobs.ts` `canonicalJobPath`), so it is its to place.
  // `firstLayout`: a new workspace's own first folders (`lib/scaffold/inObject.ts`), which are what will do those jobs.
  if (parent !== "" && folder === null && typeof ctx.sql?.exec !== "function") return deferred("no_sql");
  if (parent !== "" && folder === null && body.firstLayout !== true && reroutedByJob(ctx, path)) return deferred("job_folder");
  const there = ctx.lookupLive(path);
  // `noTwin`: a landing from another workspace makes no second name that differs from one here only in capitals.
  if (there !== null || (body.noTwin === true && hasTwin(ctx, path))) return deferred("taken");
  if (own !== null) return deferred("note_id_held");
  const held = ctx.rows.rules("member");
  if (held === null) return deferred("no_rules");
  if (body.tier === "private" && (heldVisibility(held, path) !== "private" || closedForNow(ctx, path))) return deferred("wider_here");

  let stood = null;
  if (parent !== "" && folder === null) {
    stood = treeOps(ctx.sql, { mintId: ctx.mintId }).createFolder({ path: parent, now: ctx.now });
    if (stood.ok !== true || stood.created !== true) return deferred("folders");
    // A folder closed before it was made (a copied one, `live/fileCopy.js`) holds that itself from here on, as a note does.
    for (const made of stood.folders) ctx.access?.takePending?.(made.path, "folder", made.noteId ?? made.id, ctx.now, { late: body.tier === "private" });
  }

  const row = ctx.rows.originateNew(
    { id: ctx.mintId(), noteId, path, kind: "file", storageKey: key, etag: body.etag, uploaded: body.at, ...(body.size !== undefined ? { size: body.size } : {}) },
    ctx.now,
  );
  // Its bytes were written a moment ago: its links are read from here, whatever moved in between (`moveLog.js`).
  noteBorn(ctx.sql, key);
  // The tier asked for this path before its row existed becomes the row's own access, in this transaction
  // (`accessRows.js` `takePending`): the rule is then held by the note, not by its path alone.
  ctx.access?.takePending?.(path, "file", noteId, ctx.now, { late: body.tier === "private" });
  const record = { path, noteId, key, etag: body.etag, ...(body.size !== undefined ? { size: body.size } : {}), at: body.at, objectId: row.id };
  const adopted = { op: "adopt", record, objectAt: row.at };
  if (stood === null) return { answer: { ok: true, adopted: true, at: row.at }, change: adopted, narrows: false };
  // The folders first, so Convex holds them (by the object's ids) before the note it adopts beneath them.
  const folders = stood.folders.map((made) => ({ id: made.id, noteId: made.noteId, path: made.path, role: made.role, at: made.at }));
  const tree = { op: "tree", record: { moves: [], folders, removed: [], trash: false }, objectAt: Math.max(...folders.map((made) => made.at)) };
  return { answer: { ok: true, adopted: true, at: row.at }, changes: [tree, adopted], narrows: false };
}

/** Whether `path`, or a folder it sits in, is a live name here in other capitals. */
function hasTwin(ctx, path) {
  const parts = path.split("/");
  return parts.some((_, index) => {
    const at = parts.slice(0, index + 1).join("/");
    const held = ctx.rows.byFoldedPath?.(at) ?? null;
    return held !== null && held.path !== at && ctx.lookupLive(at) === null;
  });
}

/** Whether Convex would read `path` through a built-in folder's job (`lookupMiss.js` asks the same of a read). */
function reroutedByJob(ctx, path) {
  const first = path.slice(0, path.indexOf("/"));
  if (folderRoles.jobOfName(first) === null) return false;
  const root = ctx.lookupLive(first);
  return root === null || root.kind !== "folder";
}

/** The write ops by name. Every name starts with `ws.write.`. */
export const WRITE_OPS = Object.freeze({
  "ws.write.meetingMonths": meetingMonths,
  "ws.write.wrote": wrote,
  "ws.write.access": writeAccess,
  "ws.write.dropGrantee": dropGrantee,
  "ws.write.narrowMoves": narrowMoves,
  "ws.write.adopt": adopt,
  [SHARING_OP]: writeSharing,
  ...TREE_WRITE_OPS,
  ...MOVE_WRITE_OPS,
  ...MOVE_MANY_WRITE_OPS,
  ...PAGE_COPY_WRITE_OPS,
  ...ARRANGE_WRITE_OPS,
  ...FOLDER_JOB_WRITE_OPS,
  ...CHAT_HOME_WRITE_OPS,
});
