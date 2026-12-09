/**
 * Whether a layout about to be laid down also gets the three starter notes, and in which words (SUPA-205,
 * `packages/shared/src/starterNotes.cjs`).
 *
 * Only a personal workspace, only its owner's first layout, and only while the owner has `notes.starter-notes`
 * on (on an isolated preview and on staging, always: their fresh sign-ups have no console row to be put on). The words are Tex's when the person signed up by text: the layout came from `layOutTextedWorkspace`, or
 * their account's sign-up channel is `tex`. Every other sign-up gets the plain three.
 *
 * Decided in the mutation that queues the layout, where the flag and the channel can be read, and handed to the
 * scaffold through `StructureChoice.starters`; the action that writes never decides it.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { flagOnFor } from "../featureFlags";
import { isIsolatedPreview } from "../previewDeployment";
import { isIsolatedStaging } from "../otpBypass";
import { STARTER_FLAG, type StarterKind } from "@context/shared/src/starterNotes.cjs";

export async function startersFor(
  ctx: Pick<MutationCtx, "db">,
  userId: Id<"users">,
  workspace: Pick<Doc<"workspaces">, "kind" | "createdBy">,
  options: { signedUpByText?: boolean } = {},
): Promise<StarterKind | null> {
  if (workspace.kind !== "personal" || workspace.createdBy !== userId) return null;
  // On for everyone on an isolated preview and on staging, so a fresh sign-up there proves it; production reads the flag.
  if (!onWithoutFlag() && !(await flagOnFor(ctx, userId, STARTER_FLAG))) return null;
  if (options.signedUpByText === true) return "tex";
  const channel = await ctx.db
    .query("signupChannels")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  return channel?.channel === "tex" ? "tex" : "web";
}

/** Previews and staging have them for every fresh sign-up: test accounts only, and the place QA proves them. */
function onWithoutFlag(): boolean {
  return isIsolatedPreview() || isIsolatedStaging();
}
