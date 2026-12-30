import type { personalGrants } from "@context/sdk/personalGrants";
import { memberOf, type GrantSummary, type WorkspaceSummary } from "./summaries";

export function personalId(workspaces?: WorkspaceSummary[]) {
  const own = memberOf(workspaces).filter(w => w.kind === "personal" && w.role === "owner");
  return own.length === 1 ? own[0]!.workspaceId : null;
}

// Undefined entries retain owner-wide management and retry controls. Empty
// arrays are conclusive only for a complete, current personal snapshot.
export function personalLists(
  live: WorkspaceSummary[] | undefined,
  checks: WorkspaceSummary[] | undefined,
  answer: ReturnType<typeof personalGrants.byWorkspace>,
) {
  const lists = new Map<string, GrantSummary[]>();
  const id = personalId(live);
  if (!id || id !== personalId(checks) ||
      checks?.find(w => w.workspaceId === id)?.connectionRemovalPending !== false) return lists;
  if (!answer) return lists;
  const grants = answer.grants as GrantSummary[];
  const checked = new Map(memberOf(checks).map(w => [w.workspaceId, w]));
  for (const w of memberOf(live)) {
    if (answer.missing.has(w.workspaceId)) continue;
    const proof = checked.get(w.workspaceId);
    if (proof?.role !== w.role || (w.role === "owner" && proof?.otherGrantHolders !== false)) continue;
    lists.set(w.workspaceId, grants.filter(g => g.workspaceId === w.workspaceId));
  }
  return lists;
}
