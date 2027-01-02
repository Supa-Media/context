import { useMemo } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { canManageShares, type ShareActions, type SharesView } from "./shares";
import { useWorkspaceLinks } from "./useWorkspaceLinks";

/** The Sharing settings page's list of links: an owner's to see and take back, and asked for by nobody else. */
export function useShares(options: {
  workspaceId: Id<"workspaces"> | null;
  /** The caller's role in that context, or `undefined` while it is unknown. */
  role: string | undefined;
}): SharesView {
  const { workspaceId, role } = options;
  const asked = canManageShares(role) ? workspaceId : null;
  const { links, pending, end } = useWorkspaceLinks(asked);

  // Absent, not disabled, and absent as a whole object. See `shares.ts` and `types.ts#StorageActions`.
  const actions = useMemo<ShareActions | undefined>(() => (asked === null ? undefined : { revoke: end }), [asked, end]);

  return {
    shares: links?.slice() ?? [],
    actions,
    loading: asked !== null && links === undefined && pending,
    failure:
      asked !== null && links === undefined && !pending
        ? { headline: "We couldn't load the links you have shared", next: "They still work. Try again in a moment." }
        : null,
    readOnlyReason:
      workspaceId === null || actions !== undefined
        ? undefined
        : "Only an owner of this context can see or revoke the links shared from it.",
  };
}
