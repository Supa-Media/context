/**
 * The connections people made to an AI app of their own (Claude, ChatGPT, ...), for the staff console's counts.
 *
 * Context's own clients are `context_*` (the app, Tex and its jobs, the bot runner): opening the app or texting Tex
 * makes such a grant, so counting them says nearly everyone connected an AI client (SUPA-347). They also outnumber the
 * others, so a capped read of the whole table can fill with them and miss the ones being counted. This reads the
 * index on either side of the prefix instead, and never meets one.
 *
 * Our desktop app registers like any outside client and gets a random id, so only its registration tells it apart
 * (`isDesktopShellClient`): each client id is looked up once, up to a cap.
 */

import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { pageOf, type Page } from "./census";
import { isDesktopShellClient } from "./machineGrant";

export const OWN_PREFIX = "context_";
/** The first string after every one that starts with `context_`: "`" follows "_". */
export const AFTER_OWN = "context`";
/** Active outside grants one read may take, on each side of the prefix. A person holds one per client and workspace. */
export const OUTSIDE_GRANTS_CEILING = 2_000;

/** Client registrations one query may look up, well under the 4,096 database calls Convex allows it in all. */
export const CLIENT_LOOKUPS = 1_500;

export interface ClientLookup {
  /** The registration; `null` when there is none, `undefined` when the cap was reached before this one. */
  get(clientId: string): Promise<Doc<"oauthClients"> | null | undefined>;
  /** Whether an id went without its lookup. */
  capped(): boolean;
}

/** Client registrations by id, each read once however many grants name it. */
export function clientLookup(ctx: QueryCtx, max: number = CLIENT_LOOKUPS): ClientLookup {
  const found = new Map<string, Doc<"oauthClients"> | null>();
  let capped = false;
  return {
    async get(clientId) {
      const known = found.get(clientId);
      if (known !== undefined) return known;
      if (found.size >= max) {
        capped = true;
        return undefined;
      }
      const client = await ctx.db
        .query("oauthClients")
        .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
        .first();
      found.set(clientId, client);
      return client;
    },
    capped: () => capped,
  };
}

/** Whether a client is a person's own AI app rather than one of Context's. One we hold no registration of is. */
export function isOutsideClient(clientId: string, client: Doc<"oauthClients"> | null | undefined): boolean {
  return !clientId.startsWith(OWN_PREFIX) && !(client && isDesktopShellClient(client));
}

/**
 * Every active grant of an outside client. `isFloor` when a side filled, or when the lookups ran out: a grant whose
 * client was not looked up is left out, so what is here is never more than there are.
 */
export async function activeOutsideGrants(
  ctx: QueryCtx,
  { ceiling = OUTSIDE_GRANTS_CEILING, lookups = CLIENT_LOOKUPS }: { ceiling?: number; lookups?: number } = {},
): Promise<Page<Doc<"oauthGrants">>> {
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
  const clients = clientLookup(ctx, lookups);
  const rows: Doc<"oauthGrants">[] = [];
  for (const grant of [...before.rows, ...after.rows]) {
    const client = await clients.get(grant.clientId);
    if (client !== undefined && isOutsideClient(grant.clientId, client)) rows.push(grant);
  }
  return { rows, isFloor: before.isFloor || after.isFloor || clients.capped() };
}
