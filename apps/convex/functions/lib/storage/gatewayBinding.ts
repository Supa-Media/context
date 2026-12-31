/**
 * The rows behind `getBindingForGateway`: the sealed binding it reads.
 *
 * Split out of `functions/storage.ts`, which keeps every registered storage
 * function and wires these handlers to them; this module registers none and opens no credential.
 */

import { v } from "convex/values";
import type { ObjectType } from "convex/values";
import type { QueryCtx } from "../../../_generated/server";
import { capabilitiesValidator } from "./shapes";

export const getBindingRowArgs = { workspaceId: v.id("workspaces"), /** Only the jobs making a Mac workspace its first storage. */ settingUp: v.optional(v.boolean()), /** The digest of the Mac that holds this workspace, asking so its files can come back. */ heldBy: v.optional(v.string()) };

export const getBindingRowReturns = v.union(
  v.null(),
  v.object({
    provider: v.string(),
    endpoint: v.optional(v.string()),
    region: v.optional(v.string()),
    bucket: v.optional(v.string()),
    rootPrefix: v.optional(v.string()),
    accessKeyId: v.optional(v.string()),
    encryptedSecretAccessKey: v.optional(v.string()),
    temporaryAccessKeyId: v.optional(v.string()),
    encryptedTemporarySecretAccessKey: v.optional(v.string()),
    encryptedSessionToken: v.optional(v.string()),
    temporaryUntil: v.optional(v.number()),
    forcePathStyle: v.optional(v.boolean()),
    capabilities: capabilitiesValidator,
    status: v.string(),
  }),
);

/**
 * The binding row with the envelope still sealed. Internal.
 *
 * Split out from `getBindingForGateway` so the decrypting action can read the
 * row without an action-to-action hop, and so nothing that only needs
 * configuration ever has to touch the decryption path.
 */
export async function getBindingRowHandler(
  ctx: QueryCtx,
  args: ObjectType<typeof getBindingRowArgs>,
) {
  const binding = await ctx.db
    .query("storageBindings")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
    .unique();
  if (binding === null) return null;
  // Hosted on a Mac: what is here is a backup copy, so nothing opens it as the live workspace and no background job
  // changes or empties it (`docs/decisions/storage-and-credentials/hosting-moves.md`).
  const workspace = await ctx.db.get(args.workspaceId);
  // Two exceptions name themselves: a job making the first storage of a workspace that was born on its Mac, and the
  // Mac that holds the notes bringing its files up to date before they move back.
  if (workspace?.localServerHash !== undefined) {
    const born = args.settingUp === true && workspace.localCloudAt !== undefined;
    const itsMac = args.heldBy !== undefined && args.heldBy === workspace.localServerHash;
    if (!born && !itsMac) return null;
  }
  return {
    provider: binding.provider,
    endpoint: binding.endpoint,
    region: binding.region,
    bucket: binding.bucket,
    rootPrefix: binding.rootPrefix,
    accessKeyId: binding.accessKeyId,
    encryptedSecretAccessKey: binding.encryptedSecretAccessKey,
    temporaryAccessKeyId: binding.temporaryAccessKeyId,
    encryptedTemporarySecretAccessKey: binding.encryptedTemporarySecretAccessKey,
    encryptedSessionToken: binding.encryptedSessionToken,
    temporaryUntil: binding.temporaryUntil,
    forcePathStyle: binding.forcePathStyle,
    capabilities: binding.capabilities,
    status: binding.status,
  };
}
