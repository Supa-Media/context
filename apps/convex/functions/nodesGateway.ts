/** The clearance a gateway-borne token reads at (`lib/nodes/gatewayClearance.ts`), kept apart from `nodes.ts`, which owns the rows. */

import { internalQuery } from "../_generated/server";
import { readClearanceArgs, readClearanceHandler, readClearanceReturns } from "./lib/nodes/gatewayClearance";

/** The workspace and tier a gateway-borne token reads at, or null. INTERNAL. */
export const readClearance = internalQuery({
  args: readClearanceArgs,
  returns: readClearanceReturns,
  handler: readClearanceHandler,
});
