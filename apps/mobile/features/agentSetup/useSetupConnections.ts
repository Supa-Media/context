import type { Id } from "@context/convex/_generated/dataModel";
import { useObjectAccess } from "../access/useObjectAccess";
import type { ConsoleRoute } from "../console/nav";
import { isOwnClient, type GrantFacts } from "../onboarding/tools";

type Context = { id: string; pinned?: boolean; role: string; kind: string };
type Connection = GrantFacts & { workspaceId: string; machine: boolean | null };

/** Owner-wide management views still need other members' grants and removal progress. */
export function needsGrantLists(route: ConsoleRoute, settings: string | null, mapOpen: boolean) {
  return settings !== null || mapOpen || (route.kind === "app" && (route.section === "map" || route.section === "connections"));
}

/**
 * Only for the viewer's setup. The person socket admits only its pinned user.
 * The topic caps the answer at 200 for the entire account. A full page or an
 * older object missing machine classification cannot answer the welcome.
 */
export function useSetupConnections(contexts: readonly Context[]) {
  const joined = contexts.filter(c => !c.pinned);
  const own = joined.filter(c => c.kind === "personal" && c.role === "owner");
  const personal = own.length === 1 ? own[0]!.id as Id<"workspaces"> : null;
  const { served, pending, rows } = useObjectAccess<Connection[]>("person", personal, "connections");
  if (personal === null || !served || !Array.isArray(rows) || rows.length >= 200) {
    return { fallback: personal === null || !pending, grants: undefined };
  }
  const ids = new Set(joined.map(c => c.id));
  const active = rows.filter(row => row.status === "active" && ids.has(row.workspaceId) && !isOwnClient(row.clientId));
  if (active.some(row => typeof row.machine !== "boolean")) return { fallback: true, grants: undefined };
  return { fallback: false, grants: active.map(row => ({ ...row, isMine: true, mine: true, machine: row.machine === true })) };
}
