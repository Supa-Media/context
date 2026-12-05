/**
 * The app's batch note read (the offline copy, a folder List, the console's own batches): through the gateway's
 * `POST /files/read-many` (`gatewayNoteRead.ts`), read in the workspace's object, and the control plane's
 * `files.readNotes` only for the paths the gateway hands back, or for the whole batch when it hands back the batch
 * (409 `not_object`, no grant or address to send).
 *
 * Until 2026-12-02 every batch went to `files.readNotes`, which carried every body through Convex:
 * `files.runFileOperation` was 91.3 of the 95.8 GB of Convex egress that cycle (Convex overage cut, PR 1).
 *
 * The same callable `useAction(api.functions.files.readNotes)` hands back, with a stable identity, and the same answer:
 * one result per path asked, in the order asked.
 */

import { useCallback, useRef } from "react";
import { useAction, useConvex } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../placeholderData";
import { noteReadManyUrl, readNotesThroughGateway } from "./gatewayNoteRead";
import { mySlugs, readRouteReader } from "./readRoute";

type ReadNotesAction = ReturnType<typeof useAction<typeof api.functions.files.readNotes>>;
type ReadNotesAnswer = Awaited<ReturnType<ReadNotesAction>>;

/**
 * The batch read, given what it reads: the Convex action, the slug of each workspace, and the grant. Apart from the
 * hook so a test can drive it with no React and no Convex.
 */
export function gatewayFirstBatchReader(deps: {
  action: ReadNotesAction;
  route: (workspaceId: string) => Promise<{ slug: string | null }>;
  token: (workspaceId: string, refresh: false | { rejected: string }) => Promise<string>;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}): ReadNotesAction {
  return (async (args: Parameters<ReadNotesAction>[0]) => {
    const canFetch = typeof globalThis.fetch === "function" || deps.fetchImpl !== undefined;
    const route = canFetch && args.paths.length > 0 ? await deps.route(args.workspaceId) : null;
    const url = route === null ? null : noteReadManyUrl(deps.endpoint ?? MCP_ENDPOINT, route.slug);
    if (url === null) return await deps.action(args);
    const answer = await readNotesThroughGateway({
      url,
      token: (refresh) => deps.token(args.workspaceId, refresh),
      paths: args.paths,
      ...(args.plain === true ? { plain: true } : {}),
      ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
    });
    if (answer === null) return await deps.action(args);
    const rest = answer.notServed.length === 0 ? [] : (await deps.action({ ...args, paths: answer.notServed })).results;
    const byPath = new Map<string, unknown>();
    for (const result of answer.read) byPath.set(result.path, result);
    for (const result of rest) if (!byPath.has(result.path)) byPath.set(result.path, result);
    // In the order asked, one per path, as `files.readNotes` answers; a path neither side answered is left out, which
    // every caller already counts as not done.
    const results = args.paths.flatMap((path) => (byPath.has(path) ? [byPath.get(path)] : []));
    return { kind: "notes", results } as unknown as ReadNotesAnswer;
  }) as ReadNotesAction;
}

/** The app's batch note read. */
export function useReadNotes(): ReadNotesAction {
  const action = useAction(api.functions.files.readNotes);
  const client = useConvex();
  const mintGrant = useConsoleGrant();
  const now = useRef({ action, client, mintGrant });
  now.current = { action, client, mintGrant };
  const reader = useRef<ReadNotesAction | null>(null);
  if (reader.current === null) {
    reader.current = gatewayFirstBatchReader({
      action: ((args: Parameters<ReadNotesAction>[0]) => now.current.action(args)) as ReadNotesAction,
      route: readRouteReader(() => mySlugs(now.current.client)),
      token: async (workspaceId, refresh) =>
        (await now.current.mintGrant({ workspaceId: workspaceId as Parameters<ReadNotesAction>[0]["workspaceId"] }, refresh)).accessToken,
    });
  }
  return useCallback(((args: Parameters<ReadNotesAction>[0]) => reader.current!(args)) as ReadNotesAction, []);
}
