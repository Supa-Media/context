/**
 * The tickets this control plane signs for a workspace's objects (`apps/mcp/src/texStore/signedTicket.js`): the second
 * proof the gateway's doors ask for, beside the gateway secret. Nothing is stored and nobody asks back about one.
 */

import type { Id } from "../../_generated/dataModel";
import { signTicket } from "../../../mcp/src/texStore/signedTicket.js";

/** How long one ticket opens its workspace's objects. */
export const TICKET_TTL_MS = 5 * 60 * 1000;
/** A ticket is signed again this long before it would expire, so a long action never sends a dead one. */
const TICKET_MARGIN_MS = 60_000;

type Options = { env?: Record<string, string | undefined>; now?: () => number; owners?: string[] };

/**
 * The live ticket for one owner of `workspaceId`'s objects, its own person object when none is named. One ticket names
 * one owner, so its length never grows with how many a caller reads, and an owner not in `owners` gets none.
 */
export function objectTickets(workspaceId: Id<"workspaces">, options: Options = {}): (owner?: string) => Promise<string> {
  const own = `person:${workspaceId}`;
  const owners = options.owners ?? [own];
  const now = options.now ?? Date.now;
  const signed = new Map<string, { value: Promise<string>; until: number }>();
  return async (owner = own) => {
    if (!owners.includes(owner)) throw new Error("no ticket for an owner the caller did not name");
    const at = now();
    const kept = signed.get(owner);
    if (kept !== undefined && at < kept.until) return await kept.value;
    const privateKey = (options.env?.JWT_PRIVATE_KEY ?? process.env.JWT_PRIVATE_KEY)?.trim();
    if (!privateKey) throw new Error("this deployment has no JWT_PRIVATE_KEY to sign a ticket with");
    const value = signTicket({ privateKey, workspaceId, owners: [owner], now: at, ttlMs: TICKET_TTL_MS });
    signed.set(owner, { value, until: at + TICKET_TTL_MS - TICKET_MARGIN_MS });
    return await value;
  };
}
