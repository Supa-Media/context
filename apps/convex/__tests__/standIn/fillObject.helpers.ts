/**
 * A test workspace's object filled from the rows Convex's fixtures hold: every name, and the rules with the access they
 * are drawn from, through the gateway's real door. Nothing in the product does this any more; a real object makes its
 * own rows, and the fixtures are older than that.
 */

import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { rowsAfter } from "../../functions/lib/nodes/paths";
import { objectRowOf } from "../../functions/lib/workspaceObjects/rows";
import { objectDoor } from "../../functions/lib/rowWatch/objectDoor";
import type { TestConvex } from "../fixtures.helpers";

const PAGE_ROWS = 500;

export async function fillObject(t: TestConvex, workspaceId: Id<"workspaces">): Promise<void> {
  const ctx = { runQuery: t.query, runMutation: t.mutation } as unknown as ActionCtx;
  const call = objectDoor(ctx, workspaceId);
  const at = Date.now();
  const rules = {
    member: await t.query(internal.functions.testRows.authority, { workspaceId, audience: "member" }),
    guest: await t.query(internal.functions.testRows.authority, { workspaceId, audience: "guest" }),
  };
  const access = await t.query(internal.functions.testRows.accessSet, { workspaceId });
  const rulesVersion = "accessVersion" in rules.member ? rules.member.accessVersion : undefined;
  let after: string | undefined;
  do {
    const page: { rows: unknown[]; after: string | null } = await t.run(async (ctx) => {
      const found = await rowsAfter(ctx.db, workspaceId, "", after, PAGE_ROWS);
      const rows = found.flatMap((doc) => {
        const row = objectRowOf(doc, at);
        return row === null ? [] : [row];
      });
      return { rows, after: found.length < PAGE_ROWS ? null : found[found.length - 1].path };
    });
    await call("ws.rows.snapshot", { epoch: `fill-${at}`, rows: page.rows, last: page.after === null, mode: "replace", ...(rulesVersion === undefined ? {} : { rulesVersion }) });
    after = page.after ?? undefined;
  } while (after !== undefined);
  const answer = (await call("ws.apply", { rows: [], removed: [], at, rules, access })) as { access?: { refused?: string } } | undefined;
  const refused = answer?.access?.refused;
  // A bare object of `world()` keeps none (`wholeObject` does). Any other refusal is the fixture's own mistake.
  if (refused !== undefined && refused !== "this object keeps no access rows") throw new Error(`the object refused the access set: ${refused}`);
}
