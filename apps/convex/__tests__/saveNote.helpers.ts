/**
 * Save a note as a signed-in person, for a test that needs one there.
 *
 * The app and every AI client save through the gateway (SUPA-93); Convex has no save of its own to call. This runs the
 * `write` operation Convex still has for its own jobs (website pages, Obsidian plugins, a guest's edit), as an editor:
 * the same role check, names and audit line.
 */
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { callerId } from "../functions/lib/filesFns/access";
import { fileAccessOf } from "../functions/lib/filesFns/fileAccess";
import type { OperationResult } from "../functions/lib/filesFns/operationTypes";
import type { asUser } from "./fixtures.helpers";

type Written = Extract<OperationResult, { kind: "written" }>;

export async function saveNote(
  as: Pick<ReturnType<typeof asUser>, "run" | "query" | "action" | "mutation">,
  { workspaceId, path, text, expectedEtag }: { workspaceId: Id<"workspaces">; path: string; text: string; expectedEtag?: string },
): Promise<Written> {
  const actorUserId = await as.run(async (ctx) => await callerId(ctx as never));
  const { scope, grantedNames, actorName } = await fileAccessOf(
    { runQuery: as.query, runMutation: as.mutation, runAction: as.action } as unknown as ActionCtx,
    { actorUserId, workspaceId, minimum: "editor" },
  );
  const written = (await as.action(internal.functions.files.runFileOperation, {
    workspaceId,
    scope,
    grantedNames,
    actorName,
    actorUserId,
    operation: { kind: "write", path, text, expectedEtag },
  })) as Written;
  await as.mutation(internal.functions.audit.recordEvent, {
    workspaceId,
    actorUserId,
    action: expectedEtag === undefined ? "file.create" : "file.write",
    paths: [written.path],
    details: { conflictCheck: written.conflictCheck },
  });
  return written;
}
