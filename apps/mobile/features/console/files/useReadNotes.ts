/**
 * The app's batch note read (the offline copy, a folder List, the console's own batches): the gateway's
 * `POST /files/read-many` (`gatewayNoteRead.ts`), read in the workspace's object. The control plane reads no note for
 * the app (SUPA-93, 2026-12-31): until 2026-12-02 every batch went through it, 91.3 of the 95.8 GB of its egress that
 * cycle.
 *
 * One result per path asked, in the order asked; a path the gateway did not answer is left out, which every caller
 * counts as not done. The callable has a stable identity.
 */

import { useCallback, useRef } from "react";
import { useConvex } from "convex/react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../placeholderData";
import { noteReadManyUrl, readNotesThroughGateway, type GatewayBatchRead } from "./gatewayNoteRead";
import { throughReach } from "./pinnedReach";
import { myWorkspaces } from "./readRoute";
import { noGateway } from "./useReadNote";

export type ReadNotes = (args: { workspaceId: Id<"workspaces">; paths: string[]; plain?: boolean }) => Promise<{ kind: "notes"; results: GatewayBatchRead[] }>;

/** The batch read, given the slug of each workspace and the grant. Apart from the hook so a test can drive it. */
export function gatewayBatchReader(deps: {
  route: (workspaceId: string) => Promise<{ slug: string | null }>;
  token: (workspaceId: string, refresh: false | { rejected: string }) => Promise<string>;
  /** As `gatewayReader`'s. */
  key?: object | null;
  workspaces?: () => ReturnType<typeof myWorkspaces>;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}): ReadNotes {
  return async (args) => {
    if (args.paths.length === 0) return { kind: "notes", results: [] };
    const { slug } = await deps.route(args.workspaceId);
    const read = await throughReach({ key: deps.key, mint: deps.token, workspaces: deps.workspaces ?? (async () => []) }, { workspaceId: args.workspaceId, slug }, async (at) => {
      const url = noteReadManyUrl(deps.endpoint ?? MCP_ENDPOINT, at.slug);
      if (url === null) throw noGateway();
      return await readNotesThroughGateway({
        url,
        token: at.token,
        paths: args.paths,
        ...(args.plain === true ? { plain: true } : {}),
        ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
      });
    });
    const byPath = new Map(read.map((result) => [result.path, result]));
    return { kind: "notes", results: args.paths.flatMap((path) => byPath.get(path) ?? []) };
  };
}

/** The app's batch note read. */
export function useReadNotes(): ReadNotes {
  const mintGrant = useConsoleGrant();
  const client = useConvex();
  const now = useRef({ client, mintGrant });
  now.current = { client, mintGrant };
  const reader = useRef<ReadNotes | null>(null);
  if (reader.current === null) {
    reader.current = gatewayBatchReader({
      key: client,
      workspaces: () => myWorkspaces(now.current.client),
      // The console grant already addresses the workspace. No workspace-list lookup per hook.
      route: async () => ({ slug: null }),
      token: async (workspaceId, refresh) => (await now.current.mintGrant({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken,
    });
  }
  return useCallback<ReadNotes>((args) => reader.current!(args), []);
}
