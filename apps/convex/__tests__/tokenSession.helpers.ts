/**
 * What Convex says of an access token, asked the way its own routes ask (`controlPlane.resolveGrantByAccessToken`): who
 * it is, and of every workspace there is, the ones it reaches. Nobody signs in by this (their person's object answers
 * that); Convex's routes that act for a token read it, and these tests hold what they read.
 */
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import { createGrantHandler } from "../functions/lib/grants/create";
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

/** The live grant this refresh hash belongs to, or null: asked as an access token is, which the grant is given here (and its client, registered). */
export async function grantOfRefresh(t: TestConvex, hashedRefreshToken: string) {
  const hashedAccessToken = await hashToken(`access of ${hashedRefreshToken}`);
  const held = await t.run(async (ctx) => {
    const grant = await ctx.db.query("oauthGrants").withIndex("by_refresh_token", (q) => q.eq("hashedRefreshToken", hashedRefreshToken)).unique();
    if (grant === null) return false;
    await ctx.db.patch(grant._id, { hashedAccessToken, accessTokenExpiresAt: Date.now() + 60_000 });
    const { clientId } = grant;
    const client = await ctx.db.query("oauthClients").withIndex("by_clientId", (q) => q.eq("clientId", clientId)).unique();
    if (client === null) await ctx.db.insert("oauthClients", { clientId, clientName: clientId, redirectUris: [], hashedClientSecret: null, createdAt: Date.now() });
    return true;
  });
  const session = held ? await sessionOfHash(t, hashedAccessToken) : null;
  return session === null ? null : { ...session, userId: session.actorUserId };
}

/** A grant's row, made as the mutations that write one make it. */
export const createGrant = (t: TestConvex, args: Parameters<typeof createGrantHandler>[1]) => t.run((ctx) => createGrantHandler(ctx as unknown as MutationCtx, args));

/** Switch a person: their personal workspace's `personAccess` is `object`. */
export async function switchPerson(t: TestConvex, workspaceId: Id<"workspaces">): Promise<void> {
  await t.run((ctx) => ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "bucket", since: 0, personAccess: "object", personAccessSince: 0 }));
}
