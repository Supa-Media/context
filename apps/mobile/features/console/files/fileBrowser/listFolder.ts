/**
 * One folder from the workspace's object, through the gateway's `POST /files/tree`, and from nowhere else (SUPA-93,
 * 2026-12-31). The live tree's socket sends the same listing again when it changes (`useLiveTree.ts`).
 *
 * - A refusal is `FORBIDDEN`, or the grant's own, and the folder is cleared.
 * - No answer at all is the network's `TypeError`: the device's copy may stand in.
 * - Anything the gateway could not finish is `STORAGE_UNSAFE`, as for a note: it is asked again (`retryRead.ts`), what is
 *   drawn stays, and the device's copy does not stand in for it.
 */

import { readFolderListing } from "@context/sdk/noteDirectory";
import { ConvexError } from "convex/values";
import { isNotMember, postWithGrant } from "../../../offline/folderTransport";
import { treeUrl } from "../../../offline/gatewayTree";
import { throughReach, type ReachDeps } from "../pinnedReach";
import { noGateway } from "../useReadNote";

const unfinished = () => new ConvexError({ code: "STORAGE_UNSAFE", message: "This folder is still catching up. Try again in a moment." });

export async function listFolder(options: {
  reach: ReachDeps;
  endpoint: string;
  workspaceId: string;
  path: string;
  fetchImpl?: typeof fetch;
}) {
  const { reach, endpoint, workspaceId, path, fetchImpl } = options;
  return await throughReach(reach, { workspaceId, slug: null }, async ({ slug, token }) => {
    const url = treeUrl(endpoint, slug);
    if (url === null) throw noGateway();
    let answered = false;
    const page = await readFolderListing(path, async (body) => {
      const reply = await postWithGrant({
        url, body: JSON.stringify(body), retainDenial: true, throwNotMember: true, token,
        ...(fetchImpl === undefined ? {} : { fetchImpl }),
      });
      answered = reply !== null;
      if (reply?.status === 401 || reply?.status === 403) {
        throw new ConvexError({ code: "FORBIDDEN", message: "You can't open this folder." });
      }
      return reply;
    }).catch((error: unknown) => {
      if (error instanceof ConvexError || isNotMember(error)) throw error;
      throw unfinished();
    });
    if (page !== null) return page;
    throw answered ? unfinished() : new TypeError("Network request failed");
  });
}
