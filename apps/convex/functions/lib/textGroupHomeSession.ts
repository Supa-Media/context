/**
 * A group chat's own short sign-in, reading its home and nothing else, for the judge that reads a group message before
 * any turn runs (Decide; Dev2, 2026-11-28: Tex's Worker reaches a chat's ledger on a sign-in, never by the chat's key
 * alone; `docs/decisions/texting-assistant/tex-service.md`, "A group chat's home sign-in").
 *
 * A turn's sign-in comes with the chat's whole lookup (who is here, their reach, shared mail and calendars) and is the
 * asker's; a guest's message has no asker to sign in. The judge reads every message, so it gets a sign-in of the
 * chat's own: minted on the pinned workspace for the chat's SPONSOR, as a home-only grant (`textGroupHomeOnly.ts`), with
 * `reachFor: "home"` and an empty reach, so it resolves to the home's row alone (`homeOnlyRows`). It is minted only for
 * a chat that already has a sponsor and a home and is not muted (`homeBinder`); it changes no row of the chat, names
 * nobody on its home and reads no participant list. One grant per chat, its token replaced on each mint, the last one
 * kept good to its own expiry (`keepEarlierToken`).
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { SCOPE_READ, SCOPE_WRITE } from "./consentScopes";
import { recordAudit } from "./audit";
import { ensureGroupClient } from "./textGroupClient";
import { heldBy, type ChatKey, type KeptChat } from "./accessHandOff/chatConnection";
import { keptChat } from "./accessHandOff/chatRows";
import { keepEarlierToken } from "./controlPlane/earlierTokens";
import { chatHomeOf } from "./textGroupHome";
import { homeBinder } from "./textGroupHomeOnly";
import { pinnedContextWorkspace } from "./pinnedContext";
import { personalWorkspaceOf } from "../textLinks";

const TEXTS_GROUP_CLIENT_ID = "context_texts_group";
const TEXTS_GROUP_CLIENT_NAME = "Tex (group chats)";

export interface HomeSessionArgs {
  groupKey: string;
  key: ChatKey;
  hashedRefreshToken: string;
  expiresAt: number;
}

/** `ready` when the grant was written; `none` for every way the chat has no home sign-in (unknown, muted, no home, no sponsor who may text). */
export async function openHomeSession(ctx: MutationCtx, args: HomeSessionArgs): Promise<{ status: "ready"; kept?: KeptChat } | { status: "none" }> {
  const chat: Doc<"textGroups"> | null = await ctx.db
    .query("textGroups")
    .withIndex("by_key", (q) => q.eq("groupKey", args.groupKey))
    .unique();
  if (chat === null || chat.sponsorId === undefined) return { status: "none" };
  // Not muted, a home in the pin, and the sponsor may still text (`homeBinder`), who must be the chat's own sponsor.
  const sponsor: Id<"users"> | null = await homeBinder(ctx, chat);
  if (sponsor === null || sponsor !== chat.sponsorId) return { status: "none" };
  const pinned = await pinnedContextWorkspace(ctx);
  const home = await chatHomeOf(ctx, chat._id);
  if (pinned === null || home === null || home.workspaceId !== pinned._id) return { status: "none" };
  const meterWorkspaceId = await personalWorkspaceOf(ctx, sponsor);
  if (meterWorkspaceId === null) return { status: "none" };
  await ensureGroupClient(ctx, TEXTS_GROUP_CLIENT_ID, TEXTS_GROUP_CLIENT_NAME);
  await heldBy(ctx, args.key, sponsor);
  const token = {
    // The judge's verdict is kept in the chat's ledger, a write; the home's row is what an editor may change.
    scopes: [SCOPE_READ, SCOPE_WRITE],
    texGroup: { groupId: chat._id, coViewerIds: [] as Id<"users">[], meterWorkspaceId, homeOnly: true as const, reachFor: "home" as const, reach: [] as Id<"workspaces">[], reachPeople: [] as Id<"users">[], reachGuests: [] as string[] },
    hashedAccessToken: args.key.hashedAccessToken,
    hashedRefreshToken: args.hashedRefreshToken,
    accessTokenExpiresAt: args.expiresAt,
  };
  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", pinned._id).eq("userId", sponsor))
    .collect();
  const reusable = grants.find(
    (grant) => grant.clientId === TEXTS_GROUP_CLIENT_ID && grant.status === "active" && grant.texGroup?.homeOnly === true && grant.texGroup.groupId === chat._id && grant.texGroup.reachFor === "home",
  );
  if (reusable === undefined) {
    await ctx.db.insert("oauthGrants", { workspaceId: pinned._id, userId: sponsor, clientId: TEXTS_GROUP_CLIENT_ID, ...token, status: "active", createdAt: Date.now() });
  } else {
    await keepEarlierToken(ctx, reusable);
    await ctx.db.patch(reusable._id, token);
  }
  await recordAudit(ctx, {
    workspaceId: pinned._id,
    actorUserId: sponsor,
    actorClientId: TEXTS_GROUP_CLIENT_ID,
    action: "texts.group.home_session.opened",
    paths: [home.folder],
    details: { scopes: token.scopes.join(" "), homeOnly: true, reachFor: "home" },
  });
  const kept = await keptChat(ctx, args.key, args.expiresAt);
  return { status: "ready", ...(kept === undefined ? {} : { kept }) };
}
