import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useAction, useConvex } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { FlatRow } from "../console/settings/panels/FlatRows";
import type { useBackupStatus } from "./useBackupStatus";

/**
 * Delete the backup (board 2): a one-way step, asked twice. The first press
 * only asks; the second, the solid red button, deletes. Flat, as the settings
 * pages are (R10): a row with a quiet "Delete…" and no card. On the Mac app this Mac's backup is turned off and started over
 * first, so it does not copy into what was just deleted; anywhere else the
 * second ask says to turn it off there. The erasing itself runs on the server
 * (`messagesExport.deleteBackup`).
 */
export function DeleteBackup(props: { workspaceId: string; backup: ReturnType<typeof useBackupStatus> }) {
  // No client above it (a screen drawn from fixtures): nothing to ask, so nothing is drawn.
  return useConvex() === undefined ? null : <DeleteBackupRow {...props} />;
}

/** The second ask's words: where the backup goes on, said before it is too late. */
export function deleteSecondLine(onThisMac: boolean): string {
  return onThisMac
    ? "Every text and picture copied, for good, and this Mac stops backing up. Press again to delete."
    : "Every text and picture copied, for good. A Mac still backing up goes on copying new texts: turn it off there first. Press again to delete.";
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

  const busy = state === "deleting" || state === "deleted";
  return (
    <FlatRow
      icon="trash"
      title={<Text variant="rowTitle">{state === "deleting" ? "Deleting…" : "Delete the backup"}</Text>}
      sub={
        <Text variant="rowSub" testID="messages-delete-line">
          {state === "deleted"
            ? "Deleted. What was copied is being erased now."
            : state === "failed"
              ? "Couldn't delete it. Try again."
              : armed
                ? deleteSecondLine(forget !== null)
                : "Every text and picture copied from your Macs. Download messages first if you want to keep a copy."}
        </Text>
      }
      control={
        <View style={styles.controls}>
          {armed && !busy ? (
            <Button label="Keep it" kind="quiet" size="sm" onPress={() => setArmed(false)} testID="messages-delete-keep" />
          ) : null}
          <Button
            label={armed ? "Delete" : "Delete…"}
            kind={armed ? "primary" : "quiet"}
            tone={armed ? "danger" : undefined}
            size="sm"
            disabled={busy}
            onPress={() => (armed ? void act() : setArmed(true))}
            testID={armed ? "messages-delete-confirm" : "messages-delete"}
          />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  controls: { flexDirection: "row", gap: 8 },
});
