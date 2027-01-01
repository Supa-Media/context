/**
 * What Convex says of an access token, asked the way its own routes ask (`controlPlane.resolveGrantByAccessToken`): who
 * it is, and of every workspace there is, the ones it reaches. Nobody signs in by this (their person's object answers
 * that); Convex's routes that act for a token read it, and these tests hold what they read.
 */
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { hashToken } from "../functions/lib/crypto";
import type { TestConvex } from "./fixtures.helpers";

/** Every workspace, as the people of this test joined them: the oldest membership first. */
async function everyWorkspace(t: TestConvex): Promise<(Id<"workspaces"> | null)[]> {
  return await t.run(async (ctx) => {
    const joined = (await ctx.db.query("workspaceMembers").collect()).sort((a, b) => a.joinedAt - b.joinedAt || (a.workspaceId < b.workspaceId ? -1 : 1));
    return [null, ...new Set([...joined.map((row) => row.workspaceId), ...(await ctx.db.query("workspaces").collect()).map((row) => row._id)])];
  });
}

/** The session Convex's routes read for a token by its hash, or null for one they refuse. */
export async function sessionOfHash(t: TestConvex, hashedAccessToken: string) {
  return await t.query(internal.functions.controlPlane.resolveGrantByAccessToken, { hashedAccessToken, places: await everyWorkspace(t) });
}

/** The same for the token itself, as a response: `{ session }`, its own workspace named `defaultWorkspaceId`. */
export async function sessionSaid(t: TestConvex, { accessToken }: { accessToken: string }): Promise<Response> {
  const session = accessToken === "" ? null : await sessionOfHash(t, await hashToken(accessToken));
  if (session === null) return Response.json({ session: null });
  const { workspaceId, slug: _slug, role: _role, kind: _kind, ...rest } = session;
  return Response.json({ session: { ...rest, defaultWorkspaceId: workspaceId } });
}
