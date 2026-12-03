/**
 * Who is acting and which contexts a session reaches: the audit actor, a
 * personal context's display name, the reachable-context list, and a
 * context's addressable name. One copy, shared with Tex, in
 * `packages/shared/src/texContract/identity.cjs`.
 */

export { actorFor, personalNameFor, editsPinnedContext, contextsFor, contextNameFor } from "../../../../packages/shared/src/texContract/identity.cjs";

/**
 * Which Tex deployment a call came from, stamped by the entrypoint it arrived at and never read from the call: Tex's
 * staging Worker binds `TexMcpStaging` (`index.js`), so every write it makes is recorded as `tex-staging` in the
 * workspace's audit trail (`activity/record.js`), and `tex_staging_undo` finds and puts back exactly those
 * (`tools/texStagingUndo.js`).
 */
export const TEX_STAGING_DEPLOYMENT = "tex-staging";

/** The actor, with the deployment its entrypoint stamped, when there is one. */
export function stampedActor(actor, deployment) {
  return deployment === TEX_STAGING_DEPLOYMENT ? { ...actor, deployment } : actor;
}
