/**
 * The originals a page conversion keeps in the archive, and who may open them
 * (`docs/decisions/app-and-console/pages.md`, "The original stays no wider than its note").
 *
 * A page turned into a note leaves its original in `archive/pages/`. Whoever loses the note loses the original with it,
 * however they lost it: its own access, its folder's, a move, the trash, an erase, or a passphrase put on it. The note
 * opened to more people later opens the original to nobody: `closed` (the team lost the note) and `lost` (the people
 * who did) are kept until someone changes the original's own access.
 *
 * `ws.write.pageCopy` ties an original to its note, by their ids. After every write op (`serveWrites.js`) and every push
 * (`serveAccess.js`), in the same transaction, `settleCopies` compares who the note is open to with who it was open to,
 * and takes the difference from the original. Where this object may not decide access yet (`judgingSet`), the original
 * is marked `open`, tried again on each later change, and told of: the count goes with every write's answer
 * (`originals`), and `ws.write.originals` names them.
 */

import { commitAccess, judgingSet } from "./accessWrite.js";
import { WriteOpRefused } from "./writeRefusal.js";
import { effectiveVisibility, PrivacyOverrides } from "../privacy/engine.js";
import { isEncryptedNote, parseEncryptedNote } from "../encryption/format.js";
import { RECIPIENT_WORKSPACE } from "../encryption/primitives.js";

const SCHEMA = `CREATE TABLE IF NOT EXISTS ws_page_copies (
  copy_id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  reach TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0,
  lost TEXT NOT NULL DEFAULT '[]',
  locked INTEGER NOT NULL DEFAULT 0,
  open INTEGER NOT NULL DEFAULT 0
)`;
const INDEXES = [
  `CREATE INDEX IF NOT EXISTS ws_page_copies_note ON ws_page_copies (note_id)`,
  `CREATE INDEX IF NOT EXISTS ws_page_copies_open ON ws_page_copies (copy_id) WHERE open = 1`,
];

const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
const NOBODY = Object.freeze({ team: false, list: Object.freeze([]) });
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const text = (value) => typeof value === "string" && value !== "" && value.length <= 1024 && !value.includes("\0");
const keyOf = (grantee) => `${grantee.kind}:${grantee.id}`;
const refusal = (code) => ({ answer: { ok: false, code }, change: null, narrows: false });
const kept = (row) => ({ copyId: row.copy_id, noteId: row.note_id, reach: JSON.parse(row.reach), closed: row.closed === 1, lost: JSON.parse(row.lost), locked: row.locked === 1, open: row.open === 1 });

/** Whether a note's text is sealed and the workspace's key does not open it. One that cannot be read is taken as such. */
export function sealedToOthers(content) {
  if (!isEncryptedNote(content)) return false;
  try {
    const { recipients } = parseEncryptedNote(content);
    return !recipients.some((recipient) => recipient.kind === RECIPIENT_WORKSPACE);
  } catch {
    return true;
  }
}

/** Who may open a note besides the owners, by the rules reads are judged by: `(noteId) => {team, list}`. */
function reachIn(ctx) {
  const lists = new Map((ctx.access.set()?.rows ?? []).map((row) => [`@#${row.token}`, row.grantees.map(keyOf)]));
  const audiences = ["member", "guest"].map((audience) => {
    const held = ctx.rows.rules(audience);
    const overrides = new PrivacyOverrides();
    for (const note of held?.notes ?? []) overrides.set(note.path, note.visibility);
    return { folders: (held?.folders ?? []).map((folder) => ({ prefix: folder.prefix, vis: folder.visibility })), overrides };
  });
  return (noteId) => {
    const path = ctx.rows.byNoteId(noteId)?.path;
    if (path === undefined || path.startsWith(".context/")) return NOBODY;
    const seen = audiences.map(({ folders, overrides }) => effectiveVisibility(path, folders, overrides));
    return { team: seen[0] === "team", list: [...new Set(seen.flatMap((visibility) => lists.get(visibility) ?? []))].sort() };
  };
}

const wider = (link, reach) => (link.closed && reach.team) || reach.list.some((who) => link.lost.includes(who));

/** `link` once its note is open to `now`: whoever had it (`was`) and has it no longer is lost to the original too. */
function lose(link, was, now, original) {
  const gone = was.list.filter((who) => !now.list.includes(who));
  const closes = was.team && !now.team;
  // Somebody named on the original who read the note as one of the team loses both.
  if (closes) gone.push(...original.list.filter((who) => !now.list.includes(who)));
  return { ...link, reach: now, closed: link.closed || closes, lost: [...new Set([...link.lost, ...gone])].sort() };
}

const save = (ctx, link) =>
  ctx.sql.exec(
    "INSERT OR REPLACE INTO ws_page_copies (copy_id, note_id, reach, closed, lost, locked, open) VALUES (?, ?, ?, ?, ?, ?, ?)",
    link.copyId, link.noteId, JSON.stringify(link.reach), link.closed ? 1 : 0, JSON.stringify(link.lost), link.locked ? 1 : 0, link.open ? 1 : 0,
  );

/** The original taken from whoever lost its note. Returns the mirror's change, or null where this object may not decide. */
function narrow(ctx, link, row) {
  const set = judgingSet(ctx);
  if (set === null) return null;
  const held = set.rows.find((record) => record.token === link.copyId && record.kind === "file") ?? null;
  const grantees = (held?.grantees ?? []).filter((grantee) => !link.lost.includes(keyOf(grantee)));
  // A list of its folder's goes with a base of its own.
  return commitAccess(ctx, set, row, { base: link.closed || held?.base !== "team" ? "private" : "team", grantees }).change;
}

/**
 * Bring every original level with its note. `changes` are the op's own; `{changes, open}` are the further ones, for the
 * mirror, and how many originals are still open to somebody who lost the note. Inside the change's transaction.
 */
export function settleCopies(ctx, changes = []) {
  if (!ctx.access || !ctx.pageCopies) return { changes: [], open: 0 };
  // full-scan-ok: one row for each page this workspace converted, and every one is compared.
  const links = all(ctx.sql.exec("SELECT * FROM ws_page_copies")).map(kept);
  if (links.length === 0) return { changes: [], open: 0 };
  // An original whose own access somebody just set is theirs to open: what its note lost before no longer closes it.
  const reset = new Set(changes.filter((change) => change.op === "access").map((change) => change.record.noteId));
  const made = [];
  let open = 0;
  let reach = reachIn(ctx);
  for (const held of links) {
    const row = ctx.rows.byNoteId(held.copyId);
    if (row === null) {
      ctx.sql.exec("DELETE FROM ws_page_copies WHERE copy_id = ?", held.copyId);
      continue;
    }
    const base = reset.has(held.copyId) && !held.open ? { ...held, closed: false, lost: [] } : held;
    const link = lose(base, held.reach, held.locked ? NOBODY : reach(held.noteId), reach(held.copyId));
    link.open = wider(link, reach(held.copyId));
    if (link.open) {
      const change = narrow(ctx, link, row);
      if (change !== null) {
        made.push(change);
        reach = reachIn(ctx);
        link.open = wider(link, reach(held.copyId));
      }
    }
    if (link.open) open += 1;
    if (JSON.stringify(link) !== JSON.stringify(held)) save(ctx, link);
  }
  return { changes: made, open };
}

/** `ws.write.pageCopy`: `{note, copy, actor: {role}}`, the paths of a page being converted and of its original. */
function pageCopy(ctx, body) {
  if (!text(body.note) || !text(body.copy) || body.note === body.copy) throw new WriteOpRefused("an original names its note and itself");
  if (body.actor?.role !== "owner") return refusal("FORBIDDEN");
  const [note, copy] = [body.note, body.copy].map((path) => ctx.rows.byPath(path));
  if (![note, copy].every((row) => row?.kind === "file" && row.noteId)) return refusal("NOT_FOUND");
  // Without a set to decide by, the original could not follow its note: the page is left for a later run.
  if (judgingSet(ctx) === null) return refusal("NOT_READY");
  const reach = reachIn(ctx);
  const before = all(ctx.sql.exec("SELECT * FROM ws_page_copies WHERE copy_id = ?", copy.noteId)).map(kept)[0];
  const original = reach(copy.noteId);
  const now = reach(note.noteId);
  // Somebody named on the original of a team's note was named there on purpose, and has lost nothing.
  const was = { team: original.team, list: now.team ? [] : original.list };
  const link = lose({ copyId: copy.noteId, noteId: note.noteId, closed: false, lost: [], locked: false, open: false, ...(before ? { closed: before.closed, lost: before.lost } : {}) }, was, now, original);
  save(ctx, link);
  return { answer: { ok: true }, change: null, narrows: false };
}

/**
 * `ws.write.originals`: settled again, and the originals still open to somebody who lost their note, by path. With
 * `note`, a note just brought back, also `closed`: its original, where that stays closed to people the note is open to.
 */
function originals(ctx, body) {
  if (body.note !== undefined && !text(body.note)) throw new WriteOpRefused("a note is named by its path");
  const noteId = body.note === undefined ? undefined : ctx.rows.byPath(body.note)?.noteId;
  const links = noteId ? all(ctx.sql.exec("SELECT * FROM ws_page_copies WHERE note_id = ?", noteId)).map(kept) : [];
  const reach = links.length > 0 ? reachIn(ctx)(noteId) : NOBODY;
  const closed = links.filter((link) => wider(link, reach)).flatMap((link) => ctx.rows.byNoteId(link.copyId)?.path ?? []);
  return { answer: { ok: true, ...(closed.length > 0 ? { closed } : {}) }, change: null, narrows: false, names: () => openOriginals(ctx) };
}

const openOriginals = (ctx) =>
  all(ctx.sql.exec("SELECT copy_id FROM ws_page_copies WHERE open = 1")).flatMap(({ copy_id: id }) => ctx.rows.byNoteId(id)?.path ?? []).sort();

export const PAGE_COPY_WRITE_OPS = { "ws.write.pageCopy": pageCopy, "ws.write.originals": originals };

/** The table, and `noted`, the object's `onPut`: a passphrase put on a note, or taken off, by its bytes. Answers whether a flush is owed. */
export function pageCopies(sql) {
  sql.exec(SCHEMA);
  for (const index of INDEXES) sql.exec(index);
  return {
    noted(store, key, change, now = Date.now()) {
      const noteId = change?.changed === true ? NOTE_KEY.exec(key)?.[1] : undefined;
      if (noteId === undefined) return false;
      const links = all(sql.exec("SELECT * FROM ws_page_copies WHERE note_id = ?", noteId));
      if (links.length === 0) return false;
      const locked = sealedToOthers(new TextDecoder().decode(change.bytes)) ? 1 : 0;
      if (links.every((link) => link.locked === locked)) return false;
      sql.exec("UPDATE ws_page_copies SET locked = ? WHERE note_id = ?", locked, noteId);
      return settleStore(store, now).changes.length > 0;
    },
  };
}

/** `settleCopies` over an object's store, its changes queued. Returns `{changes, open}`. */
export function settleStore(store, now) {
  const settled = settleCopies({ rows: store.rows, sql: store.sql, access: store.access, pageCopies: store.pageCopies, now });
  const workspaceId = store.rows.workspaceId();
  if (workspaceId !== null) for (const change of settled.changes) store.mirror?.enqueue(workspaceId, change, now);
  return settled;
}
