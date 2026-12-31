import type { personalGrants } from "@context/sdk/personalGrants";
import { memberOf, type GrantSummary, type WorkspaceSummary } from "./summaries";

export function personalId(workspaces?: WorkspaceSummary[]) {
  const own = memberOf(workspaces).filter(w => w.kind === "personal" && w.role === "owner");
  return own.length === 1 ? own[0]!.workspaceId : null;
}

// Undefined entries retain the retry-capable personal listing. Empty
// arrays are conclusive only for a complete, current personal snapshot.
export function personalLists(
  live: WorkspaceSummary[] | undefined,
  checks: WorkspaceSummary[] | undefined,
  answer: ReturnType<typeof personalGrants.byWorkspace>,
) {
  const lists = new Map<string, GrantSummary[]>();
  const id = personalId(live);
  if (!answer || !id || id !== personalId(checks)) return lists;
  const own = checks?.find(w => w.workspaceId === id);
  const pending = own?.removalWorkspaces;
  // Older servers and a full queue cannot identify the affected workspaces.
  if (own?.connectionRemovalPending !== false &&
      (own?.connectionRemovalPending !== true || !pending?.length)) return lists;
  const grants = answer.grants as GrantSummary[];
  const checked = new Map(memberOf(checks).map(w => [w.workspaceId, w]));
  for (const w of memberOf(live)) {
    if (pending?.includes(w.workspaceId) || answer.missing.has(w.workspaceId)) continue;
    const proof = checked.get(w.workspaceId);
    if (proof?.role !== w.role) continue;
    lists.set(w.workspaceId, grants.filter(g => g.workspaceId === w.workspaceId));
  }
  return lists;
}
