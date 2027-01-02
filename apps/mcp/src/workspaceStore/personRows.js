/**
 * A person object's access tables (`workspaceStore/access.js` has the contract): `reach`, `sharedToMe` and
 * `connections`, kept in the person's personal workspace's own object beside its notes. Pure over a `sql` with the
 * Durable Object's shape, so the Node tests run it on `node:sqlite` and the object runs it as it is.
 *
 * One generic table per kind: a row is stored as its checked JSON under its key, with its writer's clock; an older
 * write is ignored and a removal leaves a tombstone at its clock, so a late copy never brings a row back.
 */

import {
  ACCESS_HOMES,
  AccessRowRefused,
  MAX_LIST,
  MAX_ROWS_PER_CALL,
  ROW_KEYS,
  TOKEN_HASH,
  accessDigest,
  checkChatReachRow,
  checkConnectionRow,
  checkReachRow,
  checkSharedRow,
  isAccessHome,
} from "./access.js";
import { boundSessionFor, personBound } from "./personBound.js";
import { checkChatConnection, chatSessionFor, TEXTS_GROUP_CLIENT_ID } from "./chatConnection.js";
import { personTexting, TEXTS_CLIENT_ID, TEXTING_GRANT_PREFIX } from "./personTexting.js";
import { SCOPE_HOST } from "../hostScope.js";
import { personFlags } from "./personFlags.js";
import { personPhones } from "./personPhones.js";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS access_rows (tbl TEXT NOT NULL, key TEXT NOT NULL, row TEXT, at INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0, token_hash TEXT, refresh_hash TEXT, PRIMARY KEY (tbl, key))`,
  `CREATE INDEX IF NOT EXISTS access_rows_token ON access_rows (token_hash)`,
  `CREATE INDEX IF NOT EXISTS access_rows_refresh ON access_rows (refresh_hash)`,
  `CREATE TABLE IF NOT EXISTS access_stage (tbl TEXT NOT NULL, epoch TEXT NOT NULL, key TEXT NOT NULL, row TEXT NOT NULL, PRIMARY KEY (tbl, epoch, key))`,
  `CREATE TABLE IF NOT EXISTS access_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  // Refresh tokens already rotated away: presenting one again means it leaked, and the whole grant is revoked.
  `CREATE TABLE IF NOT EXISTS access_spent (refresh_hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL)`,
];

/**
 * Context's own background clients: Tex's texting, a group chat's, and the ones Tex's scheduled turns run under. None is
 * a connection the person made, so no list shows one. Convex's `CONVEX_ONLY_CLIENTS` is the same set until it mints the
 * scheduled turns' grants here; a test holds them equal.
 */
export const CONTROL_PLANE_CLIENTS = new Set([
  "context_texts",
  "context_texts_group",
  "context_routines",
  "context_heartbeat",
  "context_dreams",
  "context_housekeeping",
]);
/** The clients Tex's scheduled turns run under, each on one run's short grant. */
export const SCHEDULED_CLIENTS = new Set([...CONTROL_PLANE_CLIENTS].filter((clientId) => clientId !== TEXTS_CLIENT_ID && clientId !== "context_texts_group"));
/** The app's own client: its sessions carry the names the person answers to in every workspace. */
export const CONSOLE_CLIENT_ID = "context_console";
/** A managed bot run's own client, one a bot. Like the app's own and a scheduled turn's, its access token is never refreshed (`apps/convex/functions/lib/botRunGrants.ts`). */
const BOT_RUNNER_CLIENT_PREFIX = "context_bot_runner_";
export const neverRefreshed = (clientId) => clientId === CONSOLE_CLIENT_ID || CONTROL_PLANE_CLIENTS.has(clientId) || clientId.startsWith(BOT_RUNNER_CLIENT_PREFIX);
/** The most workspaces one session carries; the pin is added after. */
export const MAX_SESSION_CONTEXTS = 50;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

function checkReach(row) {
  return row && typeof row === "object" && row.chatId !== undefined ? checkChatReachRow(row) : checkReachRow(row);
}
/**
 * The client whose connection nobody may put here: a 1:1 text's is one this object opens itself (`personTexting.js`). A
 * scheduled turn's (a routine, a check-in, a night) is one run's short grant, kept like any other, and a group chat's
 * is one turn's, with what the chat reaches on it (`chatConnection.js`).
 */
export const NEVER_PUT = new Set([TEXTS_CLIENT_ID]);

function checkConnection(row) {
  if (row?.clientId === TEXTS_GROUP_CLIENT_ID) return checkChatConnection(row);
  const checked = checkConnectionRow(row);
  if (NEVER_PUT.has(checked.clientId)) throw new AccessRowRefused("a control-plane client's connection stays with the control plane");
  return checked;
}
const CHECKS = { reach: checkReach, shared: checkSharedRow, connections: checkConnection };
export const PERSON_TABLES = Object.freeze(Object.keys(CHECKS));

export function personRows(sql) {
  for (const statement of SCHEMA) sql.exec(statement);
  const meta = (name) => all(sql.exec(`SELECT value FROM access_meta WHERE name = ?`, name))[0]?.value ?? null;
  const setMeta = (name, value) => sql.exec(`INSERT INTO access_meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value`, name, value);
  const tableOf = (tbl) => {
    if (!Object.hasOwn(CHECKS, tbl)) throw new AccessRowRefused("not a person table");
    return tbl;
  };

  // Who hears of a connection the moment it is revoked, through whichever door (`botLogins.js` `tellRevoked`).
  let revokedListener = null;
  const told = (row) => {
    try {
      revokedListener?.(withoutHashes(row));
    } catch {
      // News only: a revocation never fails for it.
    }
  };

  /** Keep one checked row unless the one held is newer. */
  function keep(tbl, checked) {
    const key = ROW_KEYS[tbl](checked);
    const held = all(sql.exec(`SELECT at, row FROM access_rows WHERE tbl = ? AND key = ?`, tbl, key))[0];
    if (held !== undefined && Number(held.at) > checked.at) return false;
    const revokedNow = tbl === "connections" && checked.status === "revoked" && held?.row && JSON.parse(held.row).status !== "revoked";
    const tokenHash = tbl === "connections" ? checked.tokenHash : null;
    const refreshHash = tbl === "connections" ? checked.refreshHash : null;
    sql.exec(
      `INSERT INTO access_rows (tbl, key, row, at, gone, token_hash, refresh_hash) VALUES (?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(tbl, key) DO UPDATE SET row = excluded.row, at = excluded.at, gone = 0, token_hash = excluded.token_hash, refresh_hash = excluded.refresh_hash`,
      tbl, key, JSON.stringify(checked), checked.at, tokenHash, refreshHash,
    );
    if (revokedNow) told(checked);
    return true;
  }

  function put(tbl, rows) {
    tableOf(tbl);
    if (!Array.isArray(rows) || rows.length > MAX_ROWS_PER_CALL) throw new AccessRowRefused(`a put carries at most ${MAX_ROWS_PER_CALL} rows`);
    const checked = rows.map((row) => CHECKS[tbl](row));
    if (tbl === "connections" && checked.some((row) => row.clientId === TEXTS_GROUP_CLIENT_ID)) sweepChats(Date.now());
    let kept = 0;
    for (const row of checked) if (keep(tbl, row)) kept += 1;
    return { kept };
  }

  /** A chat's connections past their time go outright: a turn makes one, and nothing copies them here. */
  function sweepChats(now) {
    for (const row of live("connections")) {
      if (row.clientId === TEXTS_GROUP_CLIENT_ID && row.expiresAt <= now) sql.exec(`DELETE FROM access_rows WHERE tbl = 'connections' AND key = ?`, row.grantId);
    }
  }

  function remove(tbl, keys, at) {
    tableOf(tbl);
    if (!Array.isArray(keys) || keys.length > MAX_ROWS_PER_CALL || !keys.every((key) => typeof key === "string" && key !== "")) throw new AccessRowRefused("a removal names its rows");
    if (!Number.isFinite(at)) throw new AccessRowRefused("a removal needs its writer's clock");
    let removed = 0;
    for (const key of keys) {
      const held = all(sql.exec(`SELECT at FROM access_rows WHERE tbl = ? AND key = ?`, tbl, key))[0];
      if (held !== undefined && Number(held.at) > at) continue;
      sql.exec(
        `INSERT INTO access_rows (tbl, key, row, at, gone, token_hash, refresh_hash) VALUES (?, ?, NULL, ?, 1, NULL, NULL)
         ON CONFLICT(tbl, key) DO UPDATE SET row = NULL, at = excluded.at, gone = 1, token_hash = NULL, refresh_hash = NULL`,
        tbl, key, at,
      );
      removed += 1;
    }
    return { removed };
  }

  function live(tbl) {
    return all(sql.exec(`SELECT row FROM access_rows WHERE tbl = ? AND gone = 0 ORDER BY key`, tbl)).map((held) => JSON.parse(held.row));
  }

  function list(tbl, { after = null, limit = MAX_LIST } = {}) {
    tableOf(tbl);
    const size = Math.max(1, Math.min(MAX_LIST, Number.isFinite(limit) ? Math.floor(limit) : MAX_LIST));
    const held = all(sql.exec(`SELECT key, row FROM access_rows WHERE tbl = ? AND gone = 0 AND key > ? ORDER BY key LIMIT ?`, tbl, typeof after === "string" ? after : "", size + 1));
    const page = held.slice(0, size);
    const rows = page.map((entry) => JSON.parse(entry.row));
    return { rows: tbl === "connections" ? rows.map(withoutHashes) : rows, next: held.length > size ? page[page.length - 1].key : null };
  }

  /** A whole copy in pages: staged under `epoch`, swapped in on the last page (`replace`) or upserted (`merge`). */
  function snapshot(tbl, { epoch, rows, last = false, mode = "replace" }) {
    tableOf(tbl);
    if (typeof epoch !== "string" || epoch === "" || epoch.length > 64) throw new AccessRowRefused("a copy names its epoch");
    if (mode !== "replace" && mode !== "merge") throw new AccessRowRefused("a copy replaces or merges");
    if (!Array.isArray(rows) || rows.length > MAX_ROWS_PER_CALL) throw new AccessRowRefused(`a page carries at most ${MAX_ROWS_PER_CALL} rows`);
    const checked = rows.map((row) => CHECKS[tbl](row));
    sql.exec(`DELETE FROM access_stage WHERE tbl = ? AND epoch <> ?`, tbl, epoch);
    for (const row of checked) {
      sql.exec(`INSERT INTO access_stage (tbl, epoch, key, row) VALUES (?, ?, ?, ?) ON CONFLICT(tbl, epoch, key) DO UPDATE SET row = excluded.row`, tbl, epoch, ROW_KEYS[tbl](row), JSON.stringify(row));
    }
    const staged = Number(all(sql.exec(`SELECT COUNT(*) AS n FROM access_stage WHERE tbl = ? AND epoch = ?`, tbl, epoch))[0]?.n ?? 0);
    if (!last) return { staged, swapped: false };
    const incoming = all(sql.exec(`SELECT key, row FROM access_stage WHERE tbl = ? AND epoch = ?`, tbl, epoch)).map((entry) => JSON.parse(entry.row));
    if (mode === "replace") {
      const wanted = new Set(incoming.map((row) => ROW_KEYS[tbl](row)));
      // A connection of Tex's, a text's (`personTexting.js`) or a scheduled turn's, is put here at its mint: the control plane's copy never carries one, and never takes one away.
      const stale = all(sql.exec(`SELECT key, at, row FROM access_rows WHERE tbl = ? AND gone = 0`, tbl)).filter((entry) => !wanted.has(entry.key) && !(tbl === "connections" && CONTROL_PLANE_CLIENTS.has(JSON.parse(entry.row).clientId)));
      for (const entry of stale) remove(tbl, [entry.key], Math.max(Number(entry.at), Date.now()));
    }
    for (const row of incoming) keep(tbl, row);
    sql.exec(`DELETE FROM access_stage WHERE tbl = ?`, tbl);
    return { staged, swapped: true };
  }

  async function digest(tbl) {
    tableOf(tbl);
    const rows = live(tbl);
    const full = await accessDigest(tbl, rows);
    if (tbl !== "connections") return full;
    // Text sessions are minted only here, and a scheduled turn's or a group chat's is put here alone. Report the replicated subset
    // separately, keeping the original full digest for every switch decision.
    const copied = rows.filter((row) => !SCHEDULED_CLIENTS.has(row.clientId) && row.clientId !== TEXTS_GROUP_CLIENT_ID && !(row.clientId === TEXTS_CLIENT_ID && row.grantId.startsWith(TEXTING_GRANT_PREFIX)));
    return copied.length === rows.length ? full : { ...full, copied: await accessDigest(tbl, copied) };
  }

  const connectionBy = (column, hash) => {
    if (typeof hash !== "string" || !TOKEN_HASH.test(hash)) return null;
    const held = all(sql.exec(`SELECT row FROM access_rows WHERE tbl = 'connections' AND gone = 0 AND ${column} = ?`, hash))[0];
    return held === undefined ? null : JSON.parse(held.row);
  };

  /** Revoke one grant: kept, marked revoked, its token hashes cleared so nothing resolves through it again. */
  function revoke(grantId, at) {
    if (typeof grantId !== "string" || grantId === "") throw new AccessRowRefused("a revocation names its grant");
    if (!Number.isFinite(at)) throw new AccessRowRefused("a revocation needs its writer's clock");
    const held = all(sql.exec(`SELECT row, at FROM access_rows WHERE tbl = 'connections' AND key = ? AND gone = 0`, grantId))[0];
    if (held === undefined) return { revoked: false };
    const row = JSON.parse(held.row);
    if (row.status === "revoked") {
      // Ended again later: a put worked out between the two, still on its way, is older than this end and must not undo it.
      if (at > Number(held.at)) sql.exec(`UPDATE access_rows SET row = ?, at = ? WHERE tbl = 'connections' AND key = ?`, JSON.stringify({ ...row, at }), at, grantId);
      return { revoked: true };
    }
    const next = { ...row, status: "revoked", at: Math.max(at, Number(held.at)) };
    sql.exec(`UPDATE access_rows SET row = ?, at = ?, token_hash = NULL, refresh_hash = NULL WHERE tbl = 'connections' AND key = ?`, JSON.stringify(next), next.at, grantId);
    told(next);
    return { revoked: true };
  }

  /**
   * Which of `grantIds` have ended here, for a workspace that keeps something by connection (`botLogins.js`). A revoked
   * one has, wherever this person's access is read from: nothing brings it back. One past its time has only where its
   * client never refreshes; an AI client's is `live`, since it refreshes. `all` says this object is the one copy of the
   * person's connections, so one named in neither list is not theirs.
   */
  function ended(grantIds, now = Date.now()) {
    if (!Array.isArray(grantIds) || grantIds.length > MAX_ROWS_PER_CALL || !grantIds.every((id) => typeof id === "string")) throw new AccessRowRefused("an ask names its connections");
    const authority = self.home() === ACCESS_HOMES.OBJECT;
    const answer = { ended: [], live: [], all: authority };
    for (const grantId of grantIds) {
      const held = all(sql.exec(`SELECT row FROM access_rows WHERE tbl = 'connections' AND key = ? AND gone = 0`, grantId))[0];
      if (held === undefined) continue;
      const row = JSON.parse(held.row);
      const over = row.status === "revoked" || (authority && neverRefreshed(row.clientId) && row.expiresAt > 0 && row.expiresAt <= now);
      answer[over ? "ended" : "live"].push(grantId);
    }
    return answer;
  }

  /**
   * A refresh: the presented refresh hash is spent and the next pair takes over, in one call. A refresh hash already
   * spent revokes its grant (OAuth 2.1 rotation: a replayed refresh token leaked) and names it as `leaked`. `null` for anything that is not live.
   */
  function rotate({ refreshHash, clientId, next, at }, now = Date.now()) {
    if (typeof refreshHash !== "string" || !TOKEN_HASH.test(refreshHash)) return { connection: null };
    // Before the switch the control plane is the authority, and a rotation here would fork the two copies.
    if ((meta("person.home") ?? ACCESS_HOMES.CONVEX) !== ACCESS_HOMES.OBJECT) return { connection: null };
    const spent = all(sql.exec(`SELECT grant_id FROM access_spent WHERE refresh_hash = ?`, refreshHash))[0];
    if (spent !== undefined) {
      const { revoked } = revoke(spent.grant_id, Number.isFinite(at) ? at : now);
      return { connection: null, ...(revoked ? { leaked: spent.grant_id } : {}) };
    }
    const row = connectionBy("refresh_hash", refreshHash);
    if (row === null || row.status !== "active") return { connection: null };
    // A client refreshes only its own grant, and nobody refreshes their way back into a workspace they left.
    if (typeof clientId !== "string" || row.clientId !== clientId) return { connection: null };
    if (!live("reach").some((held) => held.workspaceId === row.workspaceId && !held.pinned)) return { connection: null };
    // A hosting grant's scope takes away, so asking for fewer would give more: it is renewed as it is (`hostScope.js`).
    const scopes = Array.isArray(next?.scopes) && next.scopes.length > 0 && !row.scopes.includes(SCOPE_HOST) ? next.scopes.filter((scope) => row.scopes.includes(scope)) : row.scopes;
    if (scopes.length === 0) return { connection: null };
    const rotated = CHECKS.connections({ ...row, scopes, previousRefreshHash: row.refreshHash, tokenHash: next?.tokenHash, refreshHash: next?.refreshHash, expiresAt: next?.expiresAt, at: Math.max(Number.isFinite(at) ? at : now, row.at) });
    sql.exec(`INSERT INTO access_spent (refresh_hash, grant_id) VALUES (?, ?) ON CONFLICT(refresh_hash) DO NOTHING`, refreshHash, row.grantId);
    keep("connections", rotated);
    return { connection: { ...withoutHashes(rotated), userId: meta("person.userId") } };
  }

  /**
   * RFC 7009 by token: either hash, access or refresh (§2.1 extends the search across types), and only for the client
   * that holds the grant, so no client can disconnect another. Every miss is the same `{revoked: false}`.
   */
  function revokeToken({ tokenHash, clientId, at }, now = Date.now()) {
    const row = connectionBy("token_hash", tokenHash) ?? connectionBy("refresh_hash", tokenHash);
    if (row === null || typeof clientId !== "string" || row.clientId !== clientId || row.status !== "active") return { revoked: false };
    revoke(row.grantId, Number.isFinite(at) ? at : now);
    return { revoked: true, grantId: row.grantId };
  }

  // Personal metadata is outside the snapshot tables. Replacing shared rows cannot reset the mark.
  const sharedSeenAt = () => {
    const value = meta("person.sharedSeenAt");
    return value === null ? null : Number(value);
  };
  const self = {
    sharedSeenAt,
    markSharedSeen(at) {
      const previous = sharedSeenAt();
      if (previous === null || at > previous) setMeta("person.sharedSeenAt", String(at));
    },
    /**
     * When this person last caught up with each workspace's activity: `{since, seen: {workspaceId: at}}`. `since` is
     * when this object first kept it, and stands for every workspace with no mark, so nothing older ever looks new.
     */
    activitySeen(at) {
      const held = meta("person.activitySeen");
      if (held !== null) return JSON.parse(held);
      const fresh = { since: at, seen: {} };
      setMeta("person.activitySeen", JSON.stringify(fresh));
      return fresh;
    },
    /** Forward only: a stale tab must not make yesterday's work new again. A workspace they left is forgotten. */
    markActivitySeen(workspaceId, now, agoMs = 0) {
      const { since, seen } = self.activitySeen(now);
      const here = new Set(live("reach").map((row) => row.workspaceId));
      const kept = Object.fromEntries(Object.entries(seen).filter(([id]) => here.has(id)));
      kept[workspaceId] = Math.max(now - agoMs, since, kept[workspaceId] ?? 0);
      setMeta("person.activitySeen", JSON.stringify({ since, seen: kept }));
    },
    put,
    remove,
    list,
    snapshot,
    digest,
    live,
    connectionByToken: (hash) => connectionBy("token_hash", hash),
    /** One live or ended connection by its grant, or null. */
    connection(grantId) {
      const held = all(sql.exec(`SELECT row FROM access_rows WHERE tbl = 'connections' AND gone = 0 AND key = ?`, grantId))[0];
      return held === undefined ? null : JSON.parse(held.row);
    },
    connectionByRefresh: (hash) => connectionBy("refresh_hash", hash),
    /** Which person this object belongs to: set once, refused if a different one is named after. */
    pin(userId) {
      if (typeof userId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(userId)) throw new AccessRowRefused("a person object names its account");
      const held = meta("person.userId");
      if (held !== null && held !== userId) throw new AccessRowRefused("this object belongs to someone else");
      if (held === null) setMeta("person.userId", userId);
      return { userId };
    },
    rotate,
    revoke,
    revokeToken,
    ended,
    onRevoked: (listener) => {
      revokedListener = listener;
    },
    person: () => meta("person.userId"),
    home: () => meta("person.home") ?? ACCESS_HOMES.CONVEX,
    setHome(home) {
      if (!isAccessHome(home)) throw new AccessRowRefused("not an access home");
      if (home === ACCESS_HOMES.OBJECT && meta("person.userId") === null) throw new AccessRowRefused("a person object is pinned before it answers");
      setMeta("person.home", home);
      return home;
    },
    /** A texting connection `personTexting.open` made: the only way one is kept here. */
    keepTexting(row) {
      const checked = checkConnectionRow(row);
      if (checked.clientId !== TEXTS_CLIENT_ID) throw new AccessRowRefused("only a texting connection is kept this way");
      keep("connections", checked);
      return checked;
    },
    /** Texting connections that expired or were revoked, gone outright (no tombstone: nothing copies them here). */
    dropTexting(grantIds) {
      for (const grantId of grantIds) {
        const held = all(sql.exec(`SELECT row FROM access_rows WHERE tbl = 'connections' AND key = ?`, grantId))[0];
        if (held?.row && JSON.parse(held.row).clientId === TEXTS_CLIENT_ID) sql.exec(`DELETE FROM access_rows WHERE tbl = 'connections' AND key = ?`, grantId);
      }
    },
  };
  self.bound = personBound(sql);
  self.texting = personTexting(sql, self);
  self.flags = personFlags(sql);
  self.phones = personPhones(sql, self);
  return self;
}

/**
 * Whether a connection holds the person's names: the app's own client and every AI connection, never one of Context's
 * own background clients (`context_*`). The control plane's `holdsGrantedNames` (`liveGrants.ts`) is the same rule.
 */
export function holdsGrantedNames(clientId) {
  return clientId === CONSOLE_CLIENT_ID || !String(clientId).startsWith("context_");
}

/** A connection as a listing shows it: never a hash, its sign-in or its chat, so a list can be handed to a screen. */
export function withoutHashes({ tokenHash, refreshHash, previousRefreshHash, signIn, signInEnds, chat, ...row }) {
  return row;
}

/**
 * The session payload (read by `sessionPayload.js` `normalizeSession`) for a token
 * hash, or `null`. Every miss is the same `null`: no such token, revoked, expired, a person not switched yet, or the
 * workspace the connection was made at no longer in reach (the control plane's membership rule).
 */
export function sessionFor(store, tokenHash, now = Date.now()) {
  if (store.home() !== ACCESS_HOMES.OBJECT) return null;
  const actorUserId = store.person();
  if (actorUserId === null) return null;
  const connection = store.connectionByToken(tokenHash);
  if (connection === null) return boundSessionFor(store, tokenHash, actorUserId, now, (bounding) => personSession(store, bounding, actorUserId));
  if (connection.status !== "active" || !(connection.expiresAt > now)) return null;
  if (connection.clientId === TEXTS_GROUP_CLIENT_ID) {
    // Texting paused by the person it acts as ends their chats' turns at once, as it ends their own.
    if (connection.chat === undefined || store.texting?.get()?.paused === true) return null;
    return chatSessionFor(connection, actorUserId, store.flags?.ids() ?? []);
  }
  return personSession(store, connection, actorUserId);
}

/** A live connection's session, from the workspaces this object holds now; null once the one it was made at is gone. */
function personSession(store, connection, actorUserId) {
  const reach = store.live("reach").filter((row) => row.workspaceId !== undefined);
  const own = reach.find((row) => row.workspaceId === connection.workspaceId && !row.pinned);
  if (own === undefined) return null;
  const withNames = holdsGrantedNames(connection.clientId);
  // The person's own handle is a name they answer to everywhere: their personal workspace's slug, and the ones it had
  // before, which stay theirs (the control plane's `handlesOf`): something shared with the old name is still open.
  const personal = reach.find((row) => row.kind === "personal" && row.role === "owner" && !row.pinned);
  const handles = personal === undefined ? [] : [personal.slug, ...(personal.aliases ?? [])];
  // The app's own client, and every AI connection, also holds the groups and handles the person answers to. What a grant on a
  // row gives them is added by the workspace itself when it is opened (`store/heldNames.js`).
  const namesOf = (row) =>
    row.pinned ? row.groups : withNames ? [...row.groups, ...handles] : [];
  const entry = (row) => ({
    workspaceId: row.workspaceId,
    slug: row.slug,
    ...(Array.isArray(row.aliases) && row.aliases.length > 0 ? { aliases: row.aliases } : {}),
    role: row.role,
    kind: row.kind,
    // On its owner's Mac: without it the call opened a store that isn't there (2026-12-31).
    ...(row.hosting === "local" ? { hosting: "local" } : {}),
    ...(namesOf(row).length > 0 ? { grantedNames: [...new Set(namesOf(row))] } : {}),
  });
  const others = reach.filter((row) => row !== own && !row.pinned).slice(0, MAX_SESSION_CONTEXTS - 1);
  const pinned = reach.filter((row) => row.pinned && row.workspaceId !== own.workspaceId && !others.some((other) => other.workspaceId === row.workspaceId));
  return {
    grantId: connection.grantId,
    clientId: connection.clientId,
    clientName: connection.clientName,
    // The control plane's verdict on the registered client (copied as
    // `machine`): the desktop shell may host a local workspace; any other
    // client — an AI client the owner approved with write + private — may not.
    ...(connection.machine === true ? { clientDesktopShell: true } : {}),
    actorUserId,
    scopes: connection.scopes,
    workspaces: [own, ...others, ...pinned.slice(0, 1)].map(entry),
    defaultWorkspaceId: own.workspaceId,
    expiresAt: connection.expiresAt,
    toolsListedAt: null,
    // A text's session carries who is texting, from the record this object keeps (`personTexting.js`), so Tex is told
    // without asking Convex.
    ...(connection.clientId === TEXTS_CLIENT_ID ? { texterIdentity: store.texting?.get()?.identity ?? null } : {}),
    // The person's feature flags (`personFlags.js`), read here so no request asks for them.
    flags: store.flags?.ids() ?? [],
  };
}
