/**
 * An outsider's grant, judged by the workspace object that holds it (`ws.grants.view`): the object-side answer to
 * the control plane's `authorizeGrant` (`apps/convex/functions/lib/grants/outsider.ts`), so a grant the owner took
 * back here is refused at once, whatever Convex's copy of the rows still says.
 *
 * `{userId, emails, blocked?, noteId | path, list?}` → `{served: false}`, `{served: true, view: null}` or
 * `{served: true, view: {path, kind, noteId, names, mayEdit, entries?, more?}}`.
 *
 * - `served: false`: not this object's to judge. The notes or the access do not live here yet (home `object` for
 *   both), no access set or guest rules are held, or a mark is still open (`marks.js`): a narrowing Convex took may
 *   not have landed. The control plane then judges, as before. Also for a
 *   reader who has blocked somebody (`blocked` names anyone) while the held set does not say who wrote each grant
 *   (`granters`, `accessRows.js`): the block rule below cannot be applied from rows that do not name their writers.
 * - `view: null`: every refusal, alike. A path that is not there, a trashed row, a note held back, a reader with no
 *   grant here, and a reader who is a member (a member reads as a member, never through a grant). The reader cannot
 *   tell those apart.
 * - `view`: the row the grant reaches, the names the reader holds here (`@#<id>`, `@#<id>!edit`), and whether the
 *   row that governs the path names them with edit. `list: true` on a folder adds its children the reader may see.
 *
 * The reader is who the control plane says (`grantReader.readerOf`, asked by `lib/grants/fromObject.ts` for the
 * signed-in caller): their user id and their confirmed addresses. Nothing a client sends names them.
 *
 * **A block takes the blocked person's grants away from the blocker** (`apps/convex/functions/lib/grants/outsider.ts`
 * `blockedGrantNames`, the same rule): `blocked` is every account the reader has blocked, from the control plane. A row
 * whose every grant naming the reader (by account or by a confirmed address) was written by one of them gives up its
 * view and edit names; a row anyone else also named them on stays, and a grant that records no writer is kept.
 *
 * `ws.grants.list` `{userId, emails, blocked?, rows: [{token, kind}]}` → `{served: false}` or `{served: true, items}`:
 * which of the rows the reader was told of (`grantInbox.js`) name them still, for "Shared with me". Judged exactly as
 * `ws.grants.view` judges each, and listed only where the row itself names them: a note reached through a folder that
 * is shared is the folder's to show. Each item is `{token, kind, path, noteId, sharedBy, sharedAt}`, the last two from
 * the grant naming them, `null` where it says neither.
 *
 * The path is judged twice, and seen only where both agree: by the guest rules this object holds (what every other
 * read here is judged by) and by the guest rules it renders from its own grant rows (`accessRows.js`). The names are
 * taken from the grant rows. Either set alone can only narrow, never widen.
 */

import { canSee, isPlumbing, PrivacyOverrides, READS_AS_GUEST } from "../privacy/engine.js";
import { accessNamesFor, editNameFor, renderAccess, viewNameFor } from "../privacy/rowAccess.js";
import { HOMES } from "./api.js";
import { ACCESS_HOMES } from "./access.js";
import { waitForMarks } from "./marks.js";
import { WorkspaceRowRefused } from "./rows.js";
import { treeRows } from "./treeRows.js";

export const GRANT_OPS = Object.freeze({ VIEW: "ws.grants.view", LIST: "ws.grants.list" });

/** The most rows one `ws.grants.list` judges (`grantInbox.js` `MAX_GRANTS_TOLD`). */
const MAX_LISTED = 200;

/** The most confirmed addresses one reader brings (`signInEmails.ts` keeps a person's few). */
const MAX_EMAILS = 20;
/** The most accounts one reader has blocked (`lib/blocks.ts` `MAX_BLOCKS`). */
const MAX_BLOCKED = 500;
/** The longest path a locator may name. */
const MAX_PATH = 4096;

const KEY = /^[A-Za-z0-9_-]{1,64}$/;
/** A note's id, or a folder's own row id where it has none (`o_…` for one made here). */
const NOTE_ID = /^[a-z0-9_-]{1,64}$/;

/** Held rules as `canSee` takes them (`serve.js` `parsedRules`, written out here so the two files do not import each other). */
function heldRules(held) {
  const overrides = new PrivacyOverrides();
  for (const note of held.notes) overrides.set(note.path, note.visibility);
  return { rules: held.folders.map((folder) => ({ prefix: folder.prefix, vis: folder.visibility })), overrides };
}

const text = (value, max) => typeof value === "string" && value !== "" && value.length <= max && !value.includes("\0");

/** A canonical path: no empty, `.` or `..` segment, no backslash (`lib/filesFns/memberWrite.ts` `isCanonicalPath`). */
function isCanonicalPath(path) {
  if (path === "" || path.includes("\\")) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** The row that governs `path`'s access: its own note row with a setting, else the deepest folder above with one. */
function governingRowOf(judged, path) {
  let folder = null;
  for (const row of judged) {
    if (row.base === undefined && row.grantees.length === 0) continue;
    if (row.kind === "file") {
      if (row.path === path) return row;
      continue;
    }
    if (row.path !== path && !path.startsWith(`${row.path}/`)) continue;
    if (folder === null || row.path.length > folder.path.length) folder = row;
  }
  return folder;
}

function checkReader(fields) {
  if (!text(fields.userId, 64) || !KEY.test(fields.userId)) throw new WorkspaceRowRefused("a grant view names its reader");
  if (!Array.isArray(fields.emails) || fields.emails.length > MAX_EMAILS || !fields.emails.every((email) => text(email, 320))) {
    throw new WorkspaceRowRefused("a grant view carries the reader's confirmed addresses");
  }
  if (fields.blocked !== undefined && (!Array.isArray(fields.blocked) || fields.blocked.length > MAX_BLOCKED || !fields.blocked.every((id) => text(id, 64) && KEY.test(id)))) {
    throw new WorkspaceRowRefused("a grant view's blocked list is account ids");
  }
}

function checkFields(fields) {
  checkReader(fields);
  const byId = fields.noteId !== undefined && fields.noteId !== null;
  const byPath = fields.path !== undefined && fields.path !== null;
  if (byId === byPath) throw new WorkspaceRowRefused("a grant view names one note id or one path");
  if (byId && !(typeof fields.noteId === "string" && NOTE_ID.test(fields.noteId))) throw new WorkspaceRowRefused("not a note id");
  if (byPath && !text(fields.path, MAX_PATH)) throw new WorkspaceRowRefused("not a path");
  if (fields.list !== undefined && fields.list !== true) throw new WorkspaceRowRefused("list is true or left out");
}

/** The one live row the locator names, or null: a note id two live rows hold names neither. A folder with no note id is named by its row's. */
function rowFor(rows, fields) {
  if (typeof fields.noteId === "string") {
    const live = [...rows.liveByNoteId(fields.noteId, "file"), ...rows.liveByNoteId(fields.noteId, "folder")];
    if (live.length > 0) return live.length === 1 ? live[0] : null;
    const [own] = rows.get([fields.noteId]);
    return own !== undefined && own.kind === "folder" && (own.noteId ?? null) === null ? own : null;
  }
  return rows.byPath(fields.path);
}

/**
 * The names the reader holds here only through grants written by people they blocked: per row, if every `user` or
 * `email` grant naming them was written by a blocked account, that row's view and edit names. Empty when they blocked
 * nobody. A grant with no writer is kept (`outsider.ts` `blockedGrantNames`).
 */
export function blockedGrantNames(judged, { userId, emails }, blocked) {
  const out = new Set();
  if (blocked.size === 0) return out;
  const held = new Set(emails.map((email) => email.trim().toLowerCase()));
  for (const row of judged) {
    let named = false;
    let clean = false;
    for (const grantee of row.grantees) {
      const names = (grantee.kind === "user" && grantee.id === userId) || (grantee.kind === "email" && held.has(grantee.id.trim().toLowerCase()));
      if (!names) continue;
      named = true;
      if (grantee.grantedBy === undefined || !blocked.has(grantee.grantedBy)) clean = true;
    }
    if (named && !clean) {
      out.add(viewNameFor(row.noteId));
      out.add(editNameFor(row.noteId));
    }
  }
  return out;
}

/**
 * The reader's guest view here, or null where they hold no name. `sees(path)` is true only where both the held and
 * the rendered guest rules let these names see it.
 */
function guestView(store, fields, now) {
  const judged = store.access.judged(now);
  const held = store.rows.rules("guest");
  if (judged === null || held === null) return { served: false };
  const blocked = new Set(fields.blocked ?? []);
  // Rows that do not say who wrote them cannot take a blocked person's grants away: not this object's to judge.
  if (blocked.size > 0 && store.access.set()?.granters !== true) return { served: false };
  const dropped = blockedGrantNames(judged, fields, blocked);
  const names = accessNamesFor({ userId: fields.userId, emails: fields.emails }, judged).filter((name) => !dropped.has(name));
  if (names.length === 0) return { served: true, view: null };
  // Read as a guest: a `team` rule never opens to these names, whichever rules are asked (`engine.js` `readsAsGuest`).
  const clearance = new Set([...names, READS_AS_GUEST]);
  const fromHeld = heldRules(held);
  const rendered = renderAccess(judged, "guest");
  const sees = (path) =>
    !isPlumbing(path) &&
    canSee(path, "team", fromHeld.rules, fromHeld.overrides, clearance) &&
    canSee(path, "team", rendered.rules, rendered.overrides, clearance);
  return { served: true, view: { names, sees, judged } };
}

/** Whether this object may judge a grant now: its notes and access live here, and no narrowing is still landing. */
async function judges(store) {
  if (store.rows.home() !== HOMES.OBJECT || !store.members || store.members.home() !== ACCESS_HOMES.OBJECT || !store.access || !store.sql) return false;
  return !(await waitForMarks(store.marks ?? null));
}

/** The answer to `ws.grants.view` (see the header). */
export async function grantViewAnswer(store, fields, now = Date.now()) {
  checkFields(fields);
  const { rows } = store;
  if (!(await judges(store))) return { served: false };
  // A member reads as a member. Answered as every other refusal, after the same work.
  const member = store.members.member(fields.userId) !== null;
  const guest = guestView(store, fields, now);
  if (guest.served !== true) return { served: false };
  const row = rowFor(rows, fields);
  if (member || guest.view === null || row === null || !guest.view.sees(row.path)) return { served: true, view: null };
  const { names, sees, judged } = guest.view;
  const governing = row.kind === "file" && isCanonicalPath(row.path) ? governingRowOf(judged, row.path) : null;
  const mayEdit = governing !== null && names.includes(editNameFor(governing.noteId));
  const view = { path: row.path, kind: row.kind, noteId: row.noteId ?? null, names, mayEdit };
  if (fields.list !== true || row.kind !== "folder") return { served: true, view };
  const { rows: children, more } = treeRows(store.sql).children(row.path);
  const entries = children
    .filter((child) => typeof child.path === "string" && sees(child.path))
    .map((child) => ({ path: child.path, name: child.path.slice(child.path.lastIndexOf("/") + 1), kind: child.kind === "folder" ? "folder" : "file" }));
  return { served: true, view: { ...view, entries, more } };
}

/** The newest grant on `row` that names the reader and that no one they blocked wrote. */
function grantTo(row, { userId, emails }, blocked) {
  const addresses = new Set(emails.map((email) => email.trim().toLowerCase()));
  return row.grantees
    .filter((grantee) => (grantee.kind === "user" && grantee.id === userId) || (grantee.kind === "email" && addresses.has(grantee.id.trim().toLowerCase())))
    .filter((grantee) => grantee.grantedBy === undefined || !blocked.has(grantee.grantedBy))
    .sort((a, b) => (b.grantedAt ?? 0) - (a.grantedAt ?? 0))[0];
}

/** The answer to `ws.grants.list` (see the header). */
export async function grantListAnswer(store, fields, now = Date.now()) {
  checkReader(fields);
  const asked = fields.rows;
  if (!Array.isArray(asked) || asked.length > MAX_LISTED || !asked.every((row) => row && text(row.token, 128) && (row.kind === "file" || row.kind === "folder"))) {
    throw new WorkspaceRowRefused("a grant list names its rows");
  }
  if (!(await judges(store))) return { served: false };
  const guest = guestView(store, fields, now);
  if (guest.served !== true) return { served: false };
  if (guest.view === null || store.members.member(fields.userId) !== null) return { served: true, items: [] };
  const { names, sees, judged } = guest.view;
  const blocked = new Set(fields.blocked ?? []);
  const held = new Map(judged.map((row) => [`${row.kind}:${row.noteId}`, row]));
  const items = [];
  for (const key of new Set(asked.map((row) => `${row.kind}:${row.token}`))) {
    const row = held.get(key);
    if (row === undefined || !names.includes(viewNameFor(row.noteId))) continue;
    const live = rowFor(store.rows, { noteId: row.noteId });
    if (live === null || live.kind !== row.kind || !sees(live.path)) continue;
    const grant = grantTo(row, fields, blocked);
    if (grant === undefined) continue;
    items.push({ token: row.noteId, kind: live.kind, path: live.path, noteId: live.noteId ?? null, sharedBy: grant.grantedBy ?? null, sharedAt: grant.grantedAt ?? null });
  }
  return { served: true, items };
}

/** `ws.grants.view` and `ws.grants.list`, or null for any other op. */
export async function grantCall(store, op, fields) {
  if (op === GRANT_OPS.LIST) return Response.json(await grantListAnswer(store, fields));
  if (op !== GRANT_OPS.VIEW) return null;
  return Response.json(await grantViewAnswer(store, fields));
}
