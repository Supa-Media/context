/**
 * A seat run's bounded token (SUPA-254; Torvalds's review of #1796, 2026-12-24: "Waking Tex for another member's ask is
 * fine. Waking it with the person's full access is not."). An ask to an executive assistant position Tex holds for a
 * person wakes that person's Tex (`functions/noteMail.ts` `seatAsk`), and the run it starts answers words another member,
 * or another member's bot, wrote. So the run never gets the person's texting token: it gets one of its own, kept as a
 * `textsEarlierTokens` row with `seatRun` set, which resolves to a session that:
 *
 *  - reaches one workspace only, the shared workspace the asking thread is in: never the person's personal workspace,
 *    nor any other they belong to;
 *  - reads it at the `team` tier, whatever the person's role there (an owner is read as an editor), with no granted
 *    names: only what every member can already open, never a `private` note nor one shared with the person by name;
 *  - holds `context:read` and `context:write` at most, never `context:private`;
 *  - carries `seatRun`, which the gateway reads to refuse every tool but reading notes and the one answer in that thread
 *    (`apps/mcp/src/tools/seatRun.js`), and to refuse the token on every route but Tex's door and `/tex/mail-run`.
 *
 * The person's own texting grant is the parent: revoking it, pausing sign-ins by phone, or the person leaving either
 * workspace ends the token on its next call. It is never the grant's own token, so minting it leaves the person's own
 * texts exactly as they were (`keepTextsGrantForUser` patches that grant; this patches nothing).
 *
 * Registers no function. `resolveLiveGrant` never returns one of these (`earlierTextsToken` skips them), so no owner
 * clearance, share mint, storage binding or Tex page route accepts the token; only the session, the read clearance and
 * note mail resolve it, each through `resolveSeatRunGrant`. In fact everything that calls
 * `resolveGrantByAccessTokenHandler` resolves it, the built-in model and the storage binding included, and each gets
 * the same bounded session: one shared workspace at the team tier.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { TOKEN_HASH_PATTERN } from "../crypto";
import { phoneSignInPaused } from "../emailProof";
import { noteSharedOutside } from "./seatNoteShares";
import { getMembership } from "../workspaceAuth";
import { type BoundSecret, boundKey, type KeptBound, keptBound } from "../accessHandOff/boundMint";
import { recordAudit } from "../audit";
import { SCOPE_READ, SCOPE_WRITE } from "../consentScopes";
import { TEXTS_CLIENT_ID } from "../../textLinks";
import { type LiveGrant, validateLiveGrantRecord } from "./liveGrants";

/** How long a seat run's token lives: a texting token's life. */
export const SEAT_RUN_TOKEN_TTL_MS = 15 * 60 * 1000;
/** The most asks one seat run answers, and so the most a run row or a token carries. */
export const MAX_SEAT_ASKS = 20;
const MAX_AT = 40;
const MAX_FROM = 64;

/** The most follow-up runs one seat ask gets (Torvalds's review of #1796, cde43f98). */
export const MAX_SEAT_RETRIES = 2;

/** An ask's follow-up count, 0 when absent or malformed. */
export function seatAttempt(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? Math.min(value, MAX_SEAT_RETRIES + 1) : 0;
}

export interface SeatAsk {
  at: string;
  from: string;
}

/** What a seat run's session says about it: the one note and mailbox it answers on, and the asks it answers. */
export interface SeatRunInfo {
  workspaceId: Id<"workspaces">;
  path: string;
  mailboxId: string;
  asks: SeatAsk[];
  /** The seat's own person's handles (current and former), so only their line settles an ask. */
  person?: string[];
}

/** A run's ask as the control plane keeps it: the line, and the member whose line it is (their own, or their bot's). */
export interface SeatRunAsk extends SeatAsk {
  writer: Id<"users">;
  /** Follow-ups so far for this ask: a seat run retries an unanswered ask at most twice. */
  attempt?: number;
}

/** Whether `ask` is a well-formed line reference: an ISO time and a mail name, both short. */
export function isSeatAsk(ask: { at?: unknown; from?: unknown }): ask is SeatAsk {
  return (
    typeof ask.at === "string" &&
    ask.at.length > 0 &&
    ask.at.length <= MAX_AT &&
    Number.isFinite(Date.parse(ask.at)) &&
    typeof ask.from === "string" &&
    ask.from.length > 0 &&
    ask.from.length <= MAX_FROM &&
    ask.from.toLowerCase() !== "tex"
  );
}

/** The scopes a seat run holds: the grant's read and write, never private, never anything else. */
export function seatRunScopes(grantScopes: readonly string[]): string[] {
  return grantScopes.filter((scope) => scope === SCOPE_READ || scope === SCOPE_WRITE);
}

/** The role a seat run reads as: never owner, so the gateway reads the team tier (`visibilityTierForGrant`). */
export function seatRunRole(role: string): "editor" | "member" {
  return role === "owner" || role === "editor" ? "editor" : "member";
}

/**
 * The asks whose writer is a live member of the workspace right now (Torvalds: `ws_comment_people` only gains rows, so
 * the workspace object's word that a writer is a member is not enough). Read from the control plane's memberships.
 */
export async function liveSeatAsks(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  asks: ReadonlyArray<{ at: string; from: string; writer: string; attempt?: number }>,
): Promise<SeatRunAsk[]> {
  const out: SeatRunAsk[] = [];
  const live = new Map<string, Id<"users"> | null>();
  for (const ask of asks.slice(-MAX_SEAT_ASKS)) {
    if (!isSeatAsk(ask)) continue;
    if (!live.has(ask.writer)) {
      const userId = ctx.db.normalizeId("users", ask.writer);
      live.set(ask.writer, userId !== null && (await getMembership(ctx, workspaceId, userId)) !== null ? userId : null);
    }
    const writer = live.get(ask.writer);
    if (writer === null || writer === undefined) continue;
    if (out.some((each) => each.at === ask.at && each.from === ask.from)) continue;
    out.push({ at: ask.at, from: ask.from, writer, ...(seatAttempt(ask.attempt) > 0 ? { attempt: seatAttempt(ask.attempt) } : {}) });
  }
  return out;
}

/**
 * Mint a seat run's token for a claimed run, or null for every reason it may not run alike: the person paused sign-ins,
 * holds no live texting grant, is no longer a member of the workspace, the workspace is not a shared one, or no ask
 * is left whose writer is still a member. Writes one `textsEarlierTokens` row and nothing else, and answers the row the
 * person's object is to keep (`accessHandOff/boundMint.ts`).
 */
export async function mintSeatRunToken(
  ctx: MutationCtx,
  run: Doc<"texMailRuns">,
  token: BoundSecret,
): Promise<{ kept?: KeptBound } | null> {
  if (run.seat === undefined || !TOKEN_HASH_PATTERN.test(token.hashedAccessToken)) return null;
  if (await phoneSignInPaused(ctx, run.userId)) return null;
  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", run.ownerWorkspaceId).eq("userId", run.userId))
    .take(100);
  const texts = grants.find((grant) => grant.clientId === TEXTS_CLIENT_ID && grant.status === "active");
  if (texts === undefined) return null;
  const workspace = await ctx.db.get(run.workspaceId);
  if (workspace === null || workspace.kind !== "shared") return null;
  if ((await getMembership(ctx, run.workspaceId, run.userId)) === null) return null;
  // No seat run starts when the asking note is shared outside the workspace.
  try {
    if (await noteSharedOutside(ctx, run.workspaceId, run.path)) return null;
  } catch {
    return null;
  }
  const asks = await liveSeatAsks(ctx, run.workspaceId, run.seat.asks);
  if (asks.length === 0) return null;
  const ownerWorkspace = await ctx.db.get(run.ownerWorkspaceId);
  const person = ownerWorkspace === null ? [] : [ownerWorkspace.slug, ...(ownerWorkspace.formerSlugs ?? [])].map((name) => name.toLowerCase()).filter((name, i, all) => name !== "" && all.indexOf(name) === i);
  // The record that this person's Tex was woken to answer for them (Torvalds's review of #1796): who asked, on which
  // note. Names and a path, never a word of the mail.
  await recordAudit(ctx, {
    workspaceId: run.workspaceId,
    actorUserId: run.userId,
    action: "tex.seat_run.claimed",
    paths: [run.path],
    details: {
      askedBy: [...new Set(asks.map((ask) => ask.writer))].join(", ").slice(0, 400),
      asks: asks.length,
      mailboxId: run.mailboxId,
    },
  });
  const key = await boundKey(ctx, run.userId, token);
  const expiresAt = Date.now() + SEAT_RUN_TOKEN_TTL_MS;
  const seatRun = {
    workspaceId: run.workspaceId,
    path: run.path,
    mailboxId: run.mailboxId,
    asks: asks.map(({ at, from, writer, attempt }) => ({ at, from, writer, ...(attempt !== undefined ? { attempt } : {}) })),
    ...(person.length > 0 ? { person } : {}),
  };
  await ctx.db.insert("textsEarlierTokens", { grantId: texts._id, hashedAccessToken: key.hashedAccessToken, expiresAt, seatRun });
  return keptBound(key, { kind: "seat", grantId: texts._id, expiresAt, seat: seatRun });
}

export type SeatRunGrant = LiveGrant & { seatRun: SeatRunInfo; seatWorkspace: Doc<"workspaces">; seatRole: "editor" | "member" };

/**
 * A seat run's token, live only while its own time lasts, its parent texting grant passes every check
 * `validateLiveGrantRecord` makes (bar the parent token's own expiry, replaced by the seat token's), sign-ins by phone
 * are not paused, the thread's workspace is still a shared one, and the person is still a member of it.
 */
export async function resolveSeatRunGrant(ctx: QueryCtx, hashedAccessToken: string): Promise<SeatRunGrant | null> {
  if (!TOKEN_HASH_PATTERN.test(hashedAccessToken)) return null;
  const row = await ctx.db
    .query("textsEarlierTokens")
    .withIndex("by_access_token", (q) => q.eq("hashedAccessToken", hashedAccessToken))
    .first();
  if (row === null || row.seatRun === undefined || row.expiresAt <= Date.now()) return null;
  const parent = await ctx.db.get(row.grantId);
  if (parent === null || parent.clientId !== TEXTS_CLIENT_ID) return null;
  if (await phoneSignInPaused(ctx, parent.userId)) return null;
  const live = await validateLiveGrantRecord(ctx, { ...parent, accessTokenExpiresAt: row.expiresAt });
  if (live === null) return null;
  const workspace = await ctx.db.get(row.seatRun.workspaceId);
  if (workspace === null || workspace.kind !== "shared") return null;
  const membership = await getMembership(ctx, workspace._id, parent.userId);
  if (membership === null) return null;
  return { ...live, seatRun: { ...row.seatRun }, seatWorkspace: workspace, seatRole: seatRunRole(membership.role) };
}

/** The one workspace a seat run reaches, as a session's `workspaces` row: team tier, no granted names. */
export function seatRunWorkspaces(live: SeatRunGrant) {
  return [
    {
      workspaceId: live.seatWorkspace._id,
      slug: live.seatWorkspace.slug,
      role: live.seatRole,
      kind: "shared" as const,
      grantedNames: [] as string[],
    },
  ];
}
