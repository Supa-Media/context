/**
 * The note calls `createConvexGateway` takes (`convexGateway.ts`): a save, the trash and the read. Apart so the writer
 * stays testable with no Convex.
 */

import { api } from "@context/convex/_generated/api";
import { announceBucketWrite } from "../console/files/bucketWrites";
import type { ConvexGatewayOptions } from "./convexGateway";

/** The trash through `useEntryMoves()`, telling the console its folder changed, as a save does. */
export function trashNoteWith(
  trash: (args: { workspaceId: string; path: string; expectedEtag?: string }) => Promise<unknown>,
): NonNullable<ConvexGatewayOptions["trashNote"]> {
  return async (args) => {
    await trash(args);
    announceBucketWrite({ workspaceId: args.workspaceId, path: args.path });
  };
}

/**
 * The save: the app passes `useWriteNote()`, so a meeting's note goes through the gateway into the workspace object, as the
 * editor's saves do.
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
