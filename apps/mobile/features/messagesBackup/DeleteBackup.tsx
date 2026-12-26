import { useState } from "react";
import { useAction, useConvex } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsRow } from "../console/settings/rows/SettingsRow";
import type { useBackupStatus } from "./useBackupStatus";

/**
 * Delete the backup (board 2): a one-way step, so red, and asked
 * twice. On the Mac app this Mac's backup is turned off and started over
 * first, so it does not copy into what was just deleted; anywhere else the
 * second ask says to turn it off there. The erasing itself runs on the server
 * (`messagesExport.deleteBackup`).
 */
export function DeleteBackup(props: { workspaceId: string; backup: ReturnType<typeof useBackupStatus> }) {
  // No client above it (a screen drawn from fixtures): nothing to ask, so nothing is drawn.
  return useConvex() === undefined ? null : <DeleteBackupRow {...props} />;
}

/** The second ask's words: where the backup goes on, said before it is too late. */
export function deleteSecondLine(onThisMac: boolean, live = false): string {
  // This Mac copies nothing, and a Mac with the older app still may.
  if (live) return "This deletes every text and picture an earlier Mac app copied, for good. If another Mac still backs up, turn it off there first.";
  return onThisMac
    ? "This deletes every text and picture copied, for good, and this Mac stops backing up."
    : "This deletes every text and picture copied, for good. A Mac still backing up goes on copying new texts: turn it off there first.";
}

function DeleteBackupRow({ workspaceId, backup }: { workspaceId: string; backup: ReturnType<typeof useBackupStatus> }) {
  const remove = useAction(api.functions.messagesExport.deleteBackup);
  const [armed, setArmed] = useState(false);
  const [state, setState] = useState<"idle" | "deleting" | "deleted" | "failed">("idle");
  const forget = backup.forget;

  const act = async () => {
    setState("deleting");
    try {
      if (forget !== null) await forget();
      await remove({ workspaceId: workspaceId as Id<"workspaces"> });
      setState("deleted");
      setArmed(false);
    } catch {
      setState("failed");
    }
  };

  return (
    <>
      <SettingsRow
        icon="trash"
        title="Delete the backup"
        value={state === "deleted" ? "Deleted. What was copied is being erased now." : "Every text and picture copied"}
        valueTestID="messages-delete-line"
        control={
          armed || state === "deleted" ? null : (
            <RowButton tone="danger" label="Delete" accessibilityLabel="Delete the backup" onPress={() => setArmed(true)} testID="messages-delete" />
          )
        }
      />
      {armed ? (
        <RowDetail>
          <RowNote testID="messages-delete-warning">{deleteSecondLine(forget !== null, backup.status?.live !== undefined)}</RowNote>
          <RowButtons>
            <RowButton
              confirm
              label={state === "deleting" ? "Deleting" : "Delete"}
              accessibilityLabel="Delete the backup for good"
              disabled={state === "deleting"}
              onPress={() => void act()}
              testID="messages-delete-confirm"
            />
            <RowButton label="Cancel" disabled={state === "deleting"} onPress={() => setArmed(false)} testID="messages-delete-keep" />
          </RowButtons>
          {state === "failed" ? <RowProblem>Couldn't delete it. Try again.</RowProblem> : null}
        </RowDetail>
      ) : null}
    </>
  );
}
