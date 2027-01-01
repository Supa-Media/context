/**
 * `POST /gateway/tree/facts` with `ask: "names", count: true`: how many notes the workspace holds, for the free plan's
 * cap (`apps/mcp/src/store/noteCap.js`), from the rows (`servedCount.ts`) rather than a walk of the bucket. Which names
 * are taken is the workspace object's answer alone (`apps/mcp/src/workspaceStore/namesTaken.js`).
 *
 * **The count is unfiltered**: it counts every note, those this grant may not see included. So only a grant that may
 * write here may ask: the person's token must reach the workspace as `owner` or `editor`, with `context:write`, the
 * rule every gateway write is held to. Every refusal is `{ served: false }`.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { stringField } from "../gatewayAuth";
import { servedNoteCount } from "./servedCount";

const NOT_SERVED = { served: false } as const;
const SCOPE_WRITE = "context:write";

export type GatewayCountAnswer = { served: true; notes: number } | { served: false };

/** The answer to `ask: "names"` (`gatewayFacts.ts` routes it here). */
export async function noteCountFor(ctx: ActionCtx, body: Record<string, unknown>): Promise<GatewayCountAnswer> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  if (accessToken === null || expected === null || body.count !== true) return NOT_SERVED;
  try {
    const workspaceId = await writableWorkspace(ctx, accessToken, expected);
    if (workspaceId === null) return NOT_SERVED;
    const counted = await servedNoteCount(ctx, workspaceId);
    return counted === null ? NOT_SERVED : { served: true, notes: counted.notes };
  } catch {
    return NOT_SERVED;
  }
}

/** The workspace this token may write, chosen from its grant's own set, or null (`gatewayRoutes/pageCover.ts` asks it too). */
export async function writableWorkspace(ctx: ActionCtx, accessToken: string, expected: string): Promise<Id<"workspaces"> | null> {
  const session = await ctx.runQuery(internal.functions.controlPlane.resolveGrantByAccessToken, {
    hashedAccessToken: await hashToken(accessToken),
    places: [expected],
  });
  if (session === null || !session.scopes.includes(SCOPE_WRITE)) return null;
  const entry = session.workspaces.find((workspace) => workspace.workspaceId === expected);
  if (entry === undefined || (entry.role !== "owner" && entry.role !== "editor")) return null;
  return entry.workspaceId as Id<"workspaces">;
}
