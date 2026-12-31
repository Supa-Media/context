/**
 * One note, or a batch, read as a signed-in person: their own clearance (`authorizeFileAccess`), then the file
 * operation every server-side read of a note goes through. The app reads through the gateway (SUPA-93, 2026-12-31), so
 * no public function answers this any more; the tests ask it to see what a person would.
 */
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { rowNamesHeld } from "./rowNames.helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

async function clearanceOf(as: Client, workspaceId: Id<"workspaces">) {
  const actorUserId = (await as.query(async (ctx: Client) => await getAuthUserId(ctx))) as Id<"users"> | null;
  if (actorUserId === null) throw new Error("Nobody is signed in on this test client.");
  const { scope, grantedNames } = await as.query(internal.functions.files.authorizeFileAccess, { actorUserId, workspaceId, minimum: "member" });
  const held = (await as.query(async (ctx: Client) => await rowNamesHeld(ctx, workspaceId, actorUserId))) as string[];
  return { workspaceId, actorUserId, scope, grantedNames: [...grantedNames, ...held] };
}

export async function readNoteAs(as: Client, args: { workspaceId: Id<"workspaces">; path: string }) {
  return await as.action(internal.functions.files.runFileOperation, {
    ...(await clearanceOf(as, args.workspaceId)),
    operation: { kind: "read", path: args.path, forward: "onMiss" },
  });
}

export async function readNotesAs(as: Client, args: { workspaceId: Id<"workspaces">; paths: string[]; plain?: boolean }) {
  return await as.action(internal.functions.files.runFileOperation, {
    ...(await clearanceOf(as, args.workspaceId)),
    operation: { kind: "readMany", paths: args.paths, ...(args.plain === true ? { plain: true } : {}) },
  });
}
