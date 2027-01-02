/**
 * `POST /gateway/access/mirror` — `{ workspaceId, change }` → `{ applied }`, behind the gateway's secret only
 * (`gatewayRoute`). The caller is a workspace object (or a person's) that has just taken an access write; this writes
 * Convex behind it (`functions/accessMirror.ts`). A change this refuses answers 409 with its fixed code, so the
 * object's call throws and the change is not reported done; a body that is not a change answers 400.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { badRequest, json } from "../gatewayAuth";
import { currentCover } from "../shares/coverPicture";
import { consoleWorkspaceClient } from "../workspaceObjects/door";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const OPS = new Set(["remove_member", "set_role", "revoke_invite", "revoke_connection", "rotate_connection", "share_link"]);

/**
 * A page's first link shows the cover the page already has, whose picture is found by the note's id. Only the page's
 * object keeps what its links show, so it is told; without it the card stays the title card until the next cover.
 */
async function coverForNewLink(ctx: ActionCtx, workspaceId: Id<"workspaces">, { did, entryId, path }: Record<string, unknown>): Promise<void> {
  if (did !== "made" || typeof entryId !== "string" || typeof path !== "string" || !/\.page\.md$/i.test(path)) return;
  try {
    const leaf = await currentCover(ctx, workspaceId, entryId);
    if (leaf !== null) await consoleWorkspaceClient(ctx, workspaceId, { caller: "linkCover", timeoutMs: 2_000 })?.shareLinks.cover({ noteId: entryId, leaf });
  } catch {
    // The link stands either way.
  }
}

export async function gatewayAccessMirrorHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const workspaceId = body.workspaceId;
  const change = body.change as Record<string, unknown> | null | undefined;
  if (typeof workspaceId !== "string" || !ID.test(workspaceId)) return badRequest();
  if (change === null || typeof change !== "object" || !OPS.has(String(change.op))) return badRequest();
  let answer: { applied: boolean; refused?: string };
  try {
    answer = await ctx.runMutation(internal.functions.accessMirror.apply, {
      workspaceId: workspaceId as Id<"workspaces">,
      change: change as never,
    });
  } catch {
    // A shape the validator refused, or an id of the wrong table: nothing was written.
    return badRequest();
  }
  if (change.op === "share_link") await coverForNewLink(ctx, workspaceId as Id<"workspaces">, change);
  return answer.refused === undefined ? json({ applied: answer.applied }) : json({ applied: false, refused: answer.refused }, 409);
}
