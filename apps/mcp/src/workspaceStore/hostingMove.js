/**
 * The workspace object's part in moving a workspace between Context Cloud and its owner's Mac
 * (`docs/decisions/storage-and-credentials/hosting-moves.md`).
 *
 * Where the live notes are is one mark here (`ws_meta` `hosting`), which decides whether anything may change them:
 * - none: they are here, and nothing below is in the way;
 * - `held`: the Mac has copied them and is comparing. Nothing here changes until it lets go or its lease runs out;
 * - `switching`: the control plane is being asked. Only its answer ends this, never the clock alone: a lease that ran
 *   out here while the control plane had said yes would let the backup take edits the Mac never sees;
 * - `mac`: the notes here are a backup copy. Only the Mac that holds them may bring it up to date, to move back.
 *
 * Files that are not notes are in `hostingFiles.js`. Nothing here deletes a note or a file. One deleted on the Mac goes to this workspace's trash when it moves back.
 */

import { eligible, readDocument, replaceText } from "@context/collaboration";
import { etagHex } from "../../../../packages/shared/src/texContract/objectEtag.cjs";
import { TexObjectRefused } from "../../../../packages/shared/src/texContract/texStoreWire.cjs";
import { isEncryptedNote } from "../encryption/format.js";
import { MARKER_KEY } from "../encryption/primitives.js";
import { canSee, effectiveVisibility, isPlumbing } from "../privacy/engine.js";
import { isNoteId } from "../store/noteIdKeys.js";
import { ACCESS_HOMES } from "./access.js";
import { HOMES } from "./api.js";
import { parsedRules } from "./parsedRules.js";
import { recordVersion, serveInObject } from "./collabReplace.js";
import { serveCreateNote } from "./createNote.js";
import { ATTACHMENTS, attachmentItems, bucketOf, fileFiled, fileKey, FILES, fileSlot, LARGEST_FILE, SEALED_EXTRA } from "./hostingFiles.js";
import { all } from "./hostingMark.js";
import { judgeFor } from "./serve.js";
import { runWriteOp } from "./serveWrites.js";
import { treeOps } from "./treeOps.js";
import { WRITE_OPS } from "./writeOps.js";
import { WriteBatchStopped, WriteOpRefused } from "./writeRefusal.js";

/** How long a hold keeps writers out between two calls of the Mac that made it. */
export const HOLD_MS = 90_000;
/** Longer than any request that could still be carrying the control plane's answer. */
export const SWITCH_MS = 5 * 60_000;
export const PAGE = 500;
/** Text one read answers, before the note that passes it. A note is at most a few MB. */
const READ_BYTES = 1024 * 1024;
const MAX_OPS = 200;
const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
/** The names the Mac's engine keeps: no control characters or backslashes, no spaces at either end. */
const PLAIN_NAME = /^(?!\s)[^\p{Cc}\\]*[^\s\p{Cc}\\]$/u;

const plainName = (name) => PLAIN_NAME.test(name);

const idOf = (row) => row.noteId ?? row.id;
const refuse = (code, extra = {}) => ({ ok: false, code, ...extra });

const ownersEye = (store, actor) => judgeFor(store.rows, { scope: "private", groups: [], userId: actor }, store.members);

/** Whether anyone on the team reads a path, named by nobody. Rules nobody holds say no. */
function teamsEye(store) {
  const held = store.rows.rules("member");
  if (held === null) return () => false;
  const { rules, overrides } = parsedRules(held);
  return (path) => canSee(path, "team", rules, overrides, new Set());
}

/**
 * What a move carries: every live folder, note and file, with its id kept, its version, and whether the team reads it.
 * Files are carried only by a step that says what the `bucket` holds and that its Mac can keep them.
 */
function inventory(store, actor, body = {}) {
  const bucket = bucketOf(body);
  const carries = body.files === true && bucket !== null;
  const owner = ownersEye(store, actor);
  const team = teamsEye(store);
  const items = [];
  const ids = new Set();
  const paths = new Set();
  const odd = { files: [], hidden: 0, names: [], missing: [], twice: [], large: [] };
  let bytes = 0;
  // full-scan-ok: a move carries every folder and note, and only its owner's Mac asks, a few times a move.
  for (const row of all(store.sql.exec("SELECT id, note_id, path, kind, storage_key FROM ws_rows WHERE gone = 0 ORDER BY path"))) {
    if (row.path === "" || isPlumbing(row.path)) continue;
    const { path } = row;
    if (row.kind === "file" && !owner.sees({ path })) {
      odd.hidden += 1;
      continue;
    }
    const isNote = NOTE_KEY.test(row.storage_key ?? "");
    if (row.kind === "file" && !isNote && !(carries && row.storage_key?.startsWith(FILES))) {
      odd.files.push(path);
      continue;
    }
    const id = row.note_id ?? row.id;
    if (ids.has(id) || paths.has(path)) odd.twice.push(path);
    ids.add(id);
    paths.add(path);
    if (!path.split("/").every(plainName)) odd.names.push(path);
    if (row.kind === "folder") {
      items.push({ id, path, kind: "folder", team: team(`${path}/x.md`) });
      continue;
    }
    const head = isNote ? store.objects.head(row.storage_key) : (bucket.files.get(row.storage_key) ?? null);
    if (head === null) {
      odd.missing.push(path);
      continue;
    }
    if (!isNote && head.size > LARGEST_FILE + SEALED_EXTRA) odd.large.push(path);
    bytes += head.size;
    items.push({ id, path, kind: isNote ? "note" : "file", etag: head.etag, size: head.size, team: team(path) });
  }
  if (bucket !== null) {
    const kept = attachmentItems(bucket);
    // A Mac that cannot keep them is told how many there are, never left to find a note without its picture.
    if (!carries) odd.files.push(...bucket.attachments.map(([name]) => name));
    else {
      odd.names.push(...kept.odd.names);
      odd.large.push(...kept.odd.large);
      for (const item of kept.items) bytes += item.size;
      items.push(...kept.items);
    }
  }
  return { items, odd, bytes, carries };
}

/**
 * One line for a set of notes, the same on both sides: ids, places, texts and who may read them. Coming back,
 * `access` is left out: the rules here were never replaced and are in force again.
 */
export function digestOf(items, { access = true } = {}) {
  const lines = items.map(({ id, path, kind, etag, team }) => [id, path, kind, etag ?? "", !access ? "" : team ? "team" : "private"].join("\n")).sort();
  return etagHex(new TextEncoder().encode(lines.join("\n\n")));
}

/** Notes locked with their own key: the marker is searched for first, so only those few are read. */
function lockedNotes(store) {
  const mark = new TextEncoder().encode(MARKER_KEY);
  const decoder = new TextDecoder();
  return all(store.sql.exec("SELECT key FROM chunks WHERE n = 0 AND key >= 'notes/' AND key < 'notes0' AND instr(substr(data, 1, 4096), ?) > 0", mark))
    .map((row) => row.key)
    .filter((key) => isEncryptedNote(decoder.decode(store.objects.get(key)?.body ?? new Uint8Array(0))))
    .flatMap((key) => {
      const path = store.rows.byNoteId(NOTE_KEY.exec(key)?.[1])?.path;
      return typeof path === "string" && !isPlumbing(path) ? [path] : [];
    });
}

const counted = (n, one, many) => (n === 1 ? `1 ${one}` : `${n.toLocaleString("en-US")} ${many}`);

/** Why these notes cannot all be carried, in words for the owner, or null. */
function blockedBy(store, odd, carries) {
  const locked = lockedNotes(store);
  if (odd.files.length > 0 && carries) return `${counted(odd.files.length, "file is", "files are")} kept somewhere a computer can't copy from, so the workspace can't move whole.`;
  if (odd.files.length > 0) {
    const n = odd.files.length;
    return `This computer can't keep pictures, PDFs, sheets or other files yet, and this workspace has ${n.toLocaleString("en-US")}. It can move once ${n === 1 ? "it is" : "they are"} somewhere else.`;
  }
  if (locked.length > 0) return `${counted(locked.length, "note is", "notes are")} locked with a key. Unlock ${locked.length === 1 ? "it" : "them"} first.`;
  if (odd.hidden > 0) return `${counted(odd.hidden, "note here is", "notes here are")} not yours to open, so the workspace can't move whole.`;
  if (odd.large.length > 0) return `${counted(odd.large.length, "file is", "files are")} over ${LARGEST_FILE / 1024 / 1024} MB, the most a computer keeps. Make ${odd.large.length === 1 ? "it" : "them"} smaller first: ${odd.large[0]}`;
  if (odd.missing.length > 0) return `${counted(odd.missing.length, carries ? "note or file" : "note", carries ? "notes or files" : "notes")} could not be read in Context Cloud, so the workspace can't move whole.`;
  if (odd.names.length > 0) return `${counted(odd.names.length, "name has", "names have")} characters or spaces this computer can't keep. Rename ${odd.names.length === 1 ? "it" : "them"} first: ${odd.names[0]}`;
  if (odd.twice.length > 0) return `Two notes share one place, so a copy could lose one: ${odd.twice[0]}`;
  return null;
}

function survey(store, actor, body) {
  const { items, odd, bytes, carries } = inventory(store, actor, body);
  const people = store.members.list("members", { limit: 200 }).rows.filter((row) => row.userId !== actor).length;
  const blocked = blockedBy(store, odd, carries);
  return {
    ok: true,
    place: store.hosting.get()?.place ?? "cloud",
    notes: items.filter((item) => item.kind === "note").length,
    files: odd.files.length + items.filter((item) => item.kind === "file" || item.kind === "attachment").length,
    bytes,
    people,
    ...(blocked === null ? {} : { blocked }),
  };
}

function list(store, actor, body) {
  const { items } = inventory(store, actor, body);
  const { after = null } = body;
  // The files inside notes come last, in an order of their own, and no other path starts where theirs do.
  const last = (path) => path.startsWith(ATTACHMENTS);
  const from = typeof after === "string" ? items.findIndex(({ path }) => (last(path) === last(after) ? path > after : last(path))) : 0;
  const page = from < 0 ? [] : items.slice(from, from + PAGE);
  return { ok: true, items: page, total: items.length, ...(from >= 0 && from + PAGE < items.length ? { after: page.at(-1).path } : {}) };
}

function read(store, actor, { ids }) {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > PAGE || !ids.every(isNoteId)) return refuse("BAD_CALL");
  const owner = ownersEye(store, actor);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const notes = [];
  let bytes = 0;
  for (const id of ids) {
    if (bytes >= READ_BYTES) break;
    const row = store.rows.byNoteId(id);
    const found = row === null || !owner.sees(row) || !NOTE_KEY.test(row.storageKey ?? "") ? null : store.objects.get(row.storageKey);
    if (found === null) {
      notes.push({ id, gone: true });
      continue;
    }
    bytes += found.size;
    try {
      notes.push({ id, etag: found.etag, text: decoder.decode(found.body) });
    } catch {
      // Bytes that are not text would come back changed. Named, never bent into shape.
      notes.push({ id, unreadable: true });
    }
  }
  return { ok: true, notes };
}

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

/** Still for the comparison. The same Mac renews its own hold; anyone else's stands. */
function hold(store, { token }) {
  const { hosting } = store;
  const mark = hosting.get();
  if (!TOKEN.test(token ?? "")) return refuse("BAD_CALL");
  if (hosting.closed() && !(mark.place === "held" && mark.token === token)) return refuse(mark.place === "mac" ? "ALREADY_LOCAL" : "BUSY");
  hosting.set({ place: "held", token, until: hosting.now() + HOLD_MS });
  return { ok: true };
}

/** Lets go of a hold, or of a switch the control plane refused. Never of one it made. */
function release(store, { token, refused = null }) {
  const { hosting } = store;
  const mark = hosting.get();
  if (mark === null || mark.place === "mac") return { ok: true };
  if (mark.token !== token) return refuse("BUSY");
  // `now`: the control plane answered no. `later`: it says the notes are still here, long after anyone could have asked.
  if (mark.place === "switching" && refused !== "now" && !(refused === "later" && mark.until <= hosting.now())) return refuse("SWITCHING");
  store.hosting.set(null);
  return { ok: true };
}

/** The last look before the control plane is asked: held by this Mac still, and both copies the same to the letter. */
function prepare(store, actor, body) {
  const { token, digest, server } = body;
  const { hosting } = store;
  const mark = hosting.get();
  if (mark?.place === "mac" || mark?.place === "switching") return mark.server === server ? { ok: true, again: true } : refuse("BUSY");
  if (mark === null || mark.token !== token || !hosting.closed()) return refuse("HOLD_LOST");
  const { items, odd, carries } = inventory(store, actor, body);
  if (blockedBy(store, odd, carries) !== null) return refuse("CHANGED");
  if (digestOf(items) !== digest) return refuse("CHANGED");
  // A kept binding would open the backup for whoever asks next. Cleared first, and none is taken until this is settled.
  hosting.set({ place: "switching", token, server, until: hosting.now() + SWITCH_MS });
  store.binding.clear();
  return { ok: true };
}

/** New storage for the workspace a Mac was born with: from its first note on, only that Mac brings it up to date. */
function adopt(store, { server }) {
  const mark = store.hosting.get();
  if (mark !== null) return mark.place === "mac" && mark.server === server ? { ok: true } : refuse("ANOTHER_MAC");
  store.hosting.set({ place: "mac", server, until: store.hosting.now() + SWITCH_MS });
  store.binding.clear();
  return { ok: true };
}

function settle(store, { place, server }) {
  const mark = store.hosting.get();
  if (place === "cloud") {
    if (mark !== null && mark.server !== server) return refuse("ANOTHER_MAC");
    store.hosting.set(null);
    store.binding.clear();
    store.macPeople?.clear();
    return { ok: true };
  }
  if (mark?.server !== server) return refuse("ANOTHER_MAC");
  store.hosting.set({ place: "mac", server, until: store.hosting.now() + SWITCH_MS });
  return { ok: true };
}

/** One change the Mac made while it held the notes, made here as the owner's own. Refused by a code, never half made. */
async function applyOne(store, actor, workspaceId, op, writes) {
  const caller = { workspaceId, scope: "private", userId: actor };
  const text = (value) => typeof value === "string" && value !== "" && value.length <= 1024;
  const run = (name, fields) => runWriteOp(store, WRITE_OPS[name], { ...caller, ...fields }).answer;
  if (op.op === "folder") {
    if (!text(op.path) || isPlumbing(op.path)) return refuse("BAD_CALL");
    const made = runWriteOp(store, (ctx, { path }) => {
      const stood = treeOps(ctx.sql, { mintId: ctx.mintId }).createFolder({ path, now: ctx.now });
      if (!stood.ok) return { answer: refuse(stood.reason.toUpperCase()), change: null, narrows: false };
      const folders = stood.folders.map(({ id, noteId, path: at, role, at: clock }) => ({ id, noteId, path: at, role, at: clock }));
      const change = folders.length === 0 ? null : { op: "tree", record: { moves: [], folders, removed: [], trash: false }, objectAt: Math.max(...folders.map((row) => row.at)) };
      return { answer: { ok: true }, change, narrows: false };
    }, { ...caller, path: op.path });
    return made.answer;
  }
  if (!text(op.id)) return refuse("BAD_CALL");
  if (op.op === "create") {
    if (!isNoteId(op.id) || !text(op.path) || typeof op.text !== "string" || isPlumbing(op.path)) return refuse("BAD_CALL");
    if (op.path.split("/").some((name) => !PLAIN_NAME.test(name))) return refuse("BAD_CALL");
    const key = `notes/${op.id}.md`;
    if (store.objects.head(key) !== null) return refuse("HELD");
    const made = await serveCreateNote(store, { workspaceId, path: op.path, noteId: op.id, key, text: op.text, tier: "team", at: store.hosting.now(), contentType: "text/markdown; charset=utf-8" });
    if (made.served === true) writes.push(key);
    if (made.adopted !== true) {
      // Bytes with no row are nobody's note. Taken back, so the next try can make it again.
      if (made.served === true) store.objects.delete(key);
      return refuse(typeof made.reason === "string" ? made.reason.toUpperCase() : "REFUSED");
    }
    // Its owner was told a note made on the Mac is private to them: closed before anyone can open the workspace, or not
    // kept at all. An open folder never opens it.
    // One whoever reads its folder already read on the Mac is not (`matches` closes every other by name).
    if (op.placed !== true && teamsEye(store)(op.path)) {
      const closed = run("ws.write.sharing", { path: op.path, kind: "file", visibility: "private", actor: { userId: actor, role: "owner" } });
      if (closed.ok !== true) {
        run("ws.write.trash", { path: op.path });
        return refuse("PRIVATE");
      }
    }
    return { ok: true };
  }
  const row = store.rows.byNoteId(op.id) ?? store.rows.liveByNoteId(op.id, "folder")[0] ?? store.rows.get([op.id])[0] ?? null;
  if (row === null) return refuse("NOT_FOUND");
  if (op.op === "move") return text(op.path) ? run("ws.write.move", { from: row.path, to: op.path }) : refuse("BAD_CALL");
  if (op.op === "trash") return run("ws.write.trash", { path: row.path });
  // Put in a folder that was made private on the Mac: this side has no rule for that folder, so the note is closed.
  if (op.op === "close") return row.kind === "file" ? run("ws.write.sharing", { path: row.path, kind: "file", visibility: "private", actor: { userId: actor, role: "owner" } }) : refuse("BAD_CALL");
  if (op.op !== "text" || typeof op.text !== "string" || row.kind !== "file" || !NOTE_KEY.test(row.storageKey ?? "")) return refuse("BAD_CALL");
  return await saveText(store, workspaceId, row, op, writes);
}

/** New words as a new version of the note here, so its history in the cloud carries on from where it stopped. */
async function saveText(store, workspaceId, row, { expected, text }, writes) {
  const { path, noteId, storageKey: key } = row;
  const stored = store.objects.get(key);
  if (stored === null) return refuse("NOT_FOUND");
  if (stored.etag !== expected) return refuse("CHANGED");
  const before = new TextDecoder().decode(stored.body);
  const call = { workspaceId, path, key, noteId, record: { at: store.hosting.now() } };
  if (eligible(path, before)) {
    const saved = await serveInObject(store, call, async (engine) => {
      const document = await readDocument(engine, path);
      return await replaceText(engine, path, { documentId: document.documentId, expectedEtag: document.etag, onlyCurrent: true, text });
    }, { judged: false });
    if (saved.served !== true || saved.error) return refuse("HISTORY");
    writes.push(key);
    return { ok: true };
  }
  const bytes = new TextEncoder().encode(text);
  const etag = etagHex(bytes);
  store.objects.putPrepared(key, bytes, etag, { onlyIf: { etagMatches: expected }, httpMetadata: stored.httpMetadata, customMetadata: stored.customMetadata });
  recordVersion(store, call, { etag, size: bytes.byteLength });
  writes.push(key);
  return { ok: true };
}

async function apply(store, actor, workspaceId, { server, ops }) {
  const mark = store.hosting.get();
  if (mark?.place !== "mac" || mark.server !== server) return refuse("ANOTHER_MAC");
  if (!Array.isArray(ops) || ops.length === 0 || ops.length > MAX_OPS) return refuse("BAD_CALL");
  const results = [];
  const writes = [];
  await store.hosting.during(async () => {
    for (const op of ops) {
      let answer;
      try {
        answer = await applyOne(store, actor, workspaceId, op ?? {}, writes);
      } catch (error) {
        if (error instanceof WriteBatchStopped) answer = error.answer;
        else if (error instanceof WriteOpRefused || error instanceof TexObjectRefused) answer = refuse("REFUSED");
        else throw error;
      }
      results.push(answer.ok === true ? { ok: true } : { ok: false, code: String(answer.code ?? "REFUSED") });
    }
  });
  await store.mirrorSoon?.();
  return { ok: true, results, written: [...new Set(writes)].map((key) => NOTE_KEY.exec(key)[0].slice("notes/".length, -".md".length)) };
}

/** A note's id as the cloud keeps it (`context_engine::moves::cloud_id`): one made on a Mac is a random v4. */
const cloudId = (id) => (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-/.test(id) ? `${id.slice(0, 14)}7${id.slice(15)}` : id);

/**
 * Who each place was opened to or closed for while it was on the Mac (`macPeople.js`), made the cloud's own rules. Then
 * every place that was its owner's alone there is closed here, whatever its folder or an older setting of its own says:
 * one shared and then moved is not where it was let in, and the Mac let nobody reach it, nor anything through it. Nobody reads here until the
 * control plane has switched, so this comes first and the switch waits for all of it.
 */
function carryAccess(store, actor, workspaceId, { folders, closed }) {
  const list = Array.isArray(closed) ? closed : [];
  const places = folders !== null && typeof folders === "object" ? folders : {};
  const caller = { workspaceId, scope: "private", userId: actor };
  const set = (row, base, grantees) =>
    runWriteOp(store, WRITE_OPS["ws.write.access"], { ...caller, path: row.path, kind: row.kind, base, grantees, workspaceKind: "shared", actor: { userId: actor, role: "owner" } }).answer.ok === true;
  // A folder is where the Mac says it is: one that would not move here is still at its old place, with its notes gone.
  const folderOf = (id) =>
    (typeof places[id] === "string" ? store.rows.byPath(places[id]) : null) ?? store.rows.liveByNoteId(id, "folder")[0] ?? store.rows.get([id])[0] ?? null;
  const rowOf = ({ id, kind }) => (kind === "note" ? store.rows.byNoteId(cloudId(id)) : folderOf(id));
  for (const held of store.macPeople?.kept() ?? []) {
    const row = rowOf(held);
    if (row === null) continue;
    if (!set(row, held.base, held.people.map(({ kind, id, role }) => ({ kind, id, role })))) return false;
  }
  for (const id of list) {
    const row = typeof id !== "string" ? null : typeof places[id] === "string" ? folderOf(id) : store.rows.byNoteId(id);
    if (row === null) continue;
    const { rules, overrides } = parsedRules(store.rows.rules("member") ?? { folders: [], notes: [] });
    if (effectiveVisibility(row.path, rules, overrides) !== "private" && !set(row, "private", [])) return false;
  }
  return true;
}

/** Whether the copy here is what the Mac holds: asked before the control plane is, so the switch is of one whole copy. */
async function matches(store, actor, workspaceId, body) {
  const { server, digest, known, folders, closed } = body;
  const mark = store.hosting.get();
  if (mark === null) return { ok: true };
  if (mark.place !== "mac" || mark.server !== server || !Array.isArray(known)) return refuse("ANOTHER_MAC");
  // What the Mac never held (filed here meanwhile by the control plane) is nobody's loss and is left alone.
  const ids = new Set(known);
  const { items } = inventory(store, actor, body);
  if (digestOf(items.filter((item) => item.kind !== "folder" && ids.has(item.id)), { access: false }) !== digest) return refuse("CHANGED");
  const carried = await store.hosting.during(async () => carryAccess(store, actor, workspaceId, { folders, closed }));
  await store.mirrorSoon?.();
  return carried ? { ok: true } : refuse("ACCESS");
}

export const MOVE_PATH = "/hosting-move";
const ROUTE = "x-hosting-move";

/** The gateway's one way in: who is asking travels beside the step, never in it. */
export function hostingMoveRequest(route, step) {
  return new Request(`https://workspace-store.internal${MOVE_PATH}`, { method: "POST", headers: { [ROUTE]: JSON.stringify(route) }, body: JSON.stringify(step) });
}

export async function answerHostingMove(store, request) {
  const route = JSON.parse(request.headers.get(ROUTE) ?? "null");
  if (typeof route?.workspace !== "string" || route.workspace !== store.rows.workspaceId() || typeof route.actor !== "string") return Response.json(refuse("FORBIDDEN"));
  return Response.json(await serveHostingMove(store, route, await request.json()));
}

/**
 * One step, for the workspace's owner on their own Mac app: the gateway has checked the client, and this checks the
 * person against the object's own members.
 */
export async function serveHostingMove(store, { workspace, actor, kind }, body) {
  if (store.rows.home() !== HOMES.OBJECT || store.members.home() !== ACCESS_HOMES.OBJECT || typeof store.rows.backfilledAt() !== "number") return refuse("NOT_READY");
  if (store.members.member(actor)?.role !== "owner") return refuse("FORBIDDEN");
  // The gateway says the kind. The object's own note of it comes with the first member's change, so a workspace nobody has joined has none.
  if (kind !== "shared" || (store.members.getMeta("identity") ?? { kind }).kind !== "shared") return refuse("FORBIDDEN");
  switch (body?.action) {
    case "survey": return survey(store, actor, body);
    case "list": return list(store, actor, body);
    case "read": return read(store, actor, body);
    case "fileKey": return fileKey(store, ownersEye(store, actor), body);
    case "fileSlot": return fileSlot(store, body, plainName);
    case "fileFiled": return await fileFiled(store, actor, workspace, body, { teamReads: () => teamsEye(store), plainName });
    case "hold": return hold(store, body);
    case "release": return release(store, body);
    case "prepare": return prepare(store, actor, body);
    case "adopt": return adopt(store, body);
    case "settle": return settle(store, body);
    case "apply": return await apply(store, actor, workspace, body);
    case "matches": return await matches(store, actor, workspace, body);
    default: return refuse("BAD_CALL");
  }
}
