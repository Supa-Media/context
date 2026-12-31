import type { Id } from "@context/convex/_generated/dataModel";
import { personalGrants } from "@context/sdk/personalGrants";
import { useObjectAccess } from "../access/useObjectAccess";
import type { ConsoleRoute } from "../console/nav";
import { isOwnClient } from "../onboarding/tools";

type Context = { id: string; pinned?: boolean; role: string; kind: string };

/** The map and settings show the signed-in person’s connections. */
export function needsGrantLists(route: ConsoleRoute, settings: string | null, mapOpen: boolean) {
  return settings !== null || mapOpen || (route.kind === "app" && (route.section === "map" || route.section === "connections"));
}

/**
 * Setup watches one workspace. The welcome checks all joined workspaces.
 * Share the management socket and its completeness checks for both.
 */
export function useSetupConnections(contexts: readonly Context[], target?: string) {
  const joined = contexts.filter(c => !c.pinned);
  const own = joined.filter(c => c.kind === "personal" && c.role === "owner");
  const personal = own.length === 1 ? own[0]!.id as Id<"workspaces"> : null;
  const { served, pending, rows } = useObjectAccess(personalGrants.side, personal, personalGrants.topic);
  const answer = personal && served ? personalGrants.byWorkspace(rows) : undefined;
  const ids = new Set(joined.filter(c => target === undefined || target === c.id).map(c => c.id));
  if (!answer || [...ids].some(id => answer.missing.has(id))) {
    return { fallback: personal === null || !pending, grants: undefined };
  }
  const active = answer.grants.filter(row => ids.has(row.workspaceId) && !isOwnClient(row.clientId));
  return { fallback: false, grants: active.map(row => ({ ...row, mine: true, machine: row.isMachine })) };
}
