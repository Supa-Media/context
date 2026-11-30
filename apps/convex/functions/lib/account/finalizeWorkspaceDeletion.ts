/**
 * Remove the final control-plane rows whose meaning ends with a workspace.
 *
 * This is the deliberately boring tail of `deleteWorkspaceCascade`: content
 * has already been left in the customer's bucket and external resources have
 * already been released or scheduled for release. What remains is metadata,
 * membership, the shared namespace claim, and the workspace row itself.
 */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { voidCapabilitiesAddressedTo } from "./addressedTo";
import { deleteWorkspacePlaces } from "../places";
import { deleteWorkspaceRoutines } from "../routines/app";
import { forgetWorkspaceTree } from "../../nodesPurge";
import { releaseWorkspaceBrowserProfiles } from "../../browserProfiles";

export async function finalizeWorkspaceDeletion(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
): Promise<void> {
  // Tex's saved browser profiles hold sign-ins at Browserbase; their rows are
  // the only handle on them, so they are marked releasing and deleted there
  // by a retried job (`functions/browserProfiles.ts`), never just dropped.
  await releaseWorkspaceBrowserProfiles(ctx, workspaceId);

  // Disposable website route metadata has no meaning without the workspace;
  // the canonical Markdown remains untouched in the customer's bucket.
  const websiteRoutes = await ctx.db
    .query("websiteRouteIndex")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const route of websiteRoutes) await ctx.db.delete(route._id);
  // Which page copies each kept version holds, by path; the copies themselves
  // are in the customer's bucket and stay there.
  const keptVersions = await ctx.db
    .query("websiteReleaseHistory")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const row of keptVersions) await ctx.db.delete(row._id);

  // Website notes remain in the bucket; only the explicit lifecycle switch
  // is control-plane metadata that dies with the workspace.
  const websiteStates = await ctx.db
    .query("websiteStates")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const state of websiteStates) await ctx.db.delete(state._id);

  // The activity stamps' own row (`lib/workspaces/activityStamps.ts`).
  const activity = await ctx.db
    .query("workspaceActivity")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const row of activity) await ctx.db.delete(row._id);

  // Members' answers to this workspace's in-app messages: labels and times.
  const messageReads = await ctx.db
    .query("messageReads")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const row of messageReads) await ctx.db.delete(row._id);

  // The email domains it was opened to: a domain name and a role.
  const domains = await ctx.db
    .query("workspaceDomains")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const row of domains) await ctx.db.delete(row._id);

  // When its routines run and as whom; the routine notes stay in the bucket.
  await deleteWorkspaceRoutines(ctx, workspaceId);

  // Members' pins and open counts in this workspace: paths and counts.
  await deleteWorkspacePlaces(ctx, workspaceId);

  // The file tree's names and parsed privacy rules; the files stay in the
  // bucket. A large tree finishes deleting in the background.
  await forgetWorkspaceTree(ctx, workspaceId);

  // Where the managed-encryption walk got to. Metadata about a bucket this
  // workspace no longer has; the keys themselves go with `workspaceDataKeys`.
  const encryption = await ctx.db
    .query("managedEncryptionWorkspaces")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const row of encryption) await ctx.db.delete(row._id);

  // The agent's turn log: names, durations and counts, at most 30 days of them.
  const turns = await ctx.db
    .query("agentTurns")
    .withIndex("by_workspace_at", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const turn of turns) await ctx.db.delete(turn._id);
  const marks = await ctx.db
    .query("agentTurnMarks")
    .withIndex("by_workspace_at", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const mark of marks) await ctx.db.delete(mark._id);

  // The search timing log: durations and which index answered, at most 30
  // days. Bounded, because a busy workspace's month of searches could pass a
  // mutation's read limit and fail the deletion; anything left is a duration
  // with no workspace behind it, and the hourly retention sweep takes it.
  const timings = await ctx.db
    .query("searchTimings")
    .withIndex("by_workspace_at", (q) => q.eq("workspaceId", workspaceId))
    .take(4000);
  for (const timing of timings) await ctx.db.delete(timing._id);

  // A staff move of the workspace's home (`functions/adminStorage.ts`): one row, gone with the workspace.
  const moves = await ctx.db
    .query("storageMoves")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const move of moves) await ctx.db.delete(move._id);

  const events = await ctx.db
    .query("auditEvents")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const event of events) await ctx.db.delete(event._id);

  // The workspace's own computers: their grants go with it, and a pairing approved into it is never claimed.
  const machines = await ctx.db
    .query("texMachines")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const machine of machines) {
    for (const chat of await ctx.db.query("texMachineChats").withIndex("by_machine", (q) => q.eq("machineId", machine._id)).collect()) await ctx.db.delete(chat._id);
    await ctx.db.delete(machine._id);
  }

  const memberships = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const membership of memberships) await ctx.db.delete(membership._id);

  // Free the slug only after every capability addressed to it has been
  // voided, so a future owner never inherits authority from this workspace.
  const nameRows = await ctx.db
    .query("names")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  for (const row of nameRows) {
    await voidCapabilitiesAddressedTo(ctx, row.name);
    await ctx.db.delete(row._id);
  }

  await ctx.db.delete(workspaceId);
}
