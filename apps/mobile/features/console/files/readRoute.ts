/**
 * Each workspace's slug, for addressing note peeks to `/@<slug>/files/read` (`useReadNote.ts`).
 */

import type { useConvex } from "convex/react";
import { api } from "@context/convex/_generated/api";

/** How long one answer about the slugs is used before it is asked again. */
export const READ_ROUTE_TTL_MS = 60_000;

/**
 * Each workspace's slug, asked of the control plane once a minute at most and only when a read is made. A slug that
 * cannot be had is `null`: the read is then addressed by the grant alone, as the note browser's open is.
 */
export function readRouteReader(read: () => Promise<{ slugs: Map<string, string> }>, now = () => Date.now()) {
  let held: { at: number; slugs: Map<string, string> } | null = null;
  let pending: Promise<void> | null = null;
  const refresh = () => {
    pending ??= read()
      .then((answer) => {
        held = { at: now(), slugs: answer.slugs };
      })
      .catch(() => {
        held = { at: now(), slugs: new Map() };
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
  return async (workspaceId: string): Promise<{ slug: string | null }> => {
    if (held === null || now() - held.at > READ_ROUTE_TTL_MS) await refresh();
    return { slug: held?.slugs.get(workspaceId) ?? null };
  };
}

/** One workspace this person reaches; `pinned` marks the one every account does. */
export type MyWorkspace = { workspaceId: string; slug: string; kind: string; pinned?: boolean };

/** The workspaces this person reaches, for `mySlugs` and `pinnedReach.ts`. */
export async function myWorkspaces(convex: ReturnType<typeof useConvex>): Promise<MyWorkspace[]> {
  return await convex.query(api.functions.workspaces.listMyWorkspaces, {});
}

/** The slugs of the workspaces this person is in, for `readRouteReader`. */
export async function mySlugs(convex: ReturnType<typeof useConvex>): Promise<{ slugs: Map<string, string> }> {
  const workspaces = await myWorkspaces(convex);
  return { slugs: new Map(workspaces.map((workspace) => [workspace.workspaceId as string, workspace.slug])) };
}

