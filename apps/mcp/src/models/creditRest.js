/**
 * Which AI Gateway payer's credit is spent, one record for the whole gateway:
 * `packages/shared/src/models/creditRest.cjs`, shared with Context's own model
 * client so both read one rest. This file places the object for the gateway Worker, which runs it.
 */

import { objectByName } from "../objectPlace.js";
import shared from "../../../../packages/shared/src/models/creditRest.cjs";

export {
  CREDIT_REST_MS,
  FRESH_MS,
  CREDIT_REST_OBJECT,
  CREDIT_REST_PATH,
  CreditRestObject,
  createCreditCache,
  resetCreditCache,
  payerSkipped,
  noteCreditSpent,
  noteCreditPaid,
} from "../../../../packages/shared/src/models/creditRest.cjs";

/** The object as the gateway calls it, or null when the binding is absent. Never throws. */
export function creditStoreOf(env) {
  return shared.creditStoreOf(env, objectByName);
}

/** `POST /credit-rest` for the benchmark runner (`packages/shared/src/models/creditRest.cjs`). */
export function handleCreditRest(request, env) {
  return shared.handleCreditRest(request, env, objectByName);
}
