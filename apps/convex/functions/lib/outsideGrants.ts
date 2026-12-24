/**
 * The connections people made to an AI app of their own (Claude, ChatGPT, ...), for the staff console's counts.
 *
 * Context's own clients are `context_*` (the app, Tex and its jobs, the bot runner): opening the app or texting Tex
 * makes such a grant, so counting them says nearly everyone connected an AI client (SUPA-347). They also outnumber the
 * others, so a capped read of the whole table can fill with them and miss the ones being counted. This reads the
 * index on either side of the prefix instead, and never meets one.
 */

import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { pageOf, type Page } from "./census";

const OWN_PREFIX = "context_";
/** The first string after every one that starts with `context_`: "`" follows "_". */
const AFTER_OWN = "context`";
/** Active outside grants one read may take, on each side of the prefix. A person holds one per client and workspace. */
export const OUTSIDE_GRANTS_CEILING = 2_000;

/** Whether a client is a person's own AI app rather than one of Context's. */
export function isOutsideClient(clientId: string): boolean {
  return !clientId.startsWith(OWN_PREFIX);
}

/** Every active grant of an outside client, newest first within a client; `isFloor` when a side filled. */
export async function activeOutsideGrants(ctx: QueryCtx, ceiling: number = OUTSIDE_GRANTS_CEILING): Promise<Page<Doc<"oauthGrants">>> {
  const before = pageOf(
    await ctx.db
      .query("oauthGrants")
      .withIndex("by_status_client", (q) => q.eq("status", "active").lt("clientId", OWN_PREFIX))
      .order("desc")
      .take(ceiling + 1),
    ceiling,
  );
  const after = pageOf(
    await ctx.db
      .query("oauthGrants")
      .withIndex("by_status_client", (q) => q.eq("status", "active").gte("clientId", AFTER_OWN))
      .order("desc")
      .take(ceiling + 1),
    ceiling,
  );
  return { rows: [...before.rows, ...after.rows], isFloor: before.isFloor || after.isFloor };
}
