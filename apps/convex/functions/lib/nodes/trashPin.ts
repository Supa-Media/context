/**
 * What comes out of the trash with no setting of its own takes a private one, in the transaction that brings it back.
 *
 * Its owner opens it by hand. A row that carries a setting keeps it, and people named on it stay named. Rows beneath a restored folder are not
 * written: they follow the folder, as they did in the trash.
 */

import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { underHiddenRoot } from "../fileOps/store";

/** Called before `root` moves to `to` as a trash move; the caller refreshes the access snapshot once it has moved. */
export async function pinRestored(ctx: MutationCtx, root: Doc<"nodes">, to: string): Promise<void> {
  if (underHiddenRoot(to) || root.access?.base !== undefined) return;
  await ctx.db.patch(root._id, { access: { ...root.access, base: "private" } });
}
