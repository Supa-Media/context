/**
 * A workspace's share links: this object is their only owner (SUPA-93; `docs/decisions/privacy-and-sharing/
 * share-links-in-objects.md`). They were rows in the control plane; those are carried here once (`shareCarry.js`), and
 * read by nobody after.
 *
 * One row is one link, live or past its end. A link taken back is not kept: a revoke is deleting its row, so the next
 * open finds nothing, and the workspace's history says it existed. Making it again makes a new share with a new token.
 *
 * **No token is ever here**, only hashes. `tokenHash` is the link this object works out from the share's id and a key no
 * row holds (`shareTokens.js`), so an owner can copy it again. `legacyHash` is a link the control plane minted before,
 * still pasted somewhere: both open the one share, and both end with it.
 *
 * Who a link is for (`audience`): `members`, people who can already read it here; `anyone`, whoever holds it; and
 * `named`, one the control plane made for one person, before sharing with somebody put them on the note's own list of
 * people. Nobody makes another: `person` is the account it opened for when it came here (an address, while nobody has
 * an account with it; null where it opened for nobody), and `recipient` what its owner typed, for their own list.
 *
 * A link follows its note by `entryId`, the note's id or, for a folder that has none, its row's. `entryPath` is only
 * what the owner pointed at.
 *
 * Who may change a link is judged here, by this workspace's own members: an owner, and nobody else.
 */

import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { shortLinkSlugRejection } from "../../../../packages/shared/src/shortLinkSlug.cjs";
import { titleFromPath } from "../../../../packages/shared/src/shareTitle.cjs";
import { isEncryptedNote } from "../encryption/format.js";
import { isPlumbing } from "../privacy/engine.js";
import { HOMES } from "./api.js";
import { TOKEN_HASH } from "./access.js";
import { WorkspaceRowRefused } from "./rows.js";
import { bringShareLinks } from "./shareCarry.js";
import { teamEye } from "./shareEye.js";
import { shareLinkToken, shareTokenHash } from "./shareTokens.js";

/** Live links one workspace may have (`standing.ts` `MAX_ACTIVE_SHARES`); a carry may bring more, and then no new one is made. */
export const MAX_SHARE_LINKS = 100;
export const MAX_COLLECT_CAP = 10_000;
export const DEFAULT_COLLECT_CAP = 500;
const MAX_TITLE = 60;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const COVER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const KINDS = new Set(["note", "folder"]);
const AUDIENCES = new Set(["members", "anyone", "named"]);

const text = (value, max) => typeof value === "string" && value !== "" && value.length <= max && !value.includes("\0");
const PEOPLE = new Set(["user", "email"]);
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
  need(text(row.sharedBy, 64), "a share link names who made it");
  need(clock(row.createdAt), "a share link carries when it was made");
  const expiresAt = orNull(row.expiresAt);
  need(expiresAt === null || clock(expiresAt), "not an expiry");
  const person = orNull(row.person);
  need(person === null || (row.audience === "named" && PEOPLE.has(person.kind) && text(person.id, 320)), "only a link made for somebody says who");
  const recipient = orNull(row.recipient);
  need(recipient === null || text(recipient, 320), "not a recipient");
  const title = orNull(row.title);
  need(title === null || text(title, MAX_TITLE), "not a title");
  need(typeof row.showTitle === "boolean", "a share link says whether its title shows");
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
    person: person === null ? null : { kind: person.kind, id: person.id },
    recipient,
    sharedBy: row.sharedBy,
    createdAt: row.createdAt,
    expiresAt,
    title,
    showTitle: row.showTitle,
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

/** Whether `row` can be given to people outside, as an open will judge it: the team sees it, and its text is not locked. */
function refusalOutside(store, row) {
  const sees = teamEye(store.rows);
  if (sees === null || !sees(row)) return row.kind === "folder" ? "not_team_visible_folder" : "not_team_visible";
  if (row.kind === "folder") return null;
  const stored = store.objects?.get?.(`notes/${row.noteId}.md`, {});
  return stored?.body !== undefined && isEncryptedNote(new TextDecoder().decode(stored.body)) ? "encrypted" : null;
}

const CHANGES = {
  /**
   * Make a link, or answer the one this note already has for the same people: its token is worked out from its id, so
   * the same link comes back. What is unstated stays as it was: pressing Copy link must not stop a form taking answers
   * or show a title its owner hid. The id is this object's own new random one, never a caller's: one used again would
   * bring a link taken back to life, since its token is worked out from it.
   */
  async make(store, { link }, by, now) {
    need(link && typeof link === "object", "a new link says what it opens");
    need(text(link.path, 4096), "a new link names its path");
    need(link.audience === "members" || link.audience === "anyone", "a new link is for the team or for anyone");
    need(link.kind === undefined || KINDS.has(link.kind), "a share is a note or a folder");
    need(link.showTitle === undefined || typeof link.showTitle === "boolean", "a title shows or it does not");
    need(link.collect === undefined || typeof link.collect === "boolean", "a link takes answers or it does not");
    const shareId = crypto.randomUUID();
    // Worked out first: nothing may come between deciding and writing.
    const tokenHash = await shareTokenHash(await shareLinkToken(store.shareKey, store.rows.workspaceId(), shareId));
    const { rows, shareLinks } = store;
    const row = rows.byPath(link.path);
    if (row === null || isPlumbing(row.path)) return refused("not_found");
    const entryId = entryIdOf(row);
    if (entryId === null) return refused("not_found");
    const entryKind = row.kind === "folder" ? "folder" : "note";
    // A folder is followed by its row until it has an id of its own.
    const over = [...shareLinks.byEntry(entryId), ...(entryKind === "folder" && entryId !== row.id ? shareLinks.byEntry(row.id) : [])];
    const held = over.find((each) => each.audience === link.audience && isLiveLink(each, now));
    if (link.audience === "anyone") {
      // A folder's link opens everything under it, so one is made only for a caller who said "folder".
      if (entryKind === "folder" ? held === undefined && link.kind !== "folder" : !isNotePath(row.path)) return refused("not_shareable");
      if (link.kind !== undefined && link.kind !== entryKind) return refused("not_shareable");
      const why = refusalOutside(store, row);
      if (why !== null) return refused(why);
    }
    if (link.collect === true && (entryKind !== "note" || link.audience !== "anyone")) return refused(entryKind === "note" ? "collect_needs_a_link" : "collect_needs_a_note");
    const title = titleFromPath(row.path);
    const changed = {
      ...(link.showTitle === undefined ? {} : { showTitle: link.showTitle }),
      ...(title === null ? {} : { title }),
      ...(link.collect === undefined ? {} : { collect: link.collect ? true : null }),
      ...(capOf(link.cap) === null ? {} : { cap: link.cap }),
    };
    if (held !== undefined) return { ok: true, made: false, changed: link.collect !== undefined && (held.collect === true) !== link.collect, link: shareLinks.put({ ...held, ...changed }) };
    if (shareLinks.list().filter((each) => isLiveLink(each, now)).length >= MAX_SHARE_LINKS) return refused("too_many");
    return { ok: true, made: true, link: shareLinks.put({ shareId, tokenHash, legacyHash: null, entryId, entryPath: row.path, entryKind, audience: link.audience, sharedBy: by, createdAt: now, showTitle: true, ...changed }) };
  },
  /** Take a link back: both its links are dead on their next open. */
  end({ shareLinks }, { shareId }) {
    const held = shareLinks.get(shareId);
    if (held === null) return refused("not_found");
    shareLinks.remove(shareId);
    return { ok: true, link: held };
  },
  /** Claim a short link's name, or give it up (`null`). */
  name({ shareLinks }, { shareId, slug }, by, now) {
    need(slug === null || text(slug, 200), "a short link's name is words, or none");
    if (slug !== null && shortLinkSlugRejection(slug) !== null) return refused("bad_name");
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
  /** `{by}` → `{carried, links}`: an owner's own list. */
  LIST: "ws.sharelinks.list",
  /** `{by, kind, …}` → `{carried, ok, …}`: one of `CHANGES`. */
  CHANGE: "ws.sharelinks.change",
});

const isOwner = (store, by) => text(by, 64) && store.members?.member?.(by)?.role === "owner";

/**
 * A kept link's token, to be copied or pointed at. Where the key is no longer the one it was made with, the new one's
 * hash is kept beside those already sent, which keep opening it.
 */
export async function tokenOf(store, row) {
  const token = await shareLinkToken(store.shareKey, store.rows.workspaceId(), row.shareId);
  const tokenHash = await shareTokenHash(token);
  const now = tokenHash === row.tokenHash ? row : store.shareLinks.get(row.shareId);
  if (now !== null && now.tokenHash !== tokenHash) store.shareLinks.put({ ...now, tokenHash });
  return token;
}

/** A link as its owner is shown it: with its token, and where its note is now. */
async function shown(store, row) {
  const token = await tokenOf(store, row);
  const { shareId, audience, recipient, entryKind, entryPath, sharedBy, createdAt, expiresAt, title, showTitle, slug, collect, collected, cap } = row;
  return { shareId, token, audience, recipient, entryKind, entryPath: entryRowOf(store.rows, row)?.path ?? entryPath, sharedBy, createdAt, expiresAt, title, showTitle, slug, collecting: collect === true, collected, cap };
}

/** One of the ops above, or null for any other. Nothing is served before the notes live here and the links were carried. */
export async function serveShareLinks(store, op, fields, now = Date.now()) {
  if (!Object.values(SHARE_LINK_OPS).includes(op)) return null;
  if (!store.shareLinks || store.rows.home() !== HOMES.OBJECT || !(await bringShareLinks(store, now))) return { carried: false };
  if (!isOwner(store, fields.by)) return { carried: true, ...refused("not_found") };
  if (op === SHARE_LINK_OPS.LIST) {
    const links = [];
    for (const row of store.shareLinks.list()) if (isLiveLink(row, now)) links.push(await shown(store, row));
    return { carried: true, ok: true, links };
  }
  need(Object.hasOwn(CHANGES, fields.kind), "not a change to a link");
  const answer = await CHANGES[fields.kind](store, fields, fields.by, now);
  if (!answer.ok) return { carried: true, ...answer };
  await store.shareTold?.({ by: fields.by, kind: fields.kind, answer });
  return { carried: true, ...answer, link: await shown(store, answer.link) };
}
