/**
 * A workspace's share links: this object is their only owner (SUPA-93; `docs/decisions/privacy-and-sharing/
 * share-links-in-objects.md`). They were rows in the control plane; those are carried here once, and read by nobody
 * after.
 *
 * One row is one link, live or past its end. A link taken back is not kept: a revoke is deleting its row, so the next
 * open finds nothing, and the workspace's history says it existed. Making it again makes a new share with a new token.
 *
 * **No token is ever here**, only hashes. `tokenHash` is the link the gateway works out from the share's id
 * (`shareTokens.js`), so an owner can copy it again though nothing keeps it. `legacyHash` is a link the control plane
 * minted before, still pasted somewhere: both open the one share, and both end with it.
 *
 * A link follows its note by `entryId`, the note's id or, for a folder that has none, its row's. `entryPath` is only
 * what the owner pointed at.
 *
 * Who may change a link is judged here, by this workspace's own members: an owner, and nobody else.
 */

import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { isPlumbing } from "../privacy/engine.js";
import { HOMES } from "./api.js";
import { TOKEN_HASH } from "./access.js";
import { WorkspaceRowRefused } from "./rows.js";

/** Live links one workspace may have (`standing.ts` `MAX_ACTIVE_SHARES`); a carry may bring more, and then no new one is made. */
export const MAX_SHARE_LINKS = 100;
const MAX_CARRIED = 5_000;
export const MAX_COLLECT_CAP = 10_000;
export const DEFAULT_COLLECT_CAP = 500;
const MAX_TITLE = 60;
const MAX_CHILDREN = 3;
const MAX_CHILD = 40;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const COVER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const KINDS = new Set(["note", "folder"]);
const AUDIENCES = new Set(["name", "email", "members", "anyone"]);

const text = (value, max) => typeof value === "string" && value !== "" && value.length <= max && !value.includes("\0");
const clock = (value) => Number.isSafeInteger(value) && value >= 0;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const orNull = (value) => value ?? null;
const need = (ok, message) => {
  if (!ok) throw new WorkspaceRowRefused(message);
};
const isHash = (value) => typeof value === "string" && TOKEN_HASH.test(value);

/** One live link as it is kept. Everything a caller sent that is not named here is dropped, a token refused. */
export function checkShareLink(row) {
  need(row && typeof row === "object", "not a share link");
  need(!Object.hasOwn(row, "token"), "a share link is kept by its token's hash, never the token");
  need(typeof row.shareId === "string" && ID.test(row.shareId), "a share link has an id");
  need(isHash(row.tokenHash), "a share link keeps its token's sha256");
  const legacyHash = orNull(row.legacyHash);
  need(legacyHash === null || isHash(legacyHash), "an older link is kept by its sha256");
  const entryId = orNull(row.entryId);
  need(entryId === null || text(entryId, 64), "a share link names its note's id");
  need(text(row.entryPath, 4096), "a share link names where it was made");
  need(KINDS.has(row.entryKind), "a share is a note or a folder");
  need(AUDIENCES.has(row.audience), "not a share audience");
  const addressed = row.audience === "name" || row.audience === "email";
  need(addressed ? text(row.recipient, 320) : orNull(row.recipient) === null || row.recipient === "", "a share names its recipient only when it has one");
  const heldSince = orNull(row.recipientHeldSince);
  need(heldSince === null || clock(heldSince), "not a claim time");
  need(text(row.sharedBy, 64), "a share link names who made it");
  need(clock(row.createdAt), "a share link carries when it was made");
  const expiresAt = orNull(row.expiresAt);
  need(expiresAt === null || clock(expiresAt), "not an expiry");
  const title = orNull(row.title);
  need(title === null || text(title, MAX_TITLE), "not a title");
  need(typeof row.showTitle === "boolean", "a share link says whether its title shows");
  const children = row.children ?? [];
  need(Array.isArray(children) && children.length <= MAX_CHILDREN && children.every((name) => text(name, MAX_CHILD)), "a folder's card names a few things in it");
  const slug = orNull(row.slug);
  need(slug === null || (typeof slug === "string" && SLUG.test(slug)), "not a short link's name");
  const cover = orNull(row.cover);
  need(cover === null || (typeof cover === "string" && COVER.test(cover)), "not a cover");
  const collect = orNull(row.collect);
  need(collect === null || (row.audience === "anyone" && row.entryKind === "note"), "only a note's public link takes answers");
  return {
    shareId: row.shareId,
    tokenHash: row.tokenHash,
    legacyHash,
    entryId,
    entryPath: row.entryPath,
    entryKind: row.entryKind,
    audience: row.audience,
    recipient: addressed ? row.recipient.toLowerCase() : "",
    recipientHeldSince: heldSince,
    sharedBy: row.sharedBy,
    createdAt: row.createdAt,
    expiresAt,
    title,
    showTitle: row.showTitle,
    children: [...children],
    slug,
    cover,
    collect: collect === null ? null : checkCollect(collect),
    // How many it has taken stays with a link that stops taking answers, so switching it back on is not a fresh ceiling.
    collected: clock(row.collected) ? row.collected : 0,
    cap: capOf(row.cap) ?? DEFAULT_COLLECT_CAP,
    nearCapAt: clock(row.nearCapAt) ? row.nearCapAt : null,
  };
}

function checkCollect(collect) {
  need(collect === true, "a link takes answers or it does not");
  return true;
}

const capOf = (value) => (Number.isInteger(value) && value >= 1 && value <= MAX_COLLECT_CAP ? value : null);

export const isLiveLink = (row, now) => row.expiresAt === null || row.expiresAt > now;

/** The object's links, over `sql` (`exec` → cursor). */
export function workspaceShareLinks(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS share_links (share_id TEXT PRIMARY KEY, slug TEXT UNIQUE, entry_id TEXT, row TEXT NOT NULL)`);
  sql.exec(`CREATE INDEX IF NOT EXISTS share_links_entry ON share_links (entry_id)`);
  // Every token that opens a share, by its hash: the one made now, an older one, one made with another key.
  sql.exec(`CREATE TABLE IF NOT EXISTS share_link_tokens (token_hash TEXT PRIMARY KEY, share_id TEXT NOT NULL)`);
  sql.exec(`CREATE INDEX IF NOT EXISTS share_link_tokens_share ON share_link_tokens (share_id)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS share_links_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const one = (query, value) => {
    const row = all(sql.exec(query, value))[0];
    return row ? JSON.parse(row.row) : null;
  };
  return {
    /** Whether the control plane's links were brought here. Before that this object answers for none. */
    carried() {
      return all(sql.exec(`SELECT value FROM share_links_meta WHERE name = 'carried'`)).length > 0;
    },
    markCarried(at) {
      sql.exec(`INSERT INTO share_links_meta (name, value) VALUES ('carried', ?) ON CONFLICT(name) DO NOTHING`, String(at));
    },
    put(row) {
      const kept = checkShareLink(row);
      const hashes = [kept.tokenHash, kept.legacyHash].filter((hash) => hash !== null);
      // Asked before anything is written: a change runs in no transaction of its own.
      const holderOf = (hash) => all(sql.exec(`SELECT share_id FROM share_link_tokens WHERE token_hash = ?`, hash))[0]?.share_id ?? null;
      for (const hash of hashes) need([null, kept.shareId].includes(holderOf(hash)), "a token is one share's");
      sql.exec(
        `INSERT INTO share_links (share_id, slug, entry_id, row) VALUES (?, ?, ?, ?)
         ON CONFLICT(share_id) DO UPDATE SET slug = excluded.slug, entry_id = excluded.entry_id, row = excluded.row`,
        kept.shareId, kept.slug, kept.entryId, JSON.stringify(kept),
      );
      for (const hash of hashes) if (holderOf(hash) === null) sql.exec(`INSERT INTO share_link_tokens (token_hash, share_id) VALUES (?, ?)`, hash, kept.shareId);
      return kept;
    },
    remove(shareId) {
      sql.exec(`DELETE FROM share_link_tokens WHERE share_id = ?`, shareId);
      sql.exec(`DELETE FROM share_links WHERE share_id = ?`, shareId);
    },
    get: (shareId) => one(`SELECT row FROM share_links WHERE share_id = ?`, shareId),
    byHash: (hash) => one(`SELECT share_links.row FROM share_link_tokens JOIN share_links ON share_links.share_id = share_link_tokens.share_id WHERE share_link_tokens.token_hash = ?`, hash),
    bySlug: (slug) => one(`SELECT row FROM share_links WHERE slug = ?`, slug),
    byEntry: (entryId) => all(sql.exec(`SELECT row FROM share_links WHERE entry_id = ?`, entryId)).map((row) => JSON.parse(row.row)),
    // full-scan-ok: a workspace makes no more past a hundred live links, and its owner's list is all of them.
    list: () => all(sql.exec(`SELECT row FROM share_links`)).map((row) => JSON.parse(row.row)).sort((a, b) => a.createdAt - b.createdAt),
  };
}

/* --------------------------------- changes -------------------------------- */

/** The id a link follows a row by: the note's, or a folder's own row id where it has none. */
export const entryIdOf = (row) => row.noteId ?? (row.kind === "folder" ? row.id : null);

/** The live row a link's `entryId` names, or null: two rows holding one id name neither. */
export function entryRowOf(rows, { entryId, entryKind }) {
  if (entryId === null) return null;
  const kind = entryKind === "folder" ? "folder" : "file";
  const live = rows.liveByNoteId(entryId, kind);
  if (live.length > 0) return live.length === 1 ? live[0] : null;
  if (kind !== "folder") return null;
  const [own] = rows.get([entryId]);
  return own !== undefined && own.kind === "folder" && own.gone !== true ? own : null;
}

const refused = (code) => ({ ok: false, code });

const CHANGES = {
  /**
   * Make a link, or answer the one this note already has for the same people: its token is worked out from its id, so
   * the same link comes back. What is unstated stays as it was: pressing Copy link must not stop a form taking answers
   * or show a title its owner hid. `shareId` is the gateway's own new random id, never a client's: one used again
   * would bring a link taken back to life, since its token is worked out from it.
   */
  make(store, { link }, by, now) {
    need(link && typeof link === "object", "a new link says what it opens");
    need(text(link.path, 4096), "a new link names its path");
    need(link.showTitle === undefined || typeof link.showTitle === "boolean", "a title shows or it does not");
    need(link.audience !== "name" || link.recipientHeldSince === null || clock(link.recipientHeldSince), "a link to a name says since when it is held, or that nobody holds it");
    const addressed = link.audience === "name" || link.audience === "email";
    need(!addressed || link.recipientFreedAt === null || clock(link.recipientFreedAt), "a link to somebody says when their name or address was last given up, or that it never was");
    need(link.collect === undefined || typeof link.collect === "boolean", "a link takes answers or it does not");
    const { rows, shareLinks } = store;
    const row = rows.byPath(link.path);
    if (row === null || isPlumbing(row.path)) return refused("not_found");
    const entryId = entryIdOf(row);
    if (entryId === null) return refused("not_found");
    const entryKind = row.kind === "folder" ? "folder" : "note";
    // The team may be pointed at anything they can read. Outside it, a note, or a folder by a public link.
    if (link.audience !== "members" && !(entryKind === "folder" ? link.audience === "anyone" : isNotePath(row.path))) return refused("not_shareable");
    if (link.collect === true && (entryKind !== "note" || link.audience !== "anyone")) return refused(entryKind === "note" ? "collect_needs_a_link" : "collect_needs_a_note");
    const recipient = typeof link.recipient === "string" ? link.recipient.toLowerCase() : "";
    // A folder is followed by its row until it has an id of its own.
    const over = [...shareLinks.byEntry(entryId), ...(entryKind === "folder" && entryId !== row.id ? shareLinks.byEntry(row.id) : [])];
    let held = over.find((each) => each.audience === link.audience && each.recipient === recipient && isLiveLink(each, now));
    // Made for whoever had this name or address before: it opens for nobody now (`addressedTo`), so it goes and a new one is made.
    if (held !== undefined && addressed && ((link.recipientFreedAt ?? -1) >= held.createdAt || (held.recipientHeldSince !== null && orNull(link.recipientHeldSince) !== held.recipientHeldSince))) {
      shareLinks.remove(held.shareId);
      held = undefined;
    }
    const changed = {
      ...(link.showTitle === undefined ? {} : { showTitle: link.showTitle }),
      ...(orNull(link.title) === null ? {} : { title: link.title }),
      ...(link.children === undefined ? {} : { children: link.children }),
      ...(link.collect === undefined ? {} : { collect: link.collect ? true : null }),
      ...(capOf(link.cap) === null ? {} : { cap: link.cap }),
      ...(orNull(link.expiresAt) === null ? {} : { expiresAt: link.expiresAt }),
    };
    if (held !== undefined) return { ok: true, made: false, link: shareLinks.put({ ...held, ...changed }) };
    if (shareLinks.list().filter((each) => isLiveLink(each, now)).length >= MAX_SHARE_LINKS) return refused("too_many");
    need(shareLinks.get(link.shareId) === null, "a new link has a new id");
    return {
      ok: true,
      made: true,
      link: shareLinks.put({
        shareId: link.shareId, tokenHash: link.tokenHash, legacyHash: null, entryId, entryPath: row.path, entryKind,
        audience: link.audience, recipient, recipientHeldSince: orNull(link.recipientHeldSince), sharedBy: by, createdAt: now, showTitle: true, ...changed,
      }),
    };
  },
  /** Take a link back: both its links are dead on their next open. */
  end({ shareLinks }, { shareId }) {
    const held = shareLinks.get(shareId);
    if (held === null) return refused("not_found");
    shareLinks.remove(shareId);
    return { ok: true, link: held };
  },
  /** Another token for the same share, where the gateway's key is no longer the one it was made with. The ones sent before keep opening it. */
  token({ shareLinks }, { shareId, tokenHash }) {
    need(isHash(tokenHash), "a share link keeps its token's sha256");
    const held = shareLinks.get(shareId);
    return held === null ? refused("not_found") : { ok: true, link: shareLinks.put({ ...held, tokenHash }) };
  },
  /** Claim or give up a short link's name. Which names may be claimed at all is the gateway's to say. */
  name({ shareLinks }, { shareId, slug }, by, now) {
    need(slug === null || (typeof slug === "string" && SLUG.test(slug)), "not a short link's name");
    const held = shareLinks.get(shareId);
    if (held === null) return refused("not_found");
    const holder = slug === null ? null : shareLinks.bySlug(slug);
    if (holder !== null && holder.shareId !== shareId) {
      if (isLiveLink(holder, now)) return refused("taken");
      // A link past its end gives its name up to the one that asks for it.
      shareLinks.put({ ...holder, slug: null });
    }
    return { ok: true, was: held.slug, link: shareLinks.put({ ...held, slug }) };
  },
  /** Start or stop taking answers through a public link over a note. */
  collect({ shareLinks }, { shareId, on }) {
    need(typeof on === "boolean", "a link takes answers or it does not");
    const held = shareLinks.get(shareId);
    if (held === null) return refused("not_found");
    if (on && held.audience !== "anyone") return refused("collect_needs_a_link");
    if (on && held.entryKind !== "note") return refused("collect_needs_a_note");
    return { ok: true, changed: (held.collect === true) !== on, link: shareLinks.put({ ...held, collect: on ? true : null }) };
  },
};

/* ----------------------------------- ops ---------------------------------- */

export const SHARE_LINK_OPS = Object.freeze({
  /** `{rows}` → `{carried, kept}`: the control plane's live links, once. */
  CARRY: "ws.sharelinks.carry",
  /** `{by}` → `{carried, links}`: an owner's own list. */
  LIST: "ws.sharelinks.list",
  /** `{by, kind, …}` → `{carried, ok, …}`: one of `CHANGES`. */
  CHANGE: "ws.sharelinks.change",
});

const isOwner = (store, by) => text(by, 64) && store.members?.member?.(by)?.role === "owner";

/** One of the ops above, or null for any other. Nothing is served before the notes live here and the links were carried. */
export async function serveShareLinks(store, op, fields, now = Date.now()) {
  if (!Object.values(SHARE_LINK_OPS).includes(op)) return null;
  const { shareLinks } = store;
  if (!shareLinks || store.rows.home() !== HOMES.OBJECT) return { carried: false };
  if (op === SHARE_LINK_OPS.CARRY) return await carry(store, fields, now);
  if (!shareLinks.carried()) return { carried: false };
  if (!isOwner(store, fields.by)) return { carried: true, ...refused("not_found") };
  if (op === SHARE_LINK_OPS.LIST) {
    const links = shareLinks.list().filter((row) => isLiveLink(row, now));
    return { carried: true, ok: true, links: links.map((row) => ({ ...row, path: entryRowOf(store.rows, row)?.path ?? null })) };
  }
  need(Object.hasOwn(CHANGES, fields.kind), "not a change to a link");
  return { carried: true, ...CHANGES[fields.kind](store, fields, fields.by, now) };
}

/**
 * The control plane's live links, once: a second carry changes nothing, so a link taken back here never returns. Every
 * older link is findable from its hash alone before this says it is done (`shareIndex.js`); a failure there leaves
 * nothing carried, and the next ask brings them again.
 */
async function carry(store, { rows }, now) {
  const { shareLinks } = store;
  if (shareLinks.carried()) return { carried: true, kept: false };
  need(Array.isArray(rows) && rows.length <= MAX_CARRIED, "a carry is every live link");
  const checked = carriable(store.rows, rows.map(checkShareLink), now);
  const workspaceId = store.rows.workspaceId();
  for (const row of checked) if (row.legacyHash !== null) await store.indexShare(row.legacyHash, workspaceId);
  // Another carry may have finished while the index was written.
  if (shareLinks.carried()) return { carried: true, kept: false };
  // All of them or none: a half-kept carry would be taken for the whole.
  const keep = () => keepAll(shareLinks, checked, now);
  if (typeof store.transact === "function") store.transact(keep);
  else keep();
  return { carried: true, kept: true, count: checked.length, lost: checked.filter((row) => entryRowOf(store.rows, row) === null).length };
}

/**
 * The rows as they are kept. The control plane can hold what this table cannot: a link past its end, two live links
 * with one short name (a link made again kept the name another had taken since; the first sent keeps it), and a link that
 * never learned its note's id, which is found at the path the sender followed the note to. Only the team's links never
 * said whether they were a folder's. A link that names nothing here is still kept, for its owner to see and end, and
 * opens nothing (`lost`).
 */
function carriable(tree, rows, now) {
  const names = new Set();
  return rows.filter((row) => isLiveLink(row, now)).map((row) => {
    const slug = row.slug === null || names.has(row.slug) ? null : row.slug;
    if (slug !== null) names.add(slug);
    const at = row.entryId === null && !isPlumbing(row.entryPath) ? tree.byPath(row.entryPath) : null;
    const entryKind = at?.kind === "folder" ? "folder" : "note";
    return { ...row, slug, ...(at === null || (entryKind !== row.entryKind && row.audience !== "members") ? {} : { entryId: entryIdOf(at), entryKind }) };
  });
}

function keepAll(shareLinks, rows, now) {
  for (const row of rows) shareLinks.put(row);
  shareLinks.markCarried(now);
}
