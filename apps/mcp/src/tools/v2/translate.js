/**
 * A v2 call, translated into the one existing tool call it stands for.
 *
 * Runs first in `callToolForSession`, before routing, so everything that
 * decides authority (the context a call reaches, the write gate, the egress
 * gate, argument validation against the existing tool's schema, audit) sees
 * the translated call and decides it exactly as it did before v2. This file
 * decides nothing about access: every answer it can give is a function of the
 * caller's own arguments and the published action table.
 */

import { advertisedSchema, coercedArguments } from "../advertised.js";
import { appOf } from "../liveList.js";
import { resultInV2Names } from "./speak.js";
import { pluginForTool } from "../../plugins/catalog.js";
import { TRANSLATED_TOOLS, translateV2Params as translateWith } from "../../../../../packages/shared/src/texContract/v2Translate.cjs";

/** v2 names that are translated here. `orient` is answered by itself. */
export { TRANSLATED_TOOLS };

/**
 * `{ params }` to call instead, or `{ error }` to answer with (`texContract/v2Translate.cjs`), read against the live
 * advertised schemas and the app the call's store came from.
 *
 * @param {{name?: string, arguments?: object}} params
 * @param {object} [store] the call's store, for the app it came from (`appOf`)
 * @param {{schemaFor?: Function, coerce?: Function, app?: {client?: string | null}}} [options]
 *   overrides for tests; by default the advertised schemas and coercion.
 */
export function translateV2Params(params, store, { schemaFor = advertisedSchema, coerce = coercedArguments, app = appOf(store) } = {}) {
  // Refusals precede workspace selection. Only the scoped manual knows which
  // optional actions are enabled. Valid requests still reach the target gate.
  return translateWith(params, { schemaFor, coerce, app, suggestAction: name => !pluginForTool(name), previewEnabled: (flag) => store?.env?.[flag] === "on" });
}

/** A translated call's answer in the six tools' words; any other call's as it came (`speak.js`). */
export function inWordsOf(v2, result) {
  return v2 ? resultInV2Names(result) : result;
}
