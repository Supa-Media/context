/**
 * Gives a copy's store what its apps need (`fileOps/copiedTexts.ts`): the workspace's own object, which counts its
 * project IDs, and the workspace's name, which labels them. The object is asked through the gateway's door, as every
 * fact here is. A workspace whose notes don't live in its object has no counter, and its copies stay as they are.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { copyTexts } from "../../../../mcp/src/apps/copyHooks.js";
import type { FileStore } from "../fileOps/store";
import { consoleWorkspaceClient } from "../workspaceObjects/door";
import { readerAudience } from "./readerAudience";

/** Lets `contextAppClear` ask the workspace's object what of the app it uses, and tell it the switches (`apps/clearOn.js`). */
export function attachAppAsks(ctx: ActionCtx, args: { workspaceId: Id<"workspaces">; operation: { kind: string } }, store: FileStore, notesInObject: boolean): void {
  if (args.operation.kind !== "contextAppClear" || !notesInObject) return;
  const client = consoleWorkspaceClient(ctx, args.workspaceId, { caller: "file:contextAppClear" });
  if (client === null) return;
  // The object answers names of features and no note, so it is asked as the workspace itself.
  const reader = { scope: "private", groups: [], audience: "member" };
  const objectFacts = async (request: Record<string, unknown>) => await client.facts({ ...request, ...reader });
  Object.defineProperty(store, "objectFacts", { value: objectFacts, enumerable: false, configurable: true });
}

export function attachCopiedTexts(
  ctx: ActionCtx,
  args: {
    workspaceId: Id<"workspaces">;
    scope: "private" | "team";
    grantedNames?: string[];
    operation: { kind: string; workspaceSlug?: string };
  },
  store: FileStore,
  notesInObject: boolean,
): void {
  const { kind, workspaceSlug } = args.operation;
  if ((kind !== "copy" && kind !== "duplicate") || !notesInObject || workspaceSlug === undefined) return;
  const client = consoleWorkspaceClient(ctx, args.workspaceId, { caller: `file:${kind}` });
  if (client === null) return;
  // Asked as the person copying, so the object judges what it answers as it does for the gateway.
  const reader = { scope: args.scope, groups: args.grantedNames ?? [], audience: readerAudience(args) };
  // A view of its own: the copy's store keeps the actor and reads it has.
  const view = Object.create(store, {
    actor: { value: { workspaceId: args.workspaceId, workspaceSlug } },
    objectFacts: { value: async (request: Record<string, unknown>) => await client.facts({ ...request, ...reader }) },
  }) as object;
  Object.defineProperty(store, "copiedTexts", { value: copyTexts(view), enumerable: false, configurable: true });
}
