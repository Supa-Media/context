/**
 * The app's one whole-note save: through the gateway into the note's workspace object (`gatewayNoteWrite.ts`; the
 * flag `files.app-saves-in-objects` launched to everyone on 2026-12-07), and the control plane's `files.writeNote`
 * only when the workspace's slug is not known (a list that answered without it) or when the gateway answers 409
 * `not_object` (decided by the owner, 2026-11-24; `docs/decisions/storage-and-credentials/app-saves-through-gateway.md`).
 * A refusal, a failed grant or a failed slug read is a failed save the outbox retries or parks, never the control
 * plane's save (2026-12-31, SUPA-93).
 *
 * The same callable `useAction(api.functions.files.writeNote)` hands back, so every caller (the editor, the offline
 * outbox's drain, folder lists, the browse pane's tasks, the admin AI notes, a locked note's envelope, a meeting's
 * note) swaps one line and nothing past it changes. Removing a note's lock stays on `files.removeNoteEncryption`. Its identity is stable: what it reads changes through a ref, so effects that list it do not re-run.
 *
 * The slugs are read when a save is made (`saveRouteReader`), never subscribed to on render.
 */

import { useCallback, useRef } from "react";
import { useAction, useConvex } from "convex/react";
import { isSheetPath } from "@context/shared/src/fileKinds.cjs";
import { api } from "@context/convex/_generated/api";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { sameAccountCheck } from "../../offline/account";
import { MCP_ENDPOINT } from "../placeholderData";
import { noteWriteUrl, writeNoteThroughGateway } from "./gatewayNoteWrite";

type WriteNoteAction = ReturnType<typeof useAction<typeof api.functions.files.writeNote>>;

/**
 * The save, given what it reads: the Convex action, the slug of each workspace, and the grant.
 * Apart from the hook so a test can drive it with no React and no Convex.
 */
export function gatewayFirstWriter(deps: {
  action: WriteNoteAction;
  /** The slug of the save's own workspace (`saveRouteReader`); none sends the save to the control plane, and a read that fails rejects. */
  route: (workspaceId: string) => Promise<{ slug: string | null }>;
  token: (workspaceId: string, refresh: false | { rejected: string }) => Promise<string>;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}): WriteNoteAction {
  return (async (args: Parameters<WriteNoteAction>[0]) => {
    // Asked for this save's own workspace, so two saves at once can never be addressed by each other's slug.
    /*
      The gateway saves Markdown and sheets (`noteWriteRoute.js` hands anything else back as `not_object`), so any
      other file goes straight to the control plane: asking first only added a round trip to every save of one.
    */
    const askGateway = (args.path.toLowerCase().endsWith(".md") || isSheetPath(args.path)) && (typeof globalThis.fetch === "function" || deps.fetchImpl !== undefined);
    const route = askGateway ? await deps.route(args.workspaceId) : null;
    const url = route != null ? noteWriteUrl(deps.endpoint ?? MCP_ENDPOINT, route.slug) : null;
    if (url !== null) {
      const written = await writeNoteThroughGateway({
        url,
        token: (refresh) => deps.token(args.workspaceId, refresh),
        workspaceId: args.workspaceId,
        path: args.path,
        text: args.text,
        ...(args.onlyCurrent ? { onlyCurrent: true, expectedNoteId: args.expectedNoteId } : {}),
        ...(args.expectedEtag === undefined ? {} : { expectedEtag: args.expectedEtag }),
        ...(args.pressedAt === undefined ? {} : { pressedAt: args.pressedAt }),
        ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
      });
      if (written !== null) return written as Awaited<ReturnType<WriteNoteAction>>;
    }
    return await deps.action(args);
  }) as WriteNoteAction;
}

/** How long one answer about the slugs is used before it is asked again. */
export const SAVE_ROUTE_TTL_MS = 60_000;

/**
 * Each workspace's slug, asked of the control plane once a minute at most and only when a save is made: a one-off
 * read through the client, so a screen that never saves subscribes to nothing. A read that fails rejects and
 * poisons nothing, so the save is retried or queued rather than sent to the control plane (2026-12-31, SUPA-93);
 * a list that answered without this workspace means no slug, and the control plane takes the save.
 */
export function saveRouteReader(read: () => Promise<{ slugs: Map<string, string> }>, now = () => Date.now()) {
  let held: { at: number; slugs: Map<string, string> } | null = null;
  let pending: Promise<void> | null = null;
  const refresh = () => {
    pending ??= read()
      .then((answer) => {
        held = { at: now(), ...answer };
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
  return async (workspaceId: string): Promise<{ slug: string | null }> => {
    if (held === null || now() - held.at > SAVE_ROUTE_TTL_MS) await refresh();
    return { slug: held?.slugs.get(workspaceId) ?? null };
  };
}

export function useWriteNote(): WriteNoteAction {
  const action = useAction(api.functions.files.writeNote);
  const client = useConvex();
  const mintGrant = useConsoleGrant();
  const now = useRef({ action, client, mintGrant });
  now.current = { action, client, mintGrant };
  const writer = useRef<WriteNoteAction | null>(null);
  const sameAccount = useRef(sameAccountCheck()).current;
  if (writer.current === null) {
    const route = saveRouteReader(async () => {
      const convex = now.current.client;
      const workspaces = await convex.query(api.functions.workspaces.listMyWorkspaces, {});
      return { slugs: new Map(workspaces.map((workspace) => [workspace.workspaceId as string, workspace.slug])) };
    });
    writer.current = gatewayFirstWriter({
      action: (async (args: Parameters<WriteNoteAction>[0]) => {
        sameAccount();
        return await now.current.action(args);
      }) as WriteNoteAction,
      route,
      token: async (workspaceId, refresh) => {
        sameAccount();
        const grant = await now.current.mintGrant({ workspaceId: workspaceId as Parameters<WriteNoteAction>[0]["workspaceId"] }, refresh);
        sameAccount();
        return grant.accessToken;
      },
    });
  }
  return useCallback(((args: Parameters<WriteNoteAction>[0]) => writer.current!(args)) as WriteNoteAction, []);
}
