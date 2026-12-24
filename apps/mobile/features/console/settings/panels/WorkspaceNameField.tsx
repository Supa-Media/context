import { useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { EditRow } from "../rows/EditRow";

/**
 * The owner's Name row on Settings › General.
 *
 * The address (`@slug`) is not this: it is the stable name people type and
 * links point at, and `setWorkspaceDisplayName` never moves it.
 *
 * Mounted only where a backend is (see `OverviewPanel`), because `useMutation`
 * throws without one.
 */
export function WorkspaceNameField({ workspaceId, name }: { workspaceId: string; name: string }) {
  const rename = useMutation(api.functions.workspaces.setWorkspaceDisplayName);
  return (
    <EditRow
      icon="home"
      title="Name"
      label="Workspace name"
      value={name}
      empty="A workspace needs a name."
      maxLength={80}
      buttonLabel="Change this workspace's name"
      onSave={(displayName) => rename({ workspaceId: workspaceId as Id<"workspaces">, displayName })}
      fieldTestID="overview-name"
    />
  );
}
