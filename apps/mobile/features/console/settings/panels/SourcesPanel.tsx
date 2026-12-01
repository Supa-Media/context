import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { GoogleConnectionsCard } from "../../google/GoogleConnectionsCard";
import { LiveOldCopies } from "../../google/LiveOldCopies";
import { selectedContext, type ConsoleData } from "../../types";
import { WorkspaceRefusalCard } from "./PanelHead";

/**
 * Mail and calendar: the Google accounts the AI reads and, while the owner has
 * not answered, the Old copies row. There is no per-account forwarding address
 * (Dev, 2026-12-01), so nothing here advertises one.
 *
 * `GoogleConnectionsCard` draws Add and Disconnect only with `googleActions`,
 * absent for anybody who is not the owner.
 */
export function SourcesPanel({ data }: { data: ConsoleData }) {
  const styles = useThemedStyles(makeStyles);
  const current = selectedContext(data);
  const personal = current?.kind === "personal";
  const [oldCopiesOpen, setOldCopiesOpen] = useState(false);
  const closeOldCopies = useCallback(() => setOldCopiesOpen(false), []);
  // Old copies are the owner's to answer, read from the server: never in the demo.
  const oldCopies = personal && current !== null && current.role === "owner" && !data.demo ? current.id : null;

  if (oldCopies !== null && oldCopiesOpen) {
    return <LiveOldCopies workspaceId={oldCopies} open onOpen={() => {}} onClose={closeOldCopies} />;
  }

  return (
    <>
      <Text variant="eyebrow" style={styles.head}>
        Mail and calendar
      </Text>

      {personal ? (
        <View style={styles.stack}>
          <GoogleConnectionsCard
            connections={data.googleConnections}
            actions={data.googleActions}
            loading={data.loading}
          />
          {oldCopies === null ? null : (
            <LiveOldCopies workspaceId={oldCopies} open={false} onOpen={() => setOldCopiesOpen(true)} onClose={() => {}} />
          )}
        </View>
      ) : (
        <WorkspaceRefusalCard title="Mail and calendar belong to a personal workspace">
          A shared workspace has no mailbox or calendar of its own.
          Notes reach it when someone moves them here.
        </WorkspaceRefusalCard>
      )}
    </>
  );
}

const makeStyles = (_colors: Colors) =>
  StyleSheet.create({
    head: { marginTop: space.x5, marginBottom: space.x2 },
    stack: { gap: space.x3 },
  });
