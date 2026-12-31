/**
 * What a group chat's connection carries, as its person's object keeps it (`chatConnection.ts`): read off the session the
 * token resolves to here. Apart from `chatConnection.ts`, which the modules that session is made by import.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { TEXTS_GROUP_CLIENT_ID } from "../../../../mcp/src/workspaceStore/chatConnection.js";
import { resolveGrantByAccessTokenHandler } from "../controlPlane/session";
import { labChatHomeFor, stagingChatHomeFor } from "../stagingChat";
import { getMembership } from "../workspaceAuth";
import { chatGrants, type ChatKey, type KeptChat } from "./chatConnection";
import { chatConnectionId, chatTokensOf } from "./chatTokens";
import { personHome } from "./heldGrants";

type Row = Record<string, unknown>;

/** The connection of the token just minted, for the action to give its object; undefined where Convex answers it. */
export async function keptChat(ctx: QueryCtx, key: ChatKey, expiresAt: number): Promise<KeptChat | undefined> {
  if (key.personal === null) return undefined;
  const row = await chatRow(ctx, key.hashedAccessToken, expiresAt);
  return row === null ? undefined : { personal: key.personal, row };
}

/** A chat's token as its object keeps it: the session it resolves to now, or null when it resolves to none. */
export async function chatRow(ctx: QueryCtx, tokenHash: string, expiresAt: number): Promise<Row | null> {
  const session = await resolveGrantByAccessTokenHandler(ctx, { hashedAccessToken: tokenHash });
  const grant = session === null ? null : await ctx.db.get(session.grantId);
  if (session === null || session.texChatId === undefined || grant?.texGroup === undefined || session.clientId !== TEXTS_GROUP_CLIENT_ID) return null;
  const chat = grant.texGroup;
  // Whoever the grant reads for (`textGroupReach.ts` `liveReach`, `liveGrants.ts` `groupStillShares`).
  const readFor = [...new Set([grant.userId, ...(chat.homeOnly === true ? chat.reachPeople ?? [] : chat.coViewerIds)])];
  const workspaces: Row[] = [];
  for (const row of session.workspaces) {
    if (row.kind !== "shared" || row.homeOnly === true || row.setupOnly === true || row.people !== undefined) {
      workspaces.push(row);
      continue;
    }
    const readers: { userId: Id<"users">; role: string }[] = [];
    for (const userId of readFor) {
      const membership = await getMembership(ctx, row.workspaceId, userId);
      if (membership === null) return null;
      readers.push({ userId, role: membership.role });
    }
    workspaces.push({ ...row, readers });
  }
  // A chat whose home is gone reads nothing, and an object keeps no connection that reaches nothing.
  if (workspaces.length === 0) return null;
  const stagingChat = await stagingChatHomeFor(ctx, session.texChatId, grant.userId);
  const labChat = await labChatHomeFor(ctx, grant._id, session.texChatId, grant.userId);
  return {
    grantId: chatConnectionId(tokenHash),
    clientId: grant.clientId,
    clientName: session.clientName,
    workspaceId: String(grant.workspaceId),
    scopes: [...grant.scopes],
    tokenHash,
    refreshHash: grant.hashedRefreshToken,
    expiresAt,
    status: "active",
    createdAt: grant.createdAt,
    at: Date.now(),
    chat: {
      grantId: String(grant._id),
      key: session.texChatId,
      workspaces,
      ...(session.texTaggerId === undefined ? {} : { taggerId: session.texTaggerId, ...(session.texTaggerStaff === true ? { taggerStaff: true } : {}) }),
      ...(stagingChat === null ? {} : { stagingChat }),
      ...(labChat === null ? {} : { labChat }),
    },
  };
}

/** One token of a chat still in time, and whose object keeps its connection. */
export interface ChatToken {
  personal: Id<"workspaces">;
  hash: string;
  expiresAt: number;
}

/** The tokens a telling is about, only those an object keeps. Each is read on its own (`chatRow`): one is a few hundred reads. */
export async function chatHeld(ctx: QueryCtx, job: Doc<"accessTakeAways">): Promise<ChatToken[]> {
  const held: ChatToken[] = [];
  const take = async (grant: Doc<"oauthGrants"> | null) => {
    if (grant === null || grant.texGroup?.groupId !== job.chatId) return;
    const home = await personHome(ctx, grant.userId);
    if (home === null || home.access !== "object") return;
    for (const token of await chatTokensOf(ctx, grant)) held.push({ personal: home.personalWorkspaceId, ...token });
  };
  if (job.grantId !== undefined) await take(await ctx.db.get(job.grantId));
  else for await (const grant of chatGrants(ctx)) await take(grant);
  return held;
}
