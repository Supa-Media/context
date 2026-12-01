/**
 * What works on the Google account behind a mailbox, product by product
 * (Billy, 2026-12-01): handed to Tex as plain data with the mailbox's state, so
 * it can answer "why isn't my calendar working?" truly. A grant Google cut
 * short stops the whole row's state (`needs_reconnect`), while the products it
 * did grant keep working; the state alone told Tex that Context could not read
 * the account at all.
 *
 * Read off the connection row only, by the same rules the bind and AI's
 * reads use (`standardGrantCovers`, `aiAccessNeeded`, `canReadProduct`).
 */

import type { Doc } from "../../../_generated/dataModel";
import type { GoogleProduct } from "../googleOAuth";
import { aiAccessNeeded, aiScopesOf, canReadProduct, googleEnvForRow, standardGrantCovers } from "../googleConnect/aiScopes";

export type MailboxProducts = {
  /** Products AI reads on this account now. */
  works: GoogleProduct[];
  /** Products Google's consent left out, so the row needs a reconnect with every box ticked. */
  leftOut: GoogleProduct[];
  /** Products AI may not read until the person allows AI access. */
  needsAiAccess: GoogleProduct[];
  /** What the last reconnect left out, so nothing was bound (`lib/googleConnect/narrowing.ts`). */
  lastReconnectLeftOut: Array<{ product: GoogleProduct; reads: boolean }>;
};

type Row = Pick<
  Doc<"googleConnections">,
  "workspaceId" | "products" | "scopes" | "agentGrant" | "consentPlan" | "health" | "errorCode" | "narrowedConnect"
>;

export function mailboxProducts(row: Row): MailboxProducts {
  const env = googleEnvForRow(row);
  const leftOut = row.errorCode === "SCOPES_INCOMPLETE" ? row.products.filter((product) => !standardGrantCovers(product, row.scopes, env)) : [];
  const needsAiAccess = aiAccessNeeded(row, env)
    ? row.products.filter((product) => !leftOut.includes(product) && !canReadProduct(product, row.agentGrant?.scopes ?? []))
    : [];
  // A grant Google refused outright reads nothing; one only cut short still reads what it granted.
  const refused = row.health === "reconnect_required" && row.errorCode !== "SCOPES_INCOMPLETE";
  const aiScopes = aiScopesOf(row, env);
  const works = refused
    ? []
    : row.products.filter((product) => !leftOut.includes(product) && !needsAiAccess.includes(product) && canReadProduct(product, aiScopes));
  return { works, leftOut, needsAiAccess, lastReconnectLeftOut: row.narrowedConnect?.missing ?? [] };
}
