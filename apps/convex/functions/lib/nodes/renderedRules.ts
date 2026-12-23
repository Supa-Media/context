/**
 * The rules `nodesPrivacy.authority` rendered. It answers `{fromObject: true}` only to a caller that passed
 * `objectJudges` (the gateway's binding route, `lib/gatewayRoutes/credentials.ts`; SUPA-93); every other caller reads
 * its answer through this, which refuses the stand-in rather than serving it as rules.
 */
export function renderedRules<T extends object>(answer: T | { fromObject: true }): T {
  if ("fromObject" in answer) throw new Error("rules were not rendered");
  return answer as T;
}
