/**
 * A sign-in's list of workspaces is built in two places while access moves out of Convex: `contextsForGrant` for a
 * sign-in the control plane answers, and the gateway's `sessionFor`, over the `reach` rows Convex sends a person's own
 * object, for everybody else. A field added to one alone looks right in its tests and is missing for most people: a
 * workspace on a Mac opened from no phone or AI app (2026-12-31, context#2950). So both are built here for the same
 * people and held equal. It goes when one list does.
 *
 * Sabotage, each confirmed to fail here: leave `hostingField` or `aliasesField` out of `reachOf`, or `hosting` out of
 * the gateway's `checkReachRow` or `sessionFor`.
 */
import { expect, test } from "vitest";
import { durableSqlite } from "../../mcp/test/durableSqlite.mjs";
import { normalizeSession } from "../../mcp/src/sessionPayload.js";
import { ACCESS_HOMES } from "../../mcp/src/workspaceStore/access.js";
import { personRows, sessionFor } from "../../mcp/src/workspaceStore/personRows.js";
import { connectionsOf, reachOf } from "../functions/lib/accessObjects/expected";
import type { contextsForGrant } from "../functions/lib/controlPlane/liveGrants";
import { hashToken } from "../functions/lib/crypto";
import { ACCESS_A, bodyOf, twoConnectedTenants } from "./controlPlane/fixtures.helpers";
import { addMember, createWorkspace, gatewayPost } from "./fixtures.helpers";

type Field = keyof Awaited<ReturnType<typeof contextsForGrant>>[number];

/**
 * Every field a workspace in the list can have. A new one doesn't compile until it is here: `"person"` has to come out
 * of both lists, and be set by the people below; `"chat"` is only on the grants the control plane alone answers.
 */
const FIELDS: Record<Field, "person" | "chat"> = {
  workspaceId: "person", slug: "person", aliases: "person", role: "person", kind: "person", hosting: "person", grantedNames: "person",
  setupOnly: "chat", chatHome: "chat", homeOnly: "chat", askerOwn: "chat", people: "chat", roomRoles: "chat", askerRole: "chat",
};

test("the control plane and a person's own object list the same workspaces, field for field", async () => {
  const { t, alice, bob, aliceWs } = await twoConnectedTenants();
  const onMac = await createWorkspace(t, alice, "on-a-mac", { kind: "shared" });
  const team = await createWorkspace(t, bob, "team-in-cloud", { kind: "shared" });
  await addMember(t, team, alice, "editor");
  await t.run(async (ctx) => {
    await ctx.db.patch(onMac, { localServerHash: "a".repeat(64) });
    await ctx.db.patch(aliceWs, { formerSlugs: ["alice-before"] });
    const groupId = await ctx.db.insert("workspaceGroups", { workspaceId: team, name: "crew", createdBy: bob, createdAt: 1 } as never);
    await ctx.db.insert("workspaceGroupMembers", { workspaceId: team, groupId, userId: alice, addedBy: bob, addedAt: 1 } as never);
  });

  const { session: fromConvex } = await bodyOf(await gatewayPost(t, "/gateway/session", { accessToken: ACCESS_A }));
  const object = personRows(durableSqlite().sql);
  object.pin(String(alice));
  const { reach, connections } = await t.run(async (ctx) => ({ reach: await reachOf(ctx, alice, 1), connections: await connectionsOf(ctx, alice, 1) }));
  object.put("reach", reach.rows);
  object.put("connections", connections.rows);
  object.setHome(ACCESS_HOMES.OBJECT);
  const fromObject = sessionFor(object, await hashToken(ACCESS_A));

  type Row = Record<string, unknown> & { workspaceId: string };
  const listed = (session: unknown): Row[] =>
    (normalizeSession(session) as { workspaces: Row[] }).workspaces
      .map((row) => ({ ...row, grantedNames: [...((row.grantedNames as string[] | undefined) ?? [])].sort() }))
      .sort((a, b) => (a.workspaceId < b.workspaceId ? -1 : 1));
  const rows = listed(fromConvex);
  expect(rows).toHaveLength(3);
  expect(listed(fromObject)).toEqual(rows);

  // A field nobody here has would be equal by being absent from both.
  const said = (fromConvex as { workspaces: Row[] }).workspaces;
  for (const [field, on] of Object.entries(FIELDS)) if (on === "person") expect(said.some((row) => row[field] !== undefined), field).toBe(true);
});
