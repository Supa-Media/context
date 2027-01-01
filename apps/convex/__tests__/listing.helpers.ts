/**
 * What a signed-in person is shown of a folder, or of the whole tree, by the file-operation barrier: who may read is
 * resolved for them (`resolveFileAccess`), and the barrier lists at that clearance, as it does for a shared folder
 * link, a routine and a website. The app itself lists through the gateway (SUPA-93).
 */
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { callerId, resolveFileAccess } from "../functions/lib/filesFns/access";
import type { FileOperation, OperationResult } from "../functions/lib/filesFns/operationTypes";
import type { asUser } from "./fixtures.helpers";
import { READS_AS_GUEST_NAME } from "../functions/lib/pinnedReaders";
import { everyAccountHeld, rowNamesHeld } from "./rowNames.helpers";

type SignedIn = ReturnType<typeof asUser>;

async function read(as: SignedIn, workspaceId: Id<"workspaces">, operation: FileOperation): Promise<OperationResult> {
  const { scope, grantedNames } = await as.query(async (ctx) => {
    const actorUserId = await callerId(ctx);
    const access = await resolveFileAccess(ctx, { actorUserId, workspaceId, minimum: "member" });
    const held = access.grantedNames.includes(READS_AS_GUEST_NAME) ? await everyAccountHeld(ctx, workspaceId) : await rowNamesHeld(ctx, workspaceId, actorUserId);
    return { ...access, grantedNames: [...access.grantedNames, ...held] };
  });
  return (await as.action(internal.functions.files.runFileOperation, { workspaceId, scope, grantedNames, operation })) as OperationResult;
}

export const listFolderAs = async (as: SignedIn, { workspaceId, path }: { workspaceId: Id<"workspaces">; path: string }) =>
  (await read(as, workspaceId, { kind: "list", path })) as Extract<OperationResult, { kind: "listing" }> & { role?: string };

export const walkAs = async (as: SignedIn, { workspaceId }: { workspaceId: Id<"workspaces"> }) =>
  (await read(as, workspaceId, { kind: "manifest", source: "tree" })) as Extract<OperationResult, { kind: "manifest" }>;
