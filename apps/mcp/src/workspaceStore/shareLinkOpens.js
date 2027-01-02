/**
 * What a share link opens now, answered by the workspace object that holds it (`shareLinks.js`).
 *
 * `{served: false}`: this object cannot judge (its notes or its links are not here, or no rules are held).
 * `{served: true, view: null}`: every refusal, alike: a link taken back or past its end, one whose maker is no longer
 * an owner here, somebody it is not for, a note that is gone or held back, a path outside the folder, and a workspace
 * whose notes are on its owner's computer. Nobody holding a link can tell those apart.
 *
 * Every path is judged afresh through the live rows at `team` with no granted names, so a link opens what its note or
 * folder already gave the workspace and never more. One read is wider, decided by the owner on 2026-10-14: the note
 * itself, for the one person it was shared with by name (`scope: "private"`).
 */

import { canSee, isPlumbing, PrivacyOverrides } from "../privacy/engine.js";
import { normalizeNotePath } from "../../../../packages/shared/src/cleanUrls.cjs";
import { isProductMandatedPath } from "../../../../packages/shared/src/productPaths.cjs";
import { HOMES } from "./api.js";
import { TOKEN_HASH } from "./access.js";
import { DEFAULT_COLLECT_CAP, entryRowOf, isLiveLink } from "./shareLinks.js";
import { folderVisibleAtScope } from "./listing.js";
import { WorkspaceRowRefused } from "./rows.js";

export const SHARE_OPEN_OPS = Object.freeze({
  /** `{tokenHash | slug, reader?, path?}` → `{served, view}`. */
  OPEN: "ws.sharelinks.open",
  /** `{tokenHash | slug | path}` → `{served, card}`: what a link's preview may say to anybody. */
  CARD: "ws.sharelinks.card",
  /** `{tokenHash | slug}` → `{served, taken, near}`: one answer's place, or none left. */
  TAKE: "ws.sharelinks.take",
  /** `{noteId, leaf}` → `{served}`: a page's newest cover, onto its links. */
  COVER: "ws.sharelinks.cover",
});

const NEAR_CAP = 0.8;
const text = (value, max) => typeof value === "string" && value !== "" && value.length <= max && !value.includes("\0");
const list = (value, max, ok) => {
  const given = value;
  if (!Array.isArray(given) || given.length > max || !given.every(ok)) throw new WorkspaceRowRefused("not a reader");
  return given;
};

const freed = (value) => value === null || Number.isSafeInteger(value);

/**
 * Who is reading, as the gateway knows them from their own sign-in; nothing a client sends. Each is said, never left
 * out, or a reader the gateway knows half of would be let in. `blocked` is everybody they have blocked: a link one of
 * those shared with them by name does not open. `named` is false for an account nothing may be addressed to, a store
 * reviewer's. `freedAt` is when somebody else last gave that name or address up, or null: this object cannot hear of
 * that, so a link addressed to it from before then opens for nobody (`addressedTo`).
 */
function checkReader(reader) {
  if (reader === undefined || reader === null) return null;
  if (typeof reader !== "object" || !text(reader.userId, 64) || typeof reader.named !== "boolean") throw new WorkspaceRowRefused("a reader names who they are");
  return {
    userId: reader.userId,
    named: reader.named,
    emails: list(reader.emails, 20, (email) => email && text(email.address, 320) && freed(email.freedAt)).map(({ address, freedAt }) => ({ address: address.toLowerCase(), freedAt })),
    handles: list(reader.handles, 20, (handle) => handle && text(handle.name, 64) && Number.isSafeInteger(handle.heldSince) && freed(handle.freedAt)).map(({ name, heldSince, freedAt }) => ({ name: name.toLowerCase(), heldSince, freedAt })),
    blocked: list(reader.blocked, 500, (id) => text(id, 64)),
  };
}

/** A handle or an address given up and taken again after the share was made is a different person wearing it. */
function addressedTo(link, reader, store) {
  if (link.audience === "anyone") return true;
  if (reader === null) return false;
  if (link.audience === "members") return store.members.member(reader.userId) !== null;
  if (!reader.named || reader.blocked.includes(link.sharedBy)) return false;
  const byEmail = link.audience === "email";
  const held = byEmail ? reader.emails.find((email) => email.address === link.recipient) : reader.handles.find((handle) => handle.name === link.recipient);
  if (held === undefined || (held.freedAt !== null && held.freedAt >= link.createdAt)) return false;
  return byEmail || (link.recipientHeldSince === null || held.heldSince === link.recipientHeldSince);
}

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

/**
 * `sees(row)` at `team` with no granted names, or null while no rules are held. A folder is seen where anything in it
 * is, as a listing shows it (`listing.js`): a private folder with a team note inside is the way to that note.
 */
function teamEye(rows) {
  const held = rows.rules("member");
  if (held === null) return null;
  const overrides = new PrivacyOverrides();
  for (const note of held.notes) overrides.set(note.path, note.visibility);
  const rules = held.folders.map((folder) => ({ prefix: folder.prefix, vis: folder.visibility }));
  const names = new Set();
  return ({ path, kind }) => !isPlumbing(path) && (kind === "folder" ? folderVisibleAtScope(path, { scope: "team", names }, rules, overrides) : canSee(path, "team", rules, overrides, names));
}

const NOTHING = { served: true, view: null };

function openAnswer(store, fields, now) {
  if (fields.path !== undefined && fields.path !== null && !text(fields.path, 4096)) throw new WorkspaceRowRefused("not a path");
  const reader = checkReader(fields.reader);
  const link = linkOf(store, fields);
  const sees = teamEye(store.rows);
  if (sees === null) return { served: false };
  if (!stands(store, link, now) || !addressedTo(link, reader, store)) return NOTHING;
  const entry = entryRowOf(store.rows, link);
  if (entry === null || isPlumbing(entry.path)) return NOTHING;
  const named = (link.audience === "name" || link.audience === "email") && link.entryKind === "note";
  if (!named && !sees(entry)) return NOTHING;
  const member = reader === null ? null : store.members.member(reader.userId);
  const view = {
    shareId: link.shareId,
    entryPath: entry.path,
    entryKind: link.entryKind,
    audience: link.audience,
    collecting: link.collect === true,
    sharedBy: link.sharedBy,
    mayEdit: member !== null && (member.role === "owner" || member.role === "editor"),
  };
  const path = fields.path ?? entry.path;
  if (path === entry.path) return { served: true, view: { ...view, path, kind: entry.kind, noteId: entry.noteId ?? null, scope: named ? "private" : "team" } };
  // Only a folder's link reaches by place. A note's may be followed one hop from its text, which is the gateway's to judge, and never one
  // for anyone or one taking answers (2026-12-26).
  if (link.entryKind !== "folder" || !path.startsWith(`${entry.path}/`)) return NOTHING;
  const under = store.rows.byPath(path) ?? folderInPathsOnly(store.rows, path);
  return under === null || !sees(under) ? NOTHING : { served: true, view: { ...view, path, kind: under.kind, noteId: under.noteId ?? null, scope: "team" } };
}

/** A folder no row names, only the notes under it. */
const folderInPathsOnly = (rows, path) => (!path.endsWith("/") && rows.filesPage({ root: path, limit: 1 }).rows.length > 0 ? { path, kind: "folder", noteId: null } : null);

/**
 * What a preview may say with nobody signed in: the title the owner chose, what kind of thing it is, and a page's
 * cover. A named person's link says nothing by its short name, which can be guessed; by its token it may. A path
 * answers only for a link the team has (`members`), to something the team can read, and never for a name this product
 * writes into every workspace: those are all a guessed address can reach.
 */
function cardAnswer(store, fields, now) {
  const none = { served: true, card: null };
  const sees = teamEye(store.rows);
  if (sees === null) return { served: false };
  const link = fields.path === undefined ? linkOf(store, fields) : teamLinkAt(store, fields.path, sees, now);
  if (!stands(store, link, now) || !link.showTitle || link.title === null) return none;
  if (fields.slug !== undefined && link.audience !== "anyone") return none;
  const entry = entryRowOf(store.rows, link);
  if (entry === null) return none;
  return {
    served: true,
    card: {
      title: link.title,
      audience: link.audience,
      kind: link.collect === true ? "form" : link.entryKind === "folder" && (link.audience === "anyone" || link.children.length > 0) ? "folder" : "note",
      children: link.audience === "members" ? link.children : [],
      cover: coverable(link, entry) && sees(entry) ? link.cover : null,
      noteId: entry.noteId ?? null,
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
  const link = linkOf(store, fields);
  if (!stands(store, link, now) || link.collect !== true || entryRowOf(store.rows, link) === null) return { served: true, taken: null };
  const cap = link.cap ?? DEFAULT_COLLECT_CAP;
  if (link.collected >= cap) return { served: true, taken: false };
  const collected = link.collected + 1;
  const near = link.nearCapAt === null && collected >= Math.ceil(cap * NEAR_CAP);
  store.shareLinks.put({ ...link, collected, ...(near ? { nearCapAt: now } : {}) });
  return { served: true, taken: true, near: near ? { shareId: link.shareId, sharedBy: link.sharedBy, collected, cap } : null };
}

function keepCover({ shareLinks }, { noteId, leaf }) {
  if (!text(noteId, 64)) throw new WorkspaceRowRefused("a cover is a note's");
  for (const link of shareLinks.byEntry(noteId)) shareLinks.put({ ...link, cover: leaf });
  return { served: true };
}

/** One of the ops above, or null for any other. */
export function serveShareOpens(store, op, fields, now = Date.now()) {
  if (!Object.values(SHARE_OPEN_OPS).includes(op)) return null;
  if (!store.shareLinks || store.rows.home() !== HOMES.OBJECT || !store.shareLinks.carried()) return { served: false };
  if (op === SHARE_OPEN_OPS.OPEN) return openAnswer(store, fields, now);
  if (op === SHARE_OPEN_OPS.CARD) return cardAnswer(store, fields, now);
  if (op === SHARE_OPEN_OPS.TAKE) return takeAnswer(store, fields, now);
  return keepCover(store, fields);
}
