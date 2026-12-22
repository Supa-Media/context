import { useEffect, useState } from "react";
import { View } from "react-native";
import { useAction, useConvex } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { RowNote } from "../console/settings/rows/SettingsRow";
import { readLine, type BackupRead } from "./view";

/** Reads listed at most; the history keeps two months, the page shows the newest. */
const SHOWN = 5;

/**
 * Who reads them, the history (board 2): the newest reads of the backup, each
 * a reader's name, a kind of read and when, from the records kept beside the
 * backup in the person's own bucket (`messagesExport.recentReads`, owner only).
 * Drawn under "Who can read them", beneath the rule it states.
 */
export function ReadHistory(props: { workspaceId: string }) {
  // No client above it (a screen drawn from fixtures): nothing to ask, so nothing is drawn.
  return useConvex() === undefined ? null : <ReadHistoryRows {...props} />;
}

function ReadHistoryRows({ workspaceId }: { workspaceId: string }) {
  const recentReads = useAction(api.functions.messagesExport.recentReads);
  const [reads, setReads] = useState<BackupRead[] | null>(null);

  useEffect(() => {
    let live = true;
    recentReads({ workspaceId: workspaceId as Id<"workspaces"> })
      .then((found) => live && setReads(Array.isArray(found) ? found : []))
      // A history that could not be read is left out rather than shown as empty.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [recentReads, workspaceId]);

  if (reads === null) return null;
  const now = Date.now();
  return (
    <View>
      {reads.length === 0 ? (
        <RowNote testID="messages-reads-none">No one has read them yet.</RowNote>
      ) : (
        reads.slice(0, SHOWN).map((read, index) => (
          <RowNote key={`${read.at}-${index}`} testID="messages-read">
            {readLine(read, now)}
          </RowNote>
        ))
      )}
    </View>
  );
}
