/**
 * The app's one note read for every reader outside the note browser (the search bar's preview, the note actions'
 * copy, mail threads, the map's peeks and follow-text, the admin AI notes): through the gateway's `POST /files/read`
 * (`gatewayNoteRead.ts`), read in the note's workspace object; the control plane's `files.readNote` only when the
 * gateway hands the read back (409 `not_object`, or no grant or address to send). Notes off Convex, part (b), approved
 * by the owner on 2026-11-29, launched to everyone on 2026-12-02 (Convex overage cut, PR 1): the flag
 * `files.app-reads-in-objects` is gone and this is every person's read.
 *
 * `peek` is for a reader that only looks at the words (a preview, a peek, follow-text, a copy): no editing history is
 * started for it, and no open or mail read is counted. A background edit needs that history without a read receipt.
 *
 * The same callable `useAction(api.functions.files.readNote)` hands back, with a stable identity: what it reads
 * changes through a ref, so effects that list it do not re-run. Only peeks use slugs, to distinguish addresses when merging in-flight requests.
 * Ordinary opens already have a grant minted for exactly the requested workspace.
 */

import { useCallback, useRef } from "react";
import { useAction, useConvex } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../placeholderData";
import { noteReadUrl, readNoteThroughGateway } from "./gatewayNoteRead";
import { mySlugs, readRouteReader } from "./readRoute";

export { READ_ROUTE_TTL_MS, readRouteReader } from "./readRoute";

type ReadNoteAction = ReturnType<typeof useAction<typeof api.functions.files.readNote>>;

/**
 * The read, given what it reads: the Convex action, the slug of each workspace, and the grant. Apart from the hook so
 * a test can drive it with no React and no Convex.
 */
export function gatewayFirstReader(deps: {
  action: ReadNoteAction;
  /** The slug of the read's own workspace (`readRouteReader`), or `null` when not known. */
  route: (workspaceId: string) => Promise<{ slug: string | null }>;
  token: (workspaceId: string, refresh: false | { rejected: string }) => Promise<string>;
  peek?: boolean;
  background?: boolean;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}): ReadNoteAction {
  return (async (args: Parameters<ReadNoteAction>[0]) => {
    const canFetch = typeof globalThis.fetch === "function" || deps.fetchImpl !== undefined;
    const route = canFetch ? await deps.route(args.workspaceId) : null;
    // A workspace with no slug known is addressed by the grant alone, as the note browser's open is.
    const url = route === null ? null : noteReadUrl(deps.endpoint ?? MCP_ENDPOINT, route.slug);
    if (url !== null) {
      const answer = await readNoteThroughGateway({
        url,
        token: (refresh) => deps.token(args.workspaceId, refresh),
        path: args.path,
        ...(deps.peek === true ? { peek: true } : {}),
        ...(deps.background === true ? { background: true } : {}),
        ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
      });
      if (answer !== null) return answer as Awaited<ReturnType<ReadNoteAction>>;
    }
    return await deps.action(args);
  }) as ReadNoteAction;
}

/** The app's note read; `peek` for a reader that only looks at the words. */
export function useReadNote(options: { peek?: boolean; background?: boolean } = {}): ReadNoteAction {
  const action = useAction(api.functions.files.readNote);
  const client = useConvex();
  const mintGrant = useConsoleGrant();
  const now = useRef({ action, client, mintGrant });
  now.current = { action, client, mintGrant };
  const reader = useRef<ReadNoteAction | null>(null);
  if (reader.current === null) {
    const route = options.peek ? readRouteReader(() => mySlugs(now.current.client)) : async () => ({ slug: null });
    reader.current = gatewayFirstReader({
      action: ((args: Parameters<ReadNoteAction>[0]) => now.current.action(args)) as ReadNoteAction,
      route,
      token: async (workspaceId, refresh) =>
        (await now.current.mintGrant({ workspaceId: workspaceId as Parameters<ReadNoteAction>[0]["workspaceId"] }, refresh)).accessToken,
      ...(options.peek === true ? { peek: true } : {}),
      ...(options.background === true ? { background: true } : {}),
    });
  }
  return useCallback(((args: Parameters<ReadNoteAction>[0]) => reader.current!(args)) as ReadNoteAction, []);
}
