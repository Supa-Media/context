/**
 * Share links held in the sharing workspace's own object, with only a hash of each token (projects/off-convex,
 * share-tokens-out.md, steps 1 and 2; decided by the owner, 2026-12-07, and Seyi, 2026-12-10: share tokens move off
 * Convex, one home, so a revoke stays one delete).
 *
 * **What the object keeps.** One row per live share (`checkShareRow`): its token's sha256, the note or folder it
 * starts at by note id, who it is addressed to, who shared it and when. Never the token. A revoked share is not kept:
 * revoking is deleting its row, so the next open of that link finds nothing at once.
 *
 * **How a link finds its object.** A link minted here names its workspace in front of the secret,
 * `cst1.<workspaceId>.<secret>`, the way sign-in tokens name their person object (`access.js` `objectToken`): the
 * gateway goes straight to that object with the token's hash. An older link (64 hex characters, minted by Convex) does
 * not name it, so it is found through `share:<sha256>` (`shareIndexName`), one small object per old link holding the
 * workspace id and nothing else, written by the workspace object itself when it takes the copied row. That index is the
 * gateway's, not Convex's, which is what lets old links keep working once Convex holds no share rows.
 *
 * The workspace id is a locator, never proof. The object answers only for a hash it holds, and the hash covers the
 * whole token, id included, so a token from workspace A sent to workspace B, or a tampered id, finds no row and gets
 * the same answer as a token that never existed.
 *
 * **What an open answers** (`ws.shares.open`): `{served: false}` when this object cannot judge yet (its notes are not
 * here, or no rules are held: the caller answers `not_object` and Convex judges, as today), else
 * `{served: true, view: null}` for every refusal alike, or the row the link reaches now. A named share still needs the
 * addressed person, a members link a member, and every path is re-judged through the live rows at `team` scope with
 * no granted names, so a folder link narrows exactly as non-negotiable 5 says.
 *
 * Until the readers are switched (step 4), nothing reads these rows to answer a link: Convex still does. The copy
 * that fills them is a later `scripts/` job through an existing allowed Convex entry (a follow-up PR); until it runs
 * the rows stay empty, and no link can break.
 */

import { canSee, isPlumbing, PrivacyOverrides } from "../privacy/engine.js";
import { HOMES } from "./api.js";
import { TOKEN_HASH } from "./access.js";
import { WorkspaceRowRefused } from "./rows.js";

export const SHARE_TOKEN_PREFIX = "cst1";
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const OBJECT_SHARE_TOKEN = /^cst1\.([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/;
/** A link Convex minted: 32 random bytes, lowercase hex (`lib/gatewayAuth.ts` `randomOpaqueToken`). */
const LEGACY_SHARE_TOKEN = /^[0-9a-f]{64}$/;

export const SHARE_TOKEN_OPS = Object.freeze({
  /** `{rows, at}` → `{kept, count}`: the workspace's whole set of live shares, kept only from a newer copy. */
  REPLACE: "ws.shares.replace",
  /** `{tokenHashes}` → `{removed}`: a revoke, one delete per link. */
  REMOVE: "ws.shares.remove",
  /** `{tokenHash, reader?, path?}` → `{served, view}` (see the header). */
  OPEN: "ws.shares.open",
  /** `{}` → `{count, digest, at}`: what a parity check compares. */
  DIGEST: "ws.shares.digest",
});

export const SHARE_INDEX_OPS = Object.freeze({ SET: "share.index.set", GET: "share.index.get" });

export const isShareTokenOp = (op) => Object.values(SHARE_TOKEN_OPS).includes(op);
export const isShareIndexCall = (op) => op === SHARE_INDEX_OPS.SET || op === SHARE_INDEX_OPS.GET;

/* --------------------------------- tokens --------------------------------- */

/** A new link's token for `workspaceId`. `secret` is 43 base64url characters (32 random bytes). */
export function shareObjectToken(workspaceId, secret) {
  if (typeof workspaceId !== "string" || !ID.test(workspaceId)) throw new TypeError("a share token names one workspace");
  if (typeof secret !== "string" || !SECRET.test(secret)) throw new TypeError("a share token's secret is 32 random bytes");
  return `${SHARE_TOKEN_PREFIX}.${workspaceId}.${secret}`;
}

/** Shape only: `{format: "object", workspaceId}`, `{format: "legacy"}`, or null. Whether it is live is the object's answer. */
export function parseShareToken(token) {
  if (typeof token !== "string" || token.length > 256) return null;
  const match = OBJECT_SHARE_TOKEN.exec(token);
  if (match !== null) return { format: "object", workspaceId: match[1] };
  if (LEGACY_SHARE_TOKEN.test(token)) return { format: "legacy" };
  return null;
}

/** sha256 of a token, lowercase hex, as Convex's `hashToken` gives it. */
export async function shareTokenHash(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The index object for an old link: `share:<sha256>`. */
export function shareIndexName(tokenHash) {
  if (typeof tokenHash !== "string" || !TOKEN_HASH.test(tokenHash)) throw new TypeError("a share index is named by a token's sha256");
  return `share:${tokenHash}`;
}

/* ---------------------------------- rows ---------------------------------- */

const RECIPIENT_KINDS = new Set(["name", "email", "members", "anyone"]);
const ENTRY_KINDS = new Set(["note", "folder"]);
const text = (value, max) => typeof value === "string" && value !== "" && value.length <= max && !value.includes("\0");
const clock = (value) => Number.isSafeInteger(value) && value >= 0;
/** The most live shares one workspace's copy carries; past it the copy is refused whole, never cut short. */
export const MAX_SHARE_ROWS = 5000;

/**
 * One live share as the object keeps it: `{tokenHash, format, shareId, entryNoteId, entryKind, recipientKind,
 * recipient, recipientHeldSince, sharedBy, createdAt, expiresAt}`; `expiresAt` null for none (the default). `format` is `legacy` for a link Convex minted (it needs the
 * index) or `object` for one that names its workspace. A row carrying a `token` is refused: the token never lands here.
 */
export function checkShareRow(row) {
  if (!row || typeof row !== "object") throw new WorkspaceRowRefused("not a share row");
  if (Object.hasOwn(row, "token")) throw new WorkspaceRowRefused("a share row carries its token's hash, never the token");
  if (typeof row.tokenHash !== "string" || !TOKEN_HASH.test(row.tokenHash)) throw new WorkspaceRowRefused("a share row keys on its token's sha256");
  if (row.format !== "legacy" && row.format !== "object") throw new WorkspaceRowRefused("a share token is legacy or object");
  if (!text(row.shareId, 64)) throw new WorkspaceRowRefused("a share row names its share");
  if (!text(row.entryNoteId, 64)) throw new WorkspaceRowRefused("a share row names its note id");
  if (!ENTRY_KINDS.has(row.entryKind)) throw new WorkspaceRowRefused("a share is a note or a folder");
  if (!RECIPIENT_KINDS.has(row.recipientKind)) throw new WorkspaceRowRefused("not a share audience");
  const addressed = row.recipientKind === "name" || row.recipientKind === "email";
  if (addressed ? !text(row.recipient, 320) : row.recipient !== "") throw new WorkspaceRowRefused("a share names its recipient only when it has one");
  const heldSince = row.recipientHeldSince ?? null;
  if (heldSince !== null && !clock(heldSince)) throw new WorkspaceRowRefused("not a claim time");
  if (!text(row.sharedBy, 64)) throw new WorkspaceRowRefused("a share row names who shared it");
  if (!clock(row.createdAt)) throw new WorkspaceRowRefused("a share row carries when it was made");
  const expiresAt = row.expiresAt ?? null;
  if (expiresAt !== null && !clock(expiresAt)) throw new WorkspaceRowRefused("not an expiry");
  return {
    tokenHash: row.tokenHash,
    format: row.format,
    shareId: row.shareId,
    entryNoteId: row.entryNoteId,
    entryKind: row.entryKind,
    recipientKind: row.recipientKind,
    recipient: addressed ? row.recipient.toLowerCase() : "",
    recipientHeldSince: heldSince,
    sharedBy: row.sharedBy,
    createdAt: row.createdAt,
    expiresAt,
  };
}

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The object's share table, over `sql` (`exec` → cursor). */
export function workspaceShareTokens(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS share_tokens (token_hash TEXT PRIMARY KEY, row TEXT NOT NULL)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS share_tokens_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const meta = (name) => all(sql.exec(`SELECT value FROM share_tokens_meta WHERE name = ?`, name))[0]?.value ?? null;
  const setMeta = (name, value) => sql.exec(`INSERT INTO share_tokens_meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value`, name, String(value));
  return {
    /** The copy's epoch: the time Convex read the set it sent, or null before the first. */
    at() {
      const value = meta("at");
      return value === null ? null : Number(value);
    },
    /** Keep `rows` as the whole set unless a newer copy is held. Returns the rows kept, for the index. */
    replace(rows, at) {
      if (!clock(at)) throw new WorkspaceRowRefused("a copy carries the time it was read");
      if (!Array.isArray(rows) || rows.length > MAX_SHARE_ROWS) throw new WorkspaceRowRefused("a copy is every live share, at most 5000");
      const checked = rows.map(checkShareRow);
      if (new Set(checked.map((row) => row.tokenHash)).size !== checked.length) throw new WorkspaceRowRefused("a token is one share");
      const held = this.at();
      if (held !== null && held > at) return { kept: false, rows: [] };
      sql.exec(`DELETE FROM share_tokens`);
      for (const row of checked) sql.exec(`INSERT INTO share_tokens (token_hash, row) VALUES (?, ?)`, row.tokenHash, JSON.stringify(row));
      setMeta("at", at);
      return { kept: true, rows: checked };
    },
    /** A revoke: the rows go, so the link is dead on its next open. */
    remove(tokenHashes) {
      if (!Array.isArray(tokenHashes) || tokenHashes.length > MAX_SHARE_ROWS || !tokenHashes.every((hash) => typeof hash === "string" && TOKEN_HASH.test(hash))) {
        throw new WorkspaceRowRefused("a revoke names token hashes");
      }
      let removed = 0;
      for (const hash of tokenHashes) {
        if (this.get(hash) === null) continue;
        sql.exec(`DELETE FROM share_tokens WHERE token_hash = ?`, hash);
        removed += 1;
      }
      return removed;
    },
    get(tokenHash) {
      const row = all(sql.exec(`SELECT row FROM share_tokens WHERE token_hash = ?`, tokenHash))[0];
      return row ? JSON.parse(row.row) : null;
    },
    list() {
      return all(sql.exec(`SELECT row FROM share_tokens ORDER BY token_hash`)).map((row) => JSON.parse(row.row));
    },
  };
}

/* ---------------------------------- opens --------------------------------- */

/** Held rules as `canSee` takes them (as `grantView.js` `heldRules`). */
function heldRules(held) {
  const overrides = new PrivacyOverrides();
  for (const note of held.notes) overrides.set(note.path, note.visibility);
  return { rules: held.folders.map((folder) => ({ prefix: folder.prefix, vis: folder.visibility })), overrides };
}

/**
 * Whether `reader` (`{userId, handles: [{name, heldSince}], emails}`, as the gateway was told by the control plane for
 * the reader's own session; nothing a client sends) is the one `row` is addressed to. `members` asks the object's own
 * member rows; `anyone` needs nobody.
 */
function addressedTo(row, reader, store) {
  if (row.recipientKind === "anyone") return true;
  if (reader === null) return false;
  if (row.recipientKind === "members") return typeof store.members?.member === "function" && store.members.member(reader.userId) !== null;
  if (row.recipientKind === "email") return reader.emails.includes(row.recipient);
  // A handle freed and claimed again after the share was written is a different person wearing it.
  const held = reader.handles.find((handle) => handle.name === row.recipient);
  if (held === undefined) return false;
  return row.recipientHeldSince === null || held.heldSince <= row.recipientHeldSince;
}

function checkReader(reader) {
  if (reader === undefined || reader === null) return null;
  if (typeof reader !== "object" || !text(reader.userId, 64)) throw new WorkspaceRowRefused("a reader names who they are");
  const emails = Array.isArray(reader.emails) ? reader.emails : [];
  const handles = Array.isArray(reader.handles) ? reader.handles : [];
  if (emails.length > 20 || !emails.every((email) => text(email, 320))) throw new WorkspaceRowRefused("not a reader's addresses");
  if (handles.length > 20 || !handles.every((handle) => handle && text(handle.name, 64) && clock(handle.heldSince))) throw new WorkspaceRowRefused("not a reader's handles");
  return { userId: reader.userId, emails: emails.map((email) => email.toLowerCase()), handles: handles.map((handle) => ({ name: handle.name.toLowerCase(), heldSince: handle.heldSince })) };
}

/** The answer to `ws.shares.open` (see the header). */
export function shareOpenAnswer(store, fields, now = Date.now()) {
  if (typeof fields.tokenHash !== "string" || !TOKEN_HASH.test(fields.tokenHash)) throw new WorkspaceRowRefused("an open names a token's sha256");
  if (fields.path !== undefined && fields.path !== null && !text(fields.path, 4096)) throw new WorkspaceRowRefused("not a path");
  const reader = checkReader(fields.reader);
  const { rows } = store;
  const held = typeof rows.rules === "function" ? rows.rules("member") : null;
  if (rows.home() !== HOMES.OBJECT || !store.shareTokens || store.shareTokens.at() === null || held === null) return { served: false };
  const refused = { served: true, view: null };
  const row = store.shareTokens.get(fields.tokenHash);
  if (row === null || (row.expiresAt !== null && row.expiresAt <= now) || !addressedTo(row, reader, store)) return refused;
  const live = rows.liveByNoteId(row.entryNoteId, row.entryKind === "folder" ? "folder" : "file");
  if (live.length !== 1) return refused;
  const entry = live[0];
  // Read at `team` scope with no granted names: a link publishes what its note or folder already published to the workspace.
  const { rules, overrides } = heldRules(held);
  const sees = (path) => !isPlumbing(path) && canSee(path, "team", rules, overrides, new Set());
  if (!sees(entry.path)) return refused;
  const path = fields.path ?? entry.path;
  if (path !== entry.path) {
    if (row.entryKind !== "folder" || !path.startsWith(`${entry.path}/`)) return refused;
    const under = rows.byPath(path);
    if (under === null || !sees(path)) return refused;
    return { served: true, view: { path, kind: under.kind, noteId: under.noteId ?? null, entryPath: entry.path, recipientKind: row.recipientKind, shareId: row.shareId } };
  }
  return { served: true, view: { path: entry.path, kind: entry.kind, noteId: entry.noteId ?? null, entryPath: entry.path, recipientKind: row.recipientKind, shareId: row.shareId } };
}

/** sha256 over the sorted rows, so a parity check compares one value. */
async function digestOf(rows) {
  return await shareTokenHash(JSON.stringify(rows));
}

/** One of the share-token ops above, or null for any other op. */
export async function shareTokenCall(store, op, fields) {
  if (!isShareTokenOp(op)) return null;
  if (!store.shareTokens) return Response.json({ served: false });
  if (op === SHARE_TOKEN_OPS.OPEN) return Response.json(shareOpenAnswer(store, fields));
  if (op === SHARE_TOKEN_OPS.DIGEST) {
    const rows = store.shareTokens.list();
    return Response.json({ served: true, count: rows.length, digest: await digestOf(rows), at: store.shareTokens.at() });
  }
  if (op === SHARE_TOKEN_OPS.REMOVE) return Response.json({ served: true, removed: store.shareTokens.remove(fields.tokenHashes) });
  const workspaceId = store.rows.workspaceId();
  const { kept, rows } = store.shareTokens.replace(fields.rows, fields.at);
  // An old link is findable from its hash alone: the index names this workspace. Set once, never moved; a failure
  // here is told, and the next copy writes it again.
  let unindexed = 0;
  if (kept && typeof store.indexShare === "function") {
    for (const row of rows) {
      if (row.format !== "legacy") continue;
      try {
        await store.indexShare(row.tokenHash, workspaceId);
      } catch {
        unindexed += 1;
      }
    }
  }
  return Response.json({ served: true, kept, count: rows.length, unindexed });
}

/* ---------------------------------- index --------------------------------- */

/**
 * The index object's side (`share:<sha256>`), over `sql`. It pins the hash it was first asked about and the workspace
 * it was first given; anything else is refused, so an index can never be pointed at another workspace.
 */
export function serveShareIndex(sql, op, fields) {
  sql.exec(`CREATE TABLE IF NOT EXISTS share_index (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const read = (name) => all(sql.exec(`SELECT value FROM share_index WHERE name = ?`, name))[0]?.value ?? null;
  const refused = (message) => Response.json({ error: "refused", message }, { status: 422 });
  if (typeof fields.tokenHash !== "string" || !TOKEN_HASH.test(fields.tokenHash)) return refused("an index is named by a token's sha256");
  const hash = read("hash");
  if (hash !== null && hash !== fields.tokenHash) return refused("this index is another link's");
  if (op === SHARE_INDEX_OPS.GET) return Response.json({ workspaceId: hash === null ? null : read("workspace") });
  if (typeof fields.workspaceId !== "string" || !ID.test(fields.workspaceId)) return refused("an index names one workspace");
  const held = read("workspace");
  if (held !== null && held !== fields.workspaceId) return refused("this link belongs to another workspace");
  if (hash === null) sql.exec(`INSERT INTO share_index (name, value) VALUES ('hash', ?)`, fields.tokenHash);
  if (held === null) sql.exec(`INSERT INTO share_index (name, value) VALUES ('workspace', ?)`, fields.workspaceId);
  return Response.json({ workspaceId: fields.workspaceId });
}

/* -------------------------------- resolving ------------------------------- */

/**
 * Where a presented link is held and what it opens: `{workspaceId, answer}` with the object's `ws.shares.open` answer,
 * or null for a token no object holds (a malformed one, an old one no index names). `objects(workspaceId)` and
 * `index(tokenHash)` are the gateway's clients (`api.js` `workspaceClient(...).shareTokens`, `shareIndexClient`).
 */
export async function resolveShareToken(token, { objects, index, reader = null, path = null }) {
  const parsed = parseShareToken(token);
  if (parsed === null) return null;
  const tokenHash = await shareTokenHash(token);
  const workspaceId = parsed.format === "object" ? parsed.workspaceId : await (index(tokenHash)?.get() ?? null);
  if (typeof workspaceId !== "string") return null;
  const object = objects(workspaceId);
  if (object === null) return null;
  return { workspaceId, answer: await object.open({ tokenHash, ...(reader ? { reader } : {}), ...(path ? { path } : {}) }) };
}
