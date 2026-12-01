/**
 * A reconnect never takes anything away (Billy's t123 pick, 2026-12-01).
 *
 * Google's consent screen lets a person untick a box. A first connect that
 * comes back partial binds what it got, as before. A reconnect of an account
 * Context already reads is different: binding the new grant replaces the
 * row's token and scopes, so an unticked box would quietly cost the person a
 * product they had. Instead the row keeps its grant, the new one is set aside
 * (not revoked: it is the same account, and a revoke at Google ends every
 * grant of this project), and the row records what Google left out so the app
 * can say so.
 *
 * What counts is what the person and their AI can do today, product by
 * product: read it, and act in it (draft mail, change events, send in Chat).
 * A grant that keeps every one of those for every product the row has is not
 * narrower, whatever its exact scopes are, so moving between scope pairs
 * (`calendar.events` to `calendar.events.owned`) never trips it.
 */

import {
  canSendEmail,
  canWriteCalendar,
  CHAT_SEND_SCOPE,
  type GoogleProduct,
} from "../googleOAuth";
import { canReadProduct } from "./aiScopes";

/** A product the new grant leaves out: `reads` is true when only acting in it is lost. */
export interface NarrowedProduct {
  product: GoogleProduct;
  reads: boolean;
}

interface GuardedRow {
  products: readonly GoogleProduct[];
  scopes: readonly string[];
  agentGrant?: { scopes: readonly string[] };
  health: string;
  errorCode?: string;
  disconnectedAt?: number;
}

function canActIn(product: GoogleProduct, scopes: readonly string[]): boolean {
  if (product === "gmail") return canSendEmail(scopes);
  if (product === "calendar") return canWriteCalendar(scopes);
  return scopes.includes(CHAT_SEND_SCOPE);
}

/**
 * Whether the row's own grant still works, so there is something to keep. A
 * disconnected row has nothing, and one Google stopped (revoked, expired) is
 * mended by whatever the new grant gives. A row stopped only because its
 * grant was short of a scope (`SCOPES_INCOMPLETE`) still reads the rest.
 */
export function rowIsWorthKeeping(row: GuardedRow): boolean {
  if (row.disconnectedAt !== undefined) return false;
  return !(row.health === "reconnect_required" && row.errorCode !== "SCOPES_INCOMPLETE");
}

/**
 * What a new grant would take away from this row. An agent-client connect
 * replaces both of the row's grants (`adoptOneConsent`), so everything either
 * one can do counts; a standard-client connect replaces only the row's own.
 */
export function narrowedBy(row: GuardedRow, newScopes: readonly string[], agent: boolean): NarrowedProduct[] {
  const today = agent ? [...row.scopes, ...(row.agentGrant?.scopes ?? [])] : row.scopes;
  const lost: NarrowedProduct[] = [];
  for (const product of row.products) {
    const read = canReadProduct(product, today) && !canReadProduct(product, newScopes);
    const act = canActIn(product, today) && !canActIn(product, newScopes);
    if (read) lost.push({ product, reads: false });
    else if (act) lost.push({ product, reads: true });
  }
  return lost;
}
