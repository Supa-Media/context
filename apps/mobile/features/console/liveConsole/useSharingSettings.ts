import type { Id } from "@context/convex/_generated/dataModel";
import { useGroups } from "../groups/useGroups";
import { useShares } from "../shares/useShares";

/** Only the Sharing settings page needs the full owner lists. Per-note grants
 * and their removal controls come from the note's own share list. */
export function useSharingSettings(id: Id<"workspaces"> | null, role: string | undefined, open: boolean) {
  const workspaceId = open ? id : null;
  const shares = useShares({ workspaceId, role });
  const groups = useGroups({ workspaceId, role });
  return { shares, groups };
}
