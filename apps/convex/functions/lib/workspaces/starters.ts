/**
 * Whether a layout about to be laid down also gets the starter note, and which sign-up it is marked with (SUPA-205,
 * `packages/shared/src/starterNotes.cjs`).
 *
 * Only a personal workspace and only its owner's first layout. On for everyone since 2026-12-10 (Sayo, 2026-12-09;
 * staff since context#646): `notes.starter-notes` is deleted. The mark is Tex's when the person signed up by text: the layout came from `layOutTextedWorkspace`, or
 * their account's sign-up channel is `tex`. Every other sign-up is marked web.
 *
 * Decided in the mutation that queues the layout, where the channel can be read, and handed to the
 * scaffold through `StructureChoice.starters`; the action that writes never decides it.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import type { StarterKind } from "@context/shared/src/starterNotes.cjs";

export async function startersFor(
  ctx: Pick<MutationCtx, "db">,
  userId: Id<"users">,
  workspace: Pick<Doc<"workspaces">, "kind" | "createdBy">,
  options: { signedUpByText?: boolean } = {},
): Promise<StarterKind | null> {
  if (workspace.kind !== "personal" || workspace.createdBy !== userId) return null;
  if (options.signedUpByText === true) return "tex";
  const channel = await ctx.db
    .query("signupChannels")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  return channel?.channel === "tex" ? "tex" : "web";
}
