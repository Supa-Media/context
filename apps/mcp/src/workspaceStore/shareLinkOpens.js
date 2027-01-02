/**
 * What a share link opens now, answered by the workspace object that holds it (`shareLinks.js`).
 *
 * `{served: false}`: this object cannot judge (its notes or its links are not here, or no rules are held). `held: false`
 * says it never had any link, so it made no token either.
 * `{served: true, view: null}`: every refusal, alike: a link taken back or past its end, one whose maker is no longer
 * an owner here, somebody it is not for, a note that is gone, held back or locked, a path outside the folder, and a
 * workspace whose notes are on its owner's computer. Nobody holding a link can tell those apart.
 *
 * Otherwise `view.opens` says which of two things it is:
 * - `content`, a link for anyone (`openToAnyone`): the note's text or the folder's listing, judged afresh through the live rows at
 *   `team` with no granted names, so a link opens what its note or folder already gave the workspace and never more.
 * - `place`, a link for the team: where it is, for a member whose own rules show it. They read it as they read
 *   everything here, so this link is a way to the note and never a second way in.
 *
 * One read is wider than the team's, decided by the owner on 2026-10-14: a link once made for one person (`named`) gives
 * that person the note itself, wherever it is kept, and nobody else anything. Ending the link takes it back.
 */

import { isPlumbing } from "../privacy/engine.js";
import { isEncryptedNote } from "../encryption/format.js";
import comments from "../../../../packages/shared/src/comments.cjs";
import { normalizeNotePath } from "../../../../packages/shared/src/cleanUrls.cjs";
import { isProductMandatedPath } from "../../../../packages/shared/src/productPaths.cjs";
import { previewChildrenFrom } from "../../../../packages/shared/src/shareTitle.cjs";
import { HOMES } from "./api.js";
import { TOKEN_HASH } from "./access.js";
import { hasTable } from "./hasTable.js";
import { judgedReader } from "./members.js";
import { DEFAULT_COLLECT_CAP, entryRowOf, isLiveLink, tokenOf } from "./shareLinks.js";
import { bringShareLinks } from "./shareCarry.js";
import { eyeFor, teamEye } from "./shareEye.js";
import { listFolderFromRows } from "./listing.js";
import { treeRows } from "./treeRows.js";
import { WorkspaceRowRefused } from "./rows.js";

export const SHARE_OPEN_OPS = Object.freeze({
  /** `{tokenHash | slug, userId?, emails?, path?}` → `{served, view}`: the signed-in reader and their confirmed addresses, as the gateway knows them. */
  OPEN: "ws.sharelinks.open",
  /** `{tokenHash | slug | path}` → `{served, card}`: what a link's preview may say to anybody. */
  CARD: "ws.sharelinks.card",
  /** `{slug}` → `{served, audience}`: who a live short link is for, or null where the name is no link's. */
  NAMED: "ws.sharelinks.named",
  /** `{}` → `{served, links: [{path, token}]}`: the notes anyone with a link can open, for the workspace's own website. */
  PUBLIC: "ws.sharelinks.public",
  /** `{tokenHash | slug}` → `{served, taken, near, path, slug}`: one answer's place, or none left, and where its form is. */
  TAKE: "ws.sharelinks.take",
  /** `{noteId, leaf}` → `{served}`: a page's newest cover, onto its links. */
  COVER: "ws.sharelinks.cover",
});

/**
 * What an object that was never a workspace answers a link, or null for one that was: whoever holds a link names the
 * object it is asked of, and a made-up name must not have a workspace's tables made for it.
 */
export const neverHeldLinks = (sql, op) =>
  (op === SHARE_OPEN_OPS.OPEN || op === SHARE_OPEN_OPS.CARD) && !hasTable(sql, "ws_rows") ? Response.json({ served: false, held: false }) : null;

const NEAR_CAP = 0.8;
const text = (value, max) => typeof value === "string" && value !== "" && value.length <= max && !value.includes("\0");

function linkOf({ shareLinks }, { tokenHash, slug }) {
  if ((tokenHash === undefined) === (slug === undefined)) throw new WorkspaceRowRefused("an open names one link");
  if (slug !== undefined) return text(slug, 64) ? shareLinks.bySlug(slug) : null;
  if (typeof tokenHash !== "string" || !TOKEN_HASH.test(tokenHash)) throw new WorkspaceRowRefused("an open names a token's sha256");
  return shareLinks.byHash(tokenHash);
}

/** Whether a link still stands at all: live, made by somebody who is still an owner here, over notes that are here. */
function stands(store, link, now) {
  return link !== null && isLiveLink(link, now) && store.members?.member?.(link.sharedBy)?.role === "owner" && store.hosting?.get?.()?.place !== "mac";
}

const NOTHING = { served: true, view: null };
const TEAM = { scope: "team", names: new Set() };
const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

function openAnswer(store, fields, now) {
  if (fields.path !== undefined && fields.path !== null && !text(fields.path, 4096)) throw new WorkspaceRowRefused("not a path");
  if (fields.userId !== undefined && fields.userId !== null && !text(fields.userId, 64)) throw new WorkspaceRowRefused("a reader names who they are");
  const emails = fields.emails ?? [];
  if (!Array.isArray(emails) || emails.length > 20 || !emails.every((email) => text(email, 320))) throw new WorkspaceRowRefused("a reader's addresses are a few");
  const userId = fields.userId ?? null;
  const link = linkOf(store, fields);
  const sees = teamEye(store.rows);
  if (sees === null) return { served: false };
  if (!stands(store, link, now)) return NOTHING;
  const entry = entryRowOf(store.rows, link);
  if (entry === null || isPlumbing(entry.path)) return NOTHING;
  const theirs = link.audience === "named" && link.entryKind === "note" && isFor(link.person, userId, emails);
  if (link.audience === "named" && !theirs) return NOTHING;
  const member = userId === null ? null : store.members.member(userId);
  const at = fields.path ?? entry.path;
  // A folder's link reaches what is under it; a note's reaches that note and nothing else (2026-12-26).
  const row = at === entry.path ? entry : link.entryKind === "folder" && at.startsWith(`${entry.path}/`) ? (store.rows.byPath(at) ?? folderInPathsOnly(store.rows, at)) : null;
  if (row === null) return NOTHING;
  if (link.audience === "members") {
    // By their own rules here, as an owner at the widest: this tells them where a note is that they can open anyway.
    const reader = userId === null ? null : judgedReader(store.members, { userId, scope: "private", groups: [], asPerson: true });
    const own = reader === null ? null : eyeFor(store.rows, { scope: reader.scope, names: reader.tokens });
    return own?.(row) ? { served: true, view: { opens: "place", path: row.path, kind: row.kind === "folder" ? "folder" : "note" } } : NOTHING;
  }
  // Wider than the team for that one person, and still never into a sealed folder.
  if (!(theirs ? eyeFor(store.rows, { scope: "private", names: new Set() }) : sees)(row)) return NOTHING;
  const mayEdit = member !== null && (member.role === "owner" || member.role === "editor") && sees(row);
  const shared = { opens: "content", openToAnyone: link.audience === "anyone", collecting: link.collect === true, mayEdit };
  if (row.kind === "folder") return { served: true, view: { ...shared, kind: "folder", path: row.path, entryPath: entry.path, text: null, entries: teamListing(store, row.path).map(({ path, name, kind }) => ({ path, name, kind })) } };
  const body = publicText(store, row);
  if (body === null) return NOTHING;
  // An address is its first account's from here on: whoever holds it after them is somebody else.
  if (theirs && link.person.kind === "email") store.shareLinks.put({ ...link, person: { kind: "user", id: userId } });
  // A note's link tells a stranger its file name and no folder. Somebody who can edit it is sent on to the note itself.
  const shown = link.entryKind === "note" && !mayEdit ? baseName(row.path) : row.path;
  return { served: true, view: { ...shared, kind: "note", path: shown, entryPath: link.entryKind === "note" ? shown : entry.path, text: body, entries: [] } };
}

/** Whether a link made for `person` is this signed-in reader's. */
const isFor = (person, userId, emails) =>
  person !== null && userId !== null && (person.kind === "user" ? person.id === userId : emails.some((email) => email.trim().toLowerCase() === person.id.toLowerCase()));

/**
 * A note's text as a link gives it: without the comments, which stay with the note's own readers, and null for one
 * that is not text here or is locked, whose key no link carries.
 */
function publicText({ objects }, row) {
  if (typeof row.noteId !== "string") return null;
  const stored = objects.get(`notes/${row.noteId}.md`, {});
  if (stored === null || stored === undefined || stored.body === undefined) return null;
  const body = new TextDecoder().decode(stored.body);
  return isEncryptedNote(body) ? null : comments.stripComments(body);
}

/** What the team sees in `folder`, with no granted names. */
function teamListing(store, folder) {
  const tree = treeRows(store.sql);
  const { rows: children, more } = tree.children(folder);
  return listFolderFromRows({ folder, clearance: TEAM, held: store.rows.rules("member"), children, more, own: tree.own(folder), roots: [], sortAt: (path) => tree.sortAt(path) }).entries;
}

/** A folder no row names, only the notes under it. */
const folderInPathsOnly = (rows, path) => (!path.endsWith("/") && rows.filesPage({ root: path, limit: 1 }).rows.length > 0 ? { path, kind: "folder", noteId: null } : null);

/**
 * What a preview may say with nobody signed in: the title the owner chose, what kind of thing it is, and a page's
 * cover. A person's own link says nothing by its short name, which can be guessed; by its token it may. A path
 * answers only for a link the team has (`members`), to something the team can read, and never for a name this product
 * writes into every workspace: those are all a guessed address can reach.
 */
async function cardAnswer(store, fields, now) {
  const none = { served: true, card: null };
  const sees = teamEye(store.rows);
  if (sees === null) return { served: false };
  const link = fields.path === undefined ? linkOf(store, fields) : teamLinkAt(store, fields.path, sees, now);
  if (!stands(store, link, now) || !link.showTitle || link.title === null) return none;
  if (fields.slug !== undefined && link.audience !== "anyone") return none;
  const entry = entryRowOf(store.rows, link);
  if (entry === null) return none;
  const cover = coverable(link, entry) && sees(entry) ? link.cover : null;
  return {
    served: true,
    card: {
      title: link.title,
      openToAnyone: link.audience === "anyone",
      kind: link.collect === true ? "form" : link.entryKind,
      children: link.entryKind === "folder" && link.audience === "members" && sees(entry) ? previewChildrenFrom(teamListing(store, entry.path)) : [],
      cover,
      // A page found by its address shows its cover at its link's own: the team's, which opens nothing by itself.
      ...(fields.path !== undefined && cover !== null ? { token: await tokenOf(store, link) } : {}),
    },
  };
}

/** Only a page's link to the team or to anybody shows its cover. */
const coverable = (link, entry) => link.entryKind === "note" && /\.page\.md$/i.test(entry.path) && (link.audience === "members" || link.audience === "anyone");

/** The team's link over `path`, or over the one note whose clean address it is. Two notes that share an address are neither. */
function teamLinkAt({ rows, shareLinks }, path, sees, now) {
  if (!text(path, 4096)) throw new WorkspaceRowRefused("not a path");
  const team = shareLinks.list().filter((link) => link.audience === "members" && isLiveLink(link, now)).map((link) => ({ link, entry: entryRowOf(rows, link) }))
    // The name it is kept under is held to the same rule as the one asked for: `readme.md` is a guess at `README.md`.
    .filter(({ entry }) => entry !== null && !isProductMandatedPath(entry.path) && sees(entry));
  if (isProductMandatedPath(path)) return null;
  const exact = team.find(({ entry }) => entry.path === path);
  if (exact !== undefined) return exact.link;
  if (normalizeNotePath(path) !== path) return null;
  const clean = team.filter(({ entry }) => normalizeNotePath(entry.path) === path);
  return new Set(clean.map(({ entry }) => entry.path)).size === 1 ? clean[0].link : null;
}

/** One answer's place on a form's link, counted here before anything is written. `near` once, the time it nears its end. */
function takeAnswer(store, fields, now) {
  const sees = teamEye(store.rows);
  if (sees === null) return { served: false };
  const link = linkOf(store, fields);
  const entry = stands(store, link, now) && link.collect === true ? entryRowOf(store.rows, link) : null;
  if (entry === null || !sees(entry)) return { served: true, taken: null };
  const cap = link.cap ?? DEFAULT_COLLECT_CAP;
  if (link.collected >= cap) return { served: true, taken: false };
  const collected = link.collected + 1;
  const near = link.nearCapAt === null && collected >= Math.ceil(cap * NEAR_CAP);
  store.shareLinks.put({ ...link, collected, ...(near ? { nearCapAt: now } : {}) });
  return { served: true, taken: true, path: entry.path, slug: link.slug, near: near ? { shareId: link.shareId, sharedBy: link.sharedBy, collected, cap } : null };
}

/** Whether a short name is a link's that still opens something, and whose: not what it opens. */
function namedAnswer(store, { slug }, now) {
  if (!text(slug, 64)) throw new WorkspaceRowRefused("a short link has a name");
  if (teamEye(store.rows) === null) return { served: false };
  const link = store.shareLinks.bySlug(slug);
  return { served: true, audience: stands(store, link, now) && entryRowOf(store.rows, link) !== null ? link.audience : null };
}

/** Every note anyone with a link can open now, as `{link, entry}`. */
function publicNotes(store, sees, now) {
  return store.shareLinks.list().flatMap((link) => {
    const entry = link.audience === "anyone" && link.entryKind === "note" && stands(store, link, now) ? entryRowOf(store.rows, link) : null;
    return entry !== null && sees(entry) ? [{ link, entry }] : [];
  });
}

/** Each with the link that opens it. */
async function publicAnswer(store, now) {
  const sees = teamEye(store.rows);
  if (sees === null) return { served: false };
  const links = [];
  for (const { link, entry } of publicNotes(store, sees, now)) links.push({ path: entry.path, token: await tokenOf(store, link) });
  return { served: true, links };
}

/** What moves when any of them does, for the website that links to them (`siteScan.js`); null while nobody can say. */
export async function publicNotesMark(store, now) {
  const sees = teamEye(store.rows);
  if (sees === null || !(await bringShareLinks(store, now).catch(() => false))) return null;
  return publicNotes(store, sees, now).map(({ link, entry }) => [link.shareId, entry.path, store.objects.head(`notes/${entry.noteId}.md`)?.etag ?? null]);
}

/**
 * Whether a live link opens one of `ids` (each a row's id or its path, `namedHere.js`) to somebody who is no member here,
 * or null while this object can't say.
 */
export async function linkedOutsideHere(store, ids, now = Date.now()) {
  if (!store.shareLinks || store.rows.home() !== HOMES.OBJECT || !(await bringShareLinks(store, now).catch(() => false))) return null;
  const named = new Set(ids);
  const outsider = ({ audience, person }) => audience === "anyone" || (audience === "named" && !(person?.kind === "user" && store.members.member(person.id) !== null));
  return store.shareLinks.list().some((link) => {
    if (!isLiveLink(link, now) || !outsider(link)) return false;
    return named.has(link.entryId) || named.has(entryRowOf(store.rows, link)?.path ?? link.entryPath);
  });
}

function keepCover({ shareLinks }, { noteId, leaf }) {
  if (!text(noteId, 64)) throw new WorkspaceRowRefused("a cover is a note's");
  for (const link of shareLinks.byEntry(noteId)) shareLinks.put({ ...link, cover: leaf });
  return { served: true };
}

/** One of the ops above, or null for any other. */
export async function serveShareOpens(store, op, fields, now = Date.now()) {
  if (!Object.values(SHARE_OPEN_OPS).includes(op)) return null;
  if (!store.shareLinks || store.rows.home() !== HOMES.OBJECT || !(await bringShareLinks(store, now))) return { served: false, held: store.shareLinks?.carried() ?? false };
  if (op === SHARE_OPEN_OPS.OPEN) return openAnswer(store, fields, now);
  if (op === SHARE_OPEN_OPS.CARD) return await cardAnswer(store, fields, now);
  if (op === SHARE_OPEN_OPS.NAMED) return namedAnswer(store, fields, now);
  if (op === SHARE_OPEN_OPS.PUBLIC) return await publicAnswer(store, now);
  if (op === SHARE_OPEN_OPS.TAKE) return takeAnswer(store, fields, now);
  return keepCover(store, fields);
}
