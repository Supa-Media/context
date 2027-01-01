/**
 * What a tier write leaves of a row's list (`nodesAccess.setAccess`): the built-in grants go (`accounts`, All Context
 * users, and the older `members`), so Restricted means owners and the people named, nothing hidden. Everybody else on
 * the list is kept.
 */

import type { Doc } from "../../_generated/dataModel";
import { granteeInputOf, type GranteeInput } from "../../functions/lib/nodes/setAccess";

const BUILT_IN = new Set(["members", "accounts"]);

/** The list left, from the row's own grants (shares excluded by the caller). `undefined` when it holds no built-in one. */
export function listForTier(own: readonly Doc<"nodeAccess">[]): GranteeInput[] | undefined {
  if (!own.some((grant) => BUILT_IN.has(grant.granteeKind))) return undefined;
  return own
    .filter((grant) => !BUILT_IN.has(grant.granteeKind))
    .map(granteeInputOf)
    .filter((grantee): grantee is GranteeInput => grantee !== null);
}
