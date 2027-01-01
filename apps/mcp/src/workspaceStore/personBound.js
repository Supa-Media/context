/**
 * Tokens bounded to one piece of work, kept in the object of the person they act for
 * (`docs/decisions/identity-and-access/access-in-objects.md`, "A bounded token"):
 *
 *  - `seat`: a run answering an ask in one shared workspace's note mail (`tools/seatRun.js`). It reaches that one
 *    workspace, below owner, with no names, to read and write at most.
 *  - `run`: one part of a job on a computer (`tools/machineRun.js`), acting as the person's own texts do.
 *  - `helper`: a bot's helper (`http/botHelperClaim.js`), acting as the bot's own connection does.
 *
 * The control plane decides who gets one and hands over the token's hash with what it is for. What it reaches is never
 * part of that: the session is worked out at every call from the workspaces this object holds and from the texting
 * record or the connection it stands on, so somebody who left a workspace, paused texting or removed the bot has ended it.
 *
 * In a table of its own, so nothing that lists, copies, refreshes or compares a person's connections ever meets one.
 */

import { normalizeSession } from "../sessionPayload.js";
import { AccessRowRefused, TOKEN_HASH } from "./access.js";
import { TEXTS_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";

export const BOUND_OPS = Object.freeze({
  /** `{row}` → `{kept}`: `false` once that token was ended. */
  KEEP: "person.bound.keep",
});

/** A bounded token's id where a connection is ended by its grant (`person.connections.revoke`): this and its hash. */
export const BOUND_PREFIX = "bound_";

const SCHEMA = [`CREATE TABLE IF NOT EXISTS bound_tokens (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, row TEXT)`];

const MINUTE = 60 * 1000;
/** The longest each lives, with a minute for two clocks that differ (`seatRunGrants.ts`, `texMachineRules.ts`, `botHelpers.ts`). */
const MAX_MS = Object.freeze({ seat: 16 * MINUTE, run: 31 * MINUTE, helper: 24 * 60 * MINUTE + MINUTE });
/** More than one person's bots and jobs ever hold at once: a bot's connection has 100 helpers at most. */
const MAX_HELD = 1000;
const MAX_ROW_BYTES = 32 * 1024;
/** The row that remembers when the person's texts last ended, for as long as a token standing on them could live. */
const TEXTS_ENDED = "texts";
const RUN_CLIENT_ID = "context_tex_machine_run";
const SEAT_SCOPES = new Set(["context:read", "context:write"]);

/** A bot's own connection: an AI client's or a managed bot's run, never the app's, a text's or a scheduled turn's. */
const startsHelpers = (clientId) => !clientId.startsWith("context_") || clientId.startsWith("context_bot_runner_");

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const refuse = (why) => {
  throw new AccessRowRefused(why);
};

/** One token's row as it is kept, or refused: read by the rules a session is, over the least a person can reach. */
export function checkBoundRow(row, now = Date.now()) {
  if (!plain(row) || !Object.hasOwn(MAX_MS, row.kind)) refuse("not a bounded token");
  const { kind, tokenHash, grantId, expiresAt, at } = row;
  if (typeof tokenHash !== "string" || !TOKEN_HASH.test(tokenHash)) refuse("a bounded token is kept by its hash");
  if (typeof grantId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(grantId)) refuse("a bounded token names the grant it stands on");
  if (!Number.isSafeInteger(expiresAt) || expiresAt > now + MAX_MS[kind]) refuse("a bounded token ends with its work");
  if (!Number.isSafeInteger(at) || at > now + MINUTE) refuse("a bounded token says when it was made");
  const checked = { kind, tokenHash, grantId, expiresAt, at };
  if (kind === "run") return checked;
  const workspaceId = row[kind]?.workspaceId;
  const probe = {
    grantId,
    clientId: kind === "seat" ? TEXTS_CLIENT_ID : "a-bot",
    actorUserId: "reader",
    scopes: ["context:read"],
    workspaces: [{ workspaceId, slug: null, role: "member", kind: "shared" }],
    defaultWorkspaceId: workspaceId,
  };
  let read;
  try {
    read = normalizeSession({ ...probe, [kind === "seat" ? "seatRun" : "helper"]: row[kind] });
  } catch {
    refuse("not a bounded token's work");
  }
  const work = kind === "seat" ? read.seatRun : read.helper;
  if (work === undefined) refuse("a bounded token says what it is for");
  const kept = { ...checked, [kind]: work };
  if (new TextEncoder().encode(JSON.stringify(kept)).length > MAX_ROW_BYTES) refuse("too much for one token");
  return kept;
}

export function personBound(sql) {
  for (const statement of SCHEMA) sql.exec(statement);
  const rowOf = (tokenHash) => all(sql.exec(`SELECT row, expires_at FROM bound_tokens WHERE token_hash = ?`, tokenHash))[0];
  // full-scan-ok: one person's few tokens, MAX_HELD at most and gone with their time
  const sweep = (now) => sql.exec(`DELETE FROM bound_tokens WHERE expires_at <= ?`, now);

  return {
    keep(row, now = Date.now()) {
      const checked = checkBoundRow(row, now);
      sweep(now);
      // full-scan-ok: one person's few tokens, MAX_HELD at most and gone with their time
      if (Number(all(sql.exec(`SELECT COUNT(*) AS n FROM bound_tokens WHERE row IS NOT NULL`))[0]?.n ?? 0) >= MAX_HELD) refuse("too many bounded tokens at once");
      // Made before the person's texts ended and landing after: it stands on what is gone.
      if (checked.kind !== "helper" && Number(rowOf(TEXTS_ENDED)?.expires_at ?? 0) - MAX_MS.run >= checked.at) return { kept: false };
      // Never over one already here: a token ended while its own keep was still on the way stays ended.
      sql.exec(`INSERT INTO bound_tokens (token_hash, expires_at, row) VALUES (?, ?, ?) ON CONFLICT(token_hash) DO NOTHING`, checked.tokenHash, checked.expiresAt, JSON.stringify(checked));
      return { kept: typeof rowOf(checked.tokenHash)?.row === "string" };
    },
    /** `id` is `BOUND_PREFIX` and the hash. Ended whether or not it was held: one still on its way is refused when it lands. */
    end(id, now = Date.now()) {
      const tokenHash = id.slice(BOUND_PREFIX.length);
      if (!TOKEN_HASH.test(tokenHash)) refuse("an end names its token's hash");
      sql.exec(
        `INSERT INTO bound_tokens (token_hash, expires_at, row) VALUES (?, ?, NULL) ON CONFLICT(token_hash) DO UPDATE SET row = NULL`,
        tokenHash, now + MAX_MS.helper,
      );
      return { revoked: true };
    },
    /** Texting was paused, a phone unlinked or the account goes: every token standing on the person's texts ends with them. */
    endTexts(now = Date.now()) {
      sql.exec(
        `INSERT INTO bound_tokens (token_hash, expires_at, row) VALUES (?, ?, NULL) ON CONFLICT(token_hash) DO UPDATE SET expires_at = excluded.expires_at`,
        TEXTS_ENDED, now + MAX_MS.run,
      );
      // full-scan-ok: one person's few tokens, MAX_HELD at most and gone with their time
      for (const { token_hash: tokenHash, row } of all(sql.exec(`SELECT token_hash, row FROM bound_tokens WHERE row IS NOT NULL`))) {
        if (JSON.parse(row).kind !== "helper") sql.exec(`UPDATE bound_tokens SET row = NULL WHERE token_hash = ?`, tokenHash);
      }
    },
    held(tokenHash, now = Date.now()) {
      if (typeof tokenHash !== "string" || !TOKEN_HASH.test(tokenHash)) return null;
      const held = rowOf(tokenHash);
      return typeof held?.row === "string" && Number(held.expires_at) > now ? JSON.parse(held.row) : null;
    },
  };
}

/**
 * The session a bounded token answers, or null. `sessionOf(connection)` is the person's session for a live connection
 * (`personRows.js`), from the workspaces this object holds now.
 */
export function boundSessionFor(store, tokenHash, actorUserId, now, sessionOf) {
  const row = store.bound?.held(tokenHash, now) ?? null;
  if (row === null) return null;
  const { kind, grantId, expiresAt } = row;
  if (kind === "helper") {
    const bot = store.connection(grantId);
    if (bot === null || bot.status !== "active" || !startsHelpers(bot.clientId)) return null;
    // Its bot's own sign-in may run out and be renewed while the helper works: only the helper's time bounds it.
    const session = sessionOf({ ...bot, expiresAt });
    if (session === null) return null;
    const { clientDesktopShell, ...acting } = session;
    return { ...acting, clientName: `${row.helper.name} via ${row.helper.botName}`, helper: row.helper };
  }
  const texting = store.texting?.get() ?? null;
  if (texting === null || texting.paused || texting.scopes.length === 0) return null;
  const reach = store.live("reach").filter((held) => held.workspaceId !== undefined && !held.pinned);
  const own = reach.find((held) => held.kind === "personal" && held.role === "owner");
  if (own === undefined) return null;
  if (kind === "run") {
    const session = sessionOf({ grantId, clientId: TEXTS_CLIENT_ID, clientName: "Tex on your computer", workspaceId: own.workspaceId, scopes: texting.scopes, expiresAt });
    if (session === null) return null;
    const { texterIdentity, ...acting } = session;
    return { ...acting, clientId: RUN_CLIENT_ID };
  }
  const asked = reach.find((held) => held.workspaceId === row.seat.workspaceId && held.kind === "shared");
  const scopes = texting.scopes.filter((scope) => SEAT_SCOPES.has(scope));
  if (asked === undefined || scopes.length === 0) return null;
  return {
    grantId,
    clientId: TEXTS_CLIENT_ID,
    clientName: "Texts",
    actorUserId,
    scopes,
    workspaces: [{
      workspaceId: asked.workspaceId,
      slug: asked.slug,
      // Never as an owner, whose private notes the run must not read.
      role: asked.role === "member" ? "member" : "editor",
      kind: "shared",
      ...(asked.hosting === "local" ? { hosting: "local" } : {}),
    }],
    defaultWorkspaceId: asked.workspaceId,
    expiresAt,
    toolsListedAt: null,
    seatRun: row.seat,
    flags: store.flags?.ids() ?? [],
  };
}
