/**
 * The app's one note read for every reader outside the note browser (the search bar's preview, the note actions'
 * copy, mail threads, the map's peeks and follow-text, the admin AI notes): the gateway's `POST /files/read`
 * (`gatewayNoteRead.ts`), read in the note's workspace object. The control plane reads no note for the app
 * (SUPA-93, 2026-12-31).
 *
 * `peek` is for a reader that only looks at the words (a preview, a peek, follow-text, a copy): no editing history is
 * started for it, and no open or mail read is counted. A background edit needs that history without a read receipt.
 *
 * The callable has a stable identity: what it reads changes through a ref, so effects that list it do not re-run.
 * Only peeks use slugs, to distinguish addresses when merging in-flight requests. Ordinary opens already have a grant
 * minted for exactly the requested workspace.
 */

import { useCallback, useRef } from "react";
import { useConvex } from "convex/react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../placeholderData";
import { NOTE_READ_UNAVAILABLE, noteReadUrl, readNoteThroughGateway, type GatewayNoteRead } from "./gatewayNoteRead";
import { throughReach } from "./pinnedReach";
import { mySlugs, myWorkspaces, readRouteReader } from "./readRoute";
import { ConvexError } from "convex/values";

export { READ_ROUTE_TTL_MS, readRouteReader } from "./readRoute";

export type ReadNote = (args: { workspaceId: Id<"workspaces">; path: string }) => Promise<GatewayNoteRead>;

/** An address that is no web address: nothing to ask, and nothing said about the note. */
export const noGateway = () => new ConvexError({ code: "STORAGE_UNSAFE", message: NOTE_READ_UNAVAILABLE });

/** The read, given the slug of each workspace and the grant. Apart from the hook so a test can drive it with no React. */
export function gatewayReader(deps: {
  /** The slug of the read's own workspace (`readRouteReader`), or `null` when not known. */
  route: (workspaceId: string) => Promise<{ slug: string | null }>;
  token: (workspaceId: string, refresh: false | { rejected: string }) => Promise<string>;
  /** The client the pinned workspace's address is remembered for, and this person's workspaces (`pinnedReach.ts`). */
  key?: object | null;
  workspaces?: () => ReturnType<typeof myWorkspaces>;
  peek?: boolean;
  background?: boolean;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}): ReadNote {
  return async (args) => {
    // A workspace with no slug known is addressed by the grant alone, as the note browser's open is.
    const { slug } = await deps.route(args.workspaceId);
    return await throughReach({ key: deps.key, mint: deps.token, workspaces: deps.workspaces ?? (async () => []) }, { workspaceId: args.workspaceId, slug }, async (at) => {
      const url = noteReadUrl(deps.endpoint ?? MCP_ENDPOINT, at.slug);
      if (url === null) throw noGateway();
      return await readNoteThroughGateway({
        url,
        token: at.token,
        path: args.path,
        ...(deps.peek === true ? { peek: true } : {}),
        ...(deps.background === true ? { background: true } : {}),
        ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
      });
    });
  };
}

/** The app's note read; `peek` for a reader that only looks at the words. */
export function useReadNote(options: { peek?: boolean; background?: boolean } = {}): ReadNote {
  const client = useConvex();
  const mintGrant = useConsoleGrant();
  const now = useRef({ client, mintGrant });
  now.current = { client, mintGrant };
  const reader = useRef<ReadNote | null>(null);
  if (reader.current === null) {
    reader.current = gatewayReader({
      key: client,
      workspaces: () => myWorkspaces(now.current.client),
      route: options.peek ? readRouteReader(() => mySlugs(now.current.client)) : async () => ({ slug: null }),
      token: async (workspaceId, refresh) =>
        (await now.current.mintGrant({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken,
      ...(options.peek === true ? { peek: true } : {}),
      ...(options.background === true ? { background: true } : {}),
    });
  }
  return useCallback<ReadNote>((args) => reader.current!(args), []);
}
