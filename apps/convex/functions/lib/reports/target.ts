/**
 * What a report or a block is about, resolved on the server for the caller.
 *
 * The client names a target by what it holds — a share's token, an
 * invitation's token, a workspace and a note path, a public page's address —
 * and this turns it into ids, **only** through the checks that already decide
 * whether that caller can reach it:
 *
 *  - a share: `shareStillStands`, the one predicate every share channel uses;
 *  - a grant (a note or folder shared with the caller by name, from a
 *    workspace they are not in): only as the workspace objects just said the
 *    caller holds it (`reports.ts` `grantReported`), since this runs in a
 *    mutation, which cannot ask them;
 *  - an invitation: `invitationForCaller`, the one `acceptInvitation` uses;
 *  - a workspace note: the caller's own membership;
 *  - a public page: a share link through `shareStillStands`, or by the
 *    workspace its token names, or a website by
 *    the handle in its address, which is public by construction.
 *
 * Anything that fails resolves to `{ resolved: false, ids: {} }`. The caller is
 * never told which: `functions/reports.ts` answers every report with the same
 * receipt, so a guessed token, another tenant's workspace id and a real target
 * are one answer. What leaves here is ids — never a note's text, title or path,
 * never a token.
 */

import { v, type Infer } from "convex/values";
import type { QueryCtx } from "../../../_generated/server";
import type { Id } from "../../../_generated/dataModel";
import { invitationForCaller } from "../invitations/forCaller";
import { findName } from "../nameClaims";
import { asListed } from "../shares/recipients";
import { shareStillStands } from "../shares/standing";
import { parseShareToken } from "../../../../mcp/src/workspaceStore/shareTokens.js";
import { getMembership } from "../workspaceAuth";

/**
 * Strings, not `v.id`, on purpose: a malformed id would otherwise fail the
 * argument validator with an error a well-formed one does not, and the
 * difference would be an answer.
 */
export const reportTargetValidator = v.union(
  v.object({ kind: v.literal("share"), token: v.string() }),
  v.object({ kind: v.literal("grant"), workspaceId: v.string(), noteId: v.string() }),
  v.object({ kind: v.literal("invitation"), token: v.string() }),
  v.object({ kind: v.literal("workspace_note"), workspaceId: v.string(), path: v.string() }),
  v.object({
    kind: v.literal("public_page"),
    /** A share link's token (`/s/<token>`). */
    token: v.optional(v.string()),
    /** A website's or short link's handle, without the `@`. */
    handle: v.optional(v.string()),
    /** The page's route on that site: `/`, `/about`. */
    path: v.optional(v.string()),
  }),
);
export type ReportTarget = Infer<typeof reportTargetValidator>;

/** A grant the reporter holds, as the workspace objects answered, and who gave it when that is known. */
export const heldGrantValidator = v.object({ workspaceId: v.id("workspaces"), noteId: v.string(), sharedBy: v.optional(v.id("users")) });
export type HeldGrant = Infer<typeof heldGrantValidator>;

export interface ResolvedTarget {
  resolved: boolean;
  /** What is forwarded with a report: ids only. */
  ids: Record<string, string>;
  /** Who put it in front of the caller, for "and block them"; share, grant and invitation only. */
  personId: Id<"users"> | null;
}

const UNRESOLVED: ResolvedTarget = { resolved: false, ids: {}, personId: null };

const MAX_TOKEN = 200;
const HANDLE = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** A website route: rooted, plain characters, short. Anything else is dropped, not echoed. */
const SITE_PATH = /^\/[A-Za-z0-9/_.-]{0,199}$/;

export async function resolveReportTarget(
  ctx: QueryCtx,
  userId: Id<"users">,
  target: ReportTarget,
  held?: HeldGrant,
): Promise<ResolvedTarget> {
  const now = Date.now();
  switch (target.kind) {
    case "share": {
      const share = await shareByToken(ctx, target.token);
      if (share === null) return UNRESOLVED;
      // Named shares only: @shared lists nothing else, and a person reached
      // the reporter only if the share was addressed to them.
      if (share.recipientKind !== "name" && share.recipientKind !== "email") return UNRESOLVED;
      if ((await shareStillStands(ctx, share, userId, now)) === null) return UNRESOLVED;
      return {
        resolved: true,
        ids: { shareId: share._id, workspaceId: share.workspaceId, personId: share.createdBy },
        personId: share.createdBy,
      };
    }
    case "grant":
      if (held === undefined) return UNRESOLVED;
      return {
        resolved: true,
        ids: { workspaceId: held.workspaceId, noteId: held.noteId, ...(held.sharedBy === undefined ? {} : { personId: held.sharedBy }) },
        personId: held.sharedBy ?? null,
      };
    case "invitation": {
      if (target.token.length > MAX_TOKEN) return UNRESOLVED;
      const invitation = await invitationForCaller(ctx, target.token, userId, now);
      if (invitation === null) return UNRESOLVED;
      return {
        resolved: true,
        ids: {
          invitationId: invitation._id,
          workspaceId: invitation.workspaceId,
          personId: invitation.invitedBy,
        },
        personId: invitation.invitedBy,
      };
    }
    case "workspace_note": {
      const workspaceId = ctx.db.normalizeId("workspaces", target.workspaceId);
      if (workspaceId === null) return UNRESOLVED;
      if ((await getMembership(ctx, workspaceId, userId)) === null) return UNRESOLVED;
      // Never the path: a name is the owner's words.
      return { resolved: true, ids: { workspaceId }, personId: null };
    }
    case "public_page": {
      if (target.token !== undefined) {
        const made = parseShareToken(target.token) as { format: string; workspaceId?: string } | null;
        if (made?.format === "object") {
          // Made by the workspace's object, which a mutation can't ask: the id is a place to look, and public in the address.
          const workspaceId = ctx.db.normalizeId("workspaces", made.workspaceId ?? "");
          return workspaceId === null || (await ctx.db.get(workspaceId)) === null ? UNRESOLVED : { resolved: true, ids: { workspaceId }, personId: null };
        }
        const share = await shareByToken(ctx, target.token);
        if (share === null) return UNRESOLVED;
        if ((await shareStillStands(ctx, share, userId, now)) === null) return UNRESOLVED;
        return { resolved: true, ids: { shareId: share._id, workspaceId: share.workspaceId }, personId: null };
      }
      const handle = target.handle?.toLowerCase();
      if (handle === undefined || !HANDLE.test(handle)) return UNRESOLVED;
      const claim = await findName(ctx, handle);
      if (claim === null || claim.workspaceId === undefined) return UNRESOLVED;
      const ids: Record<string, string> = { workspaceId: claim.workspaceId };
      // A website's route is its public address, which the reader is looking at.
      if (target.path !== undefined && SITE_PATH.test(target.path)) ids.sitePath = target.path;
      return { resolved: true, ids, personId: null };
    }
  }
}

async function shareByToken(ctx: QueryCtx, token: string) {
  if (token.length === 0 || token.length > MAX_TOKEN) return null;
  const row = await ctx.db
    .query("noteShares")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique();
  return row === null ? null : asListed(row);
}
