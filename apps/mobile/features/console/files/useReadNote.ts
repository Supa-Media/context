/**
 * The app's one note read for every reader outside the note browser (the search bar's preview, the note actions'
 * copy, mail threads, the map's peeks and follow-text, the admin AI notes): through the gateway's `POST /files/read`
 * (`gatewayNoteRead.ts`), read in the note's workspace object, for a person with the flag
 * `files.app-reads-in-objects`; the control plane's `files.readNote` otherwise, or whenever the gateway hands the read
 * back (409 `not_object`, or no grant or address to send). Notes off Convex, part (b), approved by the owner on
 * 2026-11-29.
 *
 * Flag off is today's read, unchanged: the control plane's action with the same arguments, and nothing sent to the
 * gateway. The note browser's own open already asks the gateway first for everyone (`useFileActions.ts`); this flag
 * only moves the readers that still went straight to the control plane.
 *
 * `peek` is for a reader that only looks at the words (a preview, a peek, follow-text, a copy): no editing history is
 * started for it, and no open or mail read is counted. A reader that saves what it read, or reads mail, is not a peek.
 *
 * The same callable `useAction(api.functions.files.readNote)` hands back, with a stable identity: what it reads
 * changes through a ref, so effects that list it do not re-run. The flag and the slugs are read when a read is made,
 * once a minute at most, never subscribed to on render.
 */

import { useCallback, useRef } from "react";
import { useAction, useConvex } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../placeholderData";
import { noteReadUrl, readNoteThroughGateway } from "./gatewayNoteRead";

export const APP_READS_FLAG = "files.app-reads-in-objects";

type ReadNoteAction = ReturnType<typeof useAction<typeof api.functions.files.readNote>>;

/**
 * The read, given what it reads: the Convex action, whether the flag is on, the slug of each workspace, and the
 * grant. Apart from the hook so a test can drive it with no React and no Convex.
 */
export function gatewayFirstReader(deps: {
  action: ReadNoteAction;
  /** Whether this person's reads go to the gateway, and the slug of the read's own workspace (`readRouteReader`). */
  route: (workspaceId: string) => Promise<{ on: boolean; slug: string | null }>;
  token: (workspaceId: string, refresh: false | { rejected: string }) => Promise<string>;
  peek?: boolean;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}): ReadNoteAction {
  return (async (args: Parameters<ReadNoteAction>[0]) => {
    const canFetch = typeof globalThis.fetch === "function" || deps.fetchImpl !== undefined;
    const route = canFetch ? await deps.route(args.workspaceId) : null;
    // A workspace with no slug known is addressed by the grant alone, as the note browser's open is.
    const url = route?.on === true ? noteReadUrl(deps.endpoint ?? MCP_ENDPOINT, route.slug) : null;
    if (url !== null) {
      const answer = await readNoteThroughGateway({
        url,
        token: (refresh) => deps.token(args.workspaceId, refresh),
        path: args.path,
        ...(deps.peek === true ? { peek: true } : {}),
        ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
      });
      if (answer !== null) return answer as Awaited<ReturnType<ReadNoteAction>>;
    }
    return await deps.action(args);
  }) as ReadNoteAction;
}

/** How long one answer about the flag and the slugs is used before it is asked again. */
export const READ_ROUTE_TTL_MS = 60_000;

/**
 * Whether the person has the flag, and each workspace's slug, asked of the control plane once a minute at most and
 * only when a read is made. Off for anything unsure: no answer or an error.
 */
export function readRouteReader(read: () => Promise<{ flags: readonly string[]; slugs: Map<string, string> }>, now = () => Date.now()) {
  let held: { at: number; flags: readonly string[]; slugs: Map<string, string> } | null = null;
  let pending: Promise<void> | null = null;
  const refresh = () => {
    pending ??= read()
      .then((answer) => {
        held = { at: now(), ...answer };
      })
      .catch(() => {
        held = { at: now(), flags: [], slugs: new Map() };
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
  return async (workspaceId: string): Promise<{ on: boolean; slug: string | null }> => {
    if (held === null || now() - held.at > READ_ROUTE_TTL_MS) await refresh();
    return { on: held?.flags.includes(APP_READS_FLAG) === true, slug: held?.slugs.get(workspaceId) ?? null };
  };
}

/** The app's note read; `peek` for a reader that only looks at the words. */
export function useReadNote(options: { peek?: boolean } = {}): ReadNoteAction {
  const action = useAction(api.functions.files.readNote);
  const client = useConvex();
  const mintGrant = useConsoleGrant();
  const now = useRef({ action, client, mintGrant });
  now.current = { action, client, mintGrant };
  const reader = useRef<ReadNoteAction | null>(null);
  if (reader.current === null) {
    const route = readRouteReader(async () => {
      const convex = now.current.client;
      const [flags, workspaces] = await Promise.all([
        convex.query(api.functions.featureFlags.myFlags, {}),
        convex.query(api.functions.workspaces.listMyWorkspaces, {}),
      ]);
      return { flags, slugs: new Map(workspaces.map((workspace) => [workspace.workspaceId as string, workspace.slug])) };
    });
    reader.current = gatewayFirstReader({
      action: ((args: Parameters<ReadNoteAction>[0]) => now.current.action(args)) as ReadNoteAction,
      route,
      token: async (workspaceId, refresh) =>
        (await now.current.mintGrant({ workspaceId: workspaceId as Parameters<ReadNoteAction>[0]["workspaceId"] }, refresh)).accessToken,
      ...(options.peek === true ? { peek: true } : {}),
    });
  }
  return useCallback(((args: Parameters<ReadNoteAction>[0]) => reader.current!(args)) as ReadNoteAction, []);
}
