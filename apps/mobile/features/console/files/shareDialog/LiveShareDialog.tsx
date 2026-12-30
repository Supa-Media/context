import { useConvex } from "convex/react";
import { ShareDialog } from "./ShareDialogEntry";
import { HandleProbe } from "./HandleProbe";
import type { ShareDialogProps } from "./props";
import { useShareGrants } from "./useShareGrants";

type Props = Omit<ShareDialogProps, "grants" | "grantStatus"> & { workspaceId: string | null };

/**
 * The share dialog with the note's own list, live (`useShareGrants`). Its own component so the subscription is
 * made only while the dialog is open. With no Convex client above it (a render outside the app's provider), it is
 * the dialog as it was before lists existed, rather than a crash.
 */
export function LiveShareDialog(props: Props) {
  const convex = useConvex() as unknown;
  if (convex === undefined || convex === null) {
    const { workspaceId: _workspaceId, ...rest } = props;
    return <ShareDialog {...rest} />;
  }
  return <WithGrants {...props} />;
}

function WithGrants({ workspaceId, ...props }: Props) {
  const grants = useShareGrants(workspaceId, props.path);
  // Only a live owner needs the list. An absent list must never switch a second
  // recipient to the older link action while a successful save refreshes it.
  const needsList = workspaceId !== null && props.context?.viewerIsOwner === true;
  const grantStatus = needsList && grants == null
    ? (grants === null ? "unavailable" : "loading")
    : undefined;
  return <ShareDialog {...props} grants={grants ?? undefined} grantStatus={grantStatus} HandleProbe={HandleProbe} />;
}
