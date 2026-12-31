import { useMemo } from "react";
import { useConvex } from "convex/react";
import { ShareDialog } from "./ShareDialogEntry";
import { HandleProbe } from "./HandleProbe";
import type { ShareDialogProps } from "./props";
import type { MacSharingDoor } from "../fileBrowser/useMacSharing";
import { useMacGrants } from "./useMacGrants";
import { useShareGrants } from "./useShareGrants";

type Props = Omit<ShareDialogProps, "grants" | "grantStatus"> & {
  workspaceId: string | null;
  /** Set for a workspace on a Mac, whose list is read and written there instead. */
  mac?: MacSharingDoor;
};

/**
 * The share dialog with the note's own list, live (`useShareGrants`). Its own component so the subscription is
 * made only while the dialog is open. With no Convex client above it (a render outside the app's provider), it is
 * the dialog as it was before lists existed, rather than a crash.
 */
export function LiveShareDialog({ mac, ...props }: Props) {
  const convex = useConvex() as unknown;
  if (mac !== undefined) return <WithMacGrants {...props} mac={mac} />;
  if (convex === undefined || convex === null) {
    const { workspaceId: _workspaceId, ...rest } = props;
    return <ShareDialog {...rest} />;
  }
  return <WithGrants {...props} />;
}

const NOBODY: never[] = [];

/** No path of a note on a Mac goes to the control plane: no links, no website, no name looked up, nothing encrypted there. */
function WithMacGrants({ mac, workspaceId: _workspaceId, advanced: _advanced, footExtra: _footExtra, ...props }: Props & { mac: MacSharingDoor }) {
  const members = props.access?.members ?? NOBODY;
  const groups = props.groups ?? NOBODY;
  const grants = useMacGrants(mac, props.path, useMemo(() => ({ members, groups }), [members, groups]));
  const grantStatus = grants == null ? (grants === null ? "unavailable" : "loading") : undefined;
  return <ShareDialog {...props} shares={NOBODY} grants={grants ?? undefined} grantStatus={grantStatus} />;
}

function WithGrants({ workspaceId, ...props }: Omit<Props, "mac">) {
  const grants = useShareGrants(workspaceId, props.path);
  // Only a live owner needs the list. An absent list must never switch a second
  // recipient to the older link action while a successful save refreshes it.
  const needsList = workspaceId !== null && props.context?.viewerIsOwner === true;
  const grantStatus = needsList && grants == null
    ? (grants === null ? "unavailable" : "loading")
    : undefined;
  return <ShareDialog {...props} grants={grants ?? undefined} grantStatus={grantStatus} HandleProbe={HandleProbe} />;
}
