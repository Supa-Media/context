/**
 * `POST /gateway/grant-reader` — `{ accessToken, workspaceId }` → `{ reader: { userId, emails, blocks, blocked,
 * reviewer, workspace } | null }`: the
 * person a session's own access token belongs to, as the workspace object judging their grant needs them
 * (`functions/grantReader.ts`), and whether the workspace asked about exists. `null` for a token that resolves no live
 * grant; a body with no token or no workspace id is a 400.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { badRequest, json, stringField } from "../gatewayAuth";

export async function gatewayGrantReaderHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const workspaceId = stringField(body, "workspaceId");
  if (accessToken === null || workspaceId === null || workspaceId.length > 64) return badRequest();
  const reader = await ctx.runQuery(internal.functions.grantReader.readerOf, { hashedAccessToken: await hashToken(accessToken), workspaceId });
  return json({ reader });
}
