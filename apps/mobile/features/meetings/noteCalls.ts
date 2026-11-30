/**
 * The note calls `createConvexGateway` takes (`convexGateway.ts`): a save through any `files.writeNote`-shaped
 * callable, the same bound to a Convex client, and the read. Apart so the writer stays testable with no Convex.
 */

import { api } from "@context/convex/_generated/api";
import { announceBucketWrite } from "../console/files/bucketWrites";
import type { ConvexGatewayOptions } from "./convexGateway";

/**
 * The `writeNote` call, bound to a Convex client.
 *
 * Separated from the writer above so the writer takes a function and the app
 * takes a client: `createConvexGateway` is then testable with no Convex at all,
 * and this is the only line that knows the action's name.
 */
export function writeNoteThrough(client: {
  action: (reference: unknown, args: unknown) => Promise<unknown>;
}): ConvexGatewayOptions["writeNote"] {
  return writeNoteWith((args) => client.action(api.functions.files.writeNote, args));
}

/**
 * The same save through any `files.writeNote`-shaped callable: the app passes `useWriteNote()`, so a meeting's note
 * goes through the gateway into the workspace object with `files.app-saves-in-objects` and through the control plane
 * otherwise, exactly as the editor's saves do.
 */
export function writeNoteWith(
  write: (args: { workspaceId: string; path: string; text: string; expectedEtag?: string }) => Promise<unknown>,
): ConvexGatewayOptions["writeNote"] {
  return async (args) => {
    const result = (await write({
      workspaceId: args.workspaceId,
      path: args.path,
      text: args.text,
      ...(args.expectedEtag === undefined ? {} : { expectedEtag: args.expectedEtag }),
    })) as { path: string };
    /*
      Tell the console its folder changed.

      This is the only write in the product that reaches somebody's bucket from
      outside the file browser, and until it said so the browser kept whatever
      listing it already had for the folder — one that is now missing a file.
      Announced *after* the action resolves, so a failed write announces
      nothing; see `bucketWrites.ts` for why this is a bus and not a call, and
      why it carries the path rather than the text.
    */
    announceBucketWrite({ workspaceId: args.workspaceId, path: result.path });
    return result;
  };
}

/**
 * The `readNote` call, bound to a Convex client — `writeNoteThrough`'s pair,
 * and the only line that knows this action's name.
 */
export function readNoteThrough(client: {
  action: (reference: unknown, args: unknown) => Promise<unknown>;
}): NonNullable<ConvexGatewayOptions["readNote"]> {
  return async (args) =>
    (await client.action(api.functions.files.readNote, {
      workspaceId: args.workspaceId,
      path: args.path,
    })) as { path: string; text: string; etag: string; encrypted?: boolean; readOnly?: boolean };
}
