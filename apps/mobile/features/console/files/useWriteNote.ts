/**
 * The app's one whole-note save: through the gateway into the note's workspace object (`gatewayNoteWrite.ts`), and never
 * through the control plane (SUPA-93, 2027-01-01; `docs/decisions/storage-and-credentials/app-saves-through-gateway.md`).
 * Every caller uses it: the editor, the offline outbox's drain, folder lists, the browse pane's tasks, the admin AI notes, a
 * locked note's envelope and taking its lock off (`unlock`), and a meeting's note. Its identity is stable: what it reads
 * changes through a ref, so effects that list it do not re-run.
 *
 * The slug is read when a save is made (`saveRouteReader`), never subscribed to on render.
 */

import { useCallback, useRef } from "react";
import { ConvexError } from "convex/values";
import { useConvex } from "convex/react";
import { NOT_ON_THIS_MAC } from "./device/deviceWords";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { sameAccountCheck } from "../../offline/account";
import { MCP_ENDPOINT } from "../placeholderData";
import { noteWriteUrl, writeNoteThroughGateway, type GatewayWritten } from "./gatewayNoteWrite";

/** One whole-note save. No `expectedEtag` is a create. */
export type WriteNote = (args: {
  workspaceId: Id<"workspaces">;
  path: string;
  text: string;
  expectedEtag?: string;
  /** A link's new note: when it was pressed (`offline/linkedCreate.ts`). */
  pressedAt?: number;
  onlyCurrent?: boolean;
  expectedNoteId?: string;
  /** "Remove encryption", and nothing else. */
  unlock?: boolean;
}) => Promise<GatewayWritten>;

/** The save, given the slug of each workspace and the grant. Apart from the hook so a test can drive it with no React. */
export function gatewayWriter(deps: {
  /** The save's own workspace (`saveRouteReader`). No slug is a workspace this person is not in; a read that fails rejects. */
  route: (workspaceId: string) => Promise<{ slug: string | null; local?: boolean }>;
  token: (workspaceId: string, refresh: false | { rejected: string }) => Promise<string>;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}): WriteNote {
  return async (args) => {
    // Asked for this save's own workspace, so two saves at once can never be addressed by each other's slug.
    const route = await deps.route(args.workspaceId);
    // Notes hosted on a Mac are saved there, by the browser that opened them. Their words are never sent here instead.
    if (route.local === true) throw new ConvexError({ code: "NOT_AVAILABLE", message: NOT_ON_THIS_MAC });
    const url = noteWriteUrl(deps.endpoint ?? MCP_ENDPOINT, route.slug);
    if (url === null) throw new ConvexError({ code: "WORKSPACE_NOT_FOUND", message: "You can't reach this workspace any more, so this was not saved." });
    return await writeNoteThroughGateway({
      url,
      token: (refresh) => deps.token(args.workspaceId, refresh),
      workspaceId: args.workspaceId,
      path: args.path,
      text: args.text,
      ...(args.onlyCurrent ? { onlyCurrent: true, expectedNoteId: args.expectedNoteId } : {}),
      ...(args.expectedEtag === undefined ? {} : { expectedEtag: args.expectedEtag }),
      ...(args.pressedAt === undefined ? {} : { pressedAt: args.pressedAt }),
      ...(args.unlock ? { unlock: true } : {}),
      ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
    });
  };
}

/** How long one answer about a workspace is used before it is asked again. */
export const SAVE_ROUTE_TTL_MS = 60_000;

export interface SaveRoute {
  slug: string | null;
  local?: boolean;
}

/**
 * One workspace's slug and whether a Mac keeps it, asked once a minute at most and only when a save is made: a one-off read
 * through the client, so a screen that never saves subscribes to nothing. Asked for the save's own workspace, never looked
 * up in the whole list, which stops at a hundred. A read that fails rejects and is not kept, so the save is sent again.
 */
export function saveRouteReader(read: (workspaceId: string) => Promise<SaveRoute>, now = () => Date.now()) {
  const held = new Map<string, { at: number; answer: SaveRoute }>();
  const pending = new Map<string, Promise<SaveRoute>>();
  return async (workspaceId: string): Promise<SaveRoute> => {
    const kept = held.get(workspaceId);
    if (kept !== undefined && now() - kept.at <= SAVE_ROUTE_TTL_MS) return kept.answer;
    const asked = pending.get(workspaceId) ?? read(workspaceId)
      .then((answer) => {
        // No slug is not kept: a person can join a workspace at any moment.
        if (answer.slug !== null) held.set(workspaceId, { at: now(), answer });
        return answer;
      })
      .finally(() => pending.delete(workspaceId));
    pending.set(workspaceId, asked);
    return await asked;
  };
}

export function useWriteNote(): WriteNote {
  const client = useConvex();
  const mintGrant = useConsoleGrant();
  const now = useRef({ client, mintGrant });
  now.current = { client, mintGrant };
  const writer = useRef<WriteNote | null>(null);
  const sameAccount = useRef(sameAccountCheck()).current;
  if (writer.current === null) {
    const route = saveRouteReader(async (workspaceId) => {
      const workspaces = await now.current.client.query(api.functions.workspaces.listMyWorkspaces, { workspaceId: workspaceId as Id<"workspaces"> });
      const mine = workspaces.find((workspace) => workspace.workspaceId === workspaceId);
      return { slug: mine?.slug ?? null, ...(mine?.hosting === "local" ? { local: true } : {}) };
    });
    writer.current = gatewayWriter({
      route,
      token: async (workspaceId, refresh) => {
        sameAccount();
        const grant = await now.current.mintGrant({ workspaceId: workspaceId as Id<"workspaces"> }, refresh);
        sameAccount();
        return grant.accessToken;
      },
    });
  }
  return useCallback<WriteNote>((args) => writer.current!(args), []);
}
