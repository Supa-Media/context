/**
 * A test workspace's object filled from the rows Convex's fixtures hold: every name, and the rules with the access they
 * are drawn from, through the gateway's real door. Nothing in the product does this any more; a real object makes its
 * own rows, and the fixtures are older than that.
 */

import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { objectDoor } from "../../functions/lib/rowWatch/objectDoor";
import type { TestConvex } from "../fixtures.helpers";

export async function fillObject(t: TestConvex, workspaceId: Id<"workspaces">): Promise<void> {
  const ctx = { runQuery: t.query, runMutation: t.mutation } as unknown as ActionCtx;
  const call = objectDoor(ctx, workspaceId);
  const at = Date.now();
  const rules = {
    member: await t.query(internal.functions.nodesPrivacy.authority, { workspaceId, audience: "member" }),
    guest: await t.query(internal.functions.nodesPrivacy.authority, { workspaceId, audience: "guest" }),
  };
  const access = await t.query(internal.functions.nodesPrivacy.accessSet, { workspaceId });
  const rulesVersion = "accessVersion" in rules.member ? rules.member.accessVersion : undefined;
  let after: string | undefined;
  do {
    const page: { rows: unknown[]; after: string | null } = await t.query(internal.functions.workspaceObjectPush.page, { workspaceId, after, readAt: at });
    await call("ws.rows.snapshot", { epoch: `fill-${at}`, rows: page.rows, last: page.after === null, mode: "replace", ...(rulesVersion === undefined ? {} : { rulesVersion }) });
    after = page.after ?? undefined;
  } while (after !== undefined);
  await call("ws.apply", { rows: [], removed: [], at, rules, access });
}
