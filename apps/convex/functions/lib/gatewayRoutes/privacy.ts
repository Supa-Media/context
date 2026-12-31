/**
 * `POST /gateway/privacy`: the gateway's half of the access rows. The gateway's store writes one row's access
 * through `apps/mcp/src/store/privacyAuthority.js`, and each of that store's calls to the control plane arrives
 * here (`setAccess`, `addGrantees`, `opening`, and `resolveHandles` for the gateway's handle cache). There is no `privacy.md` to write.
 *
 * Both proofs, as `/gateway/binding`: the gateway secret (the factory) and the
 * person's access token. The workspace is the grant's, compared with the one
 * the gateway names and used only after it matches, so no request can change
 * the access of a workspace its token does not reach.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, stringField } from "../gatewayAuth";
import { openingFor } from "../nodes/opening";
import { addGranteesOp, setAccessOp } from "./privacySetAccess";

/** The grant scope that may change a workspace's notes, and so its access. */
const SCOPE_WRITE = "context:write";
/** The one an owner's connection needs to act as an owner (`moves.ts`). */
const SCOPE_PRIVATE = "context:private";

const isPath = (value: unknown): value is string => typeof value === "string" && value !== "" && value.length <= 4_096;

/** One thing moved, as the route takes it. */
function isItem(value: unknown): value is { from: string; to?: string } {
  const item = value as { from?: unknown; to?: unknown } | null;
  return typeof item === "object" && item !== null && isPath(item.from) && (item.to === undefined || isPath(item.to));
}

export async function gatewayPrivacyHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const refused = () => json({ ok: false });
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  const op = stringField(body, "op");
  if (accessToken === null || expected === null || op === null) return refused();
  // The id the gateway named is compared, never looked up: it must be the one the proof reaches.
  let reached: string | undefined;
  let actor: { userId: Id<"users">; role: "owner" | "editor" } | undefined;
  /** An owner's connection that may not act as one. Only `opening` takes it, so it stays out of `actor`. */
  let asEditor = true;
  if (accessToken !== null) {
    const session = await ctx.runQuery(internal.functions.controlPlane.resolveGrantByAccessToken, {
      hashedAccessToken: await hashToken(accessToken),
      places: [expected],
    });
    const entry = session?.workspaces.find((workspace) => workspace.workspaceId === expected);
    // Only a grant that may write the workspace ever writes its `privacy.md`
    // (a move carries its exceptions): the gateway decides which rules, and
    // this refuses everyone else, so a gateway bug is never a member
    // rewriting who sees what.
    const writes = entry !== undefined && (entry.role === "owner" || entry.role === "editor") &&
      (session?.scopes ?? []).includes(SCOPE_WRITE);
    reached = writes ? entry.workspaceId : undefined;
    if (writes && session) {
      actor = { userId: session.actorUserId, role: entry.role as "owner" | "editor" };
      asEditor = !session.scopes.includes(SCOPE_PRIVATE);
    }
  }
  if (reached === undefined) return refused();
  const workspaceId = reached as Id<"workspaces">;

  if (op === "setAccess") {
    // A tier or list set on one row. Only meaningful once the rows are the truth; `nodesAccess.setAccess` says so.
    if (actor === undefined) return refused();
    return await setAccessOp(ctx, body, workspaceId, actor);
  }
  if (op === "resolveHandles") {
    // Names to accounts or this workspace's groups, for the gateway's handle cache; read only. An owner is
    // answered for anyone, as the list writes they are for (`gatewayHandles.ts`); an editor only for this workspace's
    // own members, for the people they put in a group chat (`tools/notes/mailGroupMembers.js`).
    if (actor === undefined) return refused();
    const names = (value: unknown) => (Array.isArray(value) ? value.filter((name): name is string => typeof name === "string" && name.length <= 320) : []);
    const [handles, users] = [names(body.handles), names(body.users)];
    if (handles.length + users.length === 0 || handles.length + users.length > 100) return refused();
    const resolved = await ctx.runQuery(internal.functions.gatewayHandles.resolve, { workspaceId, handles, ...(users.length === 0 ? {} : { users }), membersOnly: actor.role !== "owner" });
    return json({ ok: true, resolved });
  }
  if (op === "opening") {
    // Who a move or an archive would newly open something to, so an AI client's person is told first; read only.
    if (actor === undefined) return refused();
    const { action } = body;
    if (action !== "move" && action !== "archive") return refused();
    if (!Array.isArray(body.items) || !body.items.every(isItem)) return refused();
    const items = body.items.map(({ from, to }) => ({ from, ...(to === undefined ? {} : { to }) }));
    const opening = await openingFor(ctx, { workspaceId, userId: actor.userId, action, items, asEditor });
    // The marks for the app's Undo and its second look stay with the app.
    return json({ ok: true, opening: opening === null ? null : { readers: opening.readers, ...(opening.refused === undefined ? {} : { refused: opening.refused }) } });
  }
  if (op === "addGrantees") {
    // People named on one row by an AI client, after the person's yes. The rows decide; owner only.
    if (actor === undefined) return refused();
    return await addGranteesOp(ctx, body, workspaceId, actor);
  }
  return refused();
}
