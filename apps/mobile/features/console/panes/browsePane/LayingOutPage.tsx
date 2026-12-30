import { StyleSheet, View } from "react-native";
import { EmptyState } from "../../../design/components/EmptyState";

/**
 * "Setting up your folders": what "Start fresh" promised, being written, in the
 * console the person has already landed in (the owner asked for it here,
 * 2026-09-25). `useBrowseNotices` decides when: a layout the control plane has
 * queued and not yet answered, then a moment of "ready" once it lands.
 *
 * It is the page this pane draws whenever no note is open (`Empty`), in the same
 * place, with the # writing itself. It was a heading over a line and six chips
 * naming the folders, which looked like nothing else in the app (Dev2, 2026-12-29).
 * The folders themselves are the sidebar's to show, the moment they land.
 */
export function LayingOutPage({ done, shared = false }: { done: boolean; /** A shared workspace, whose folders start open to its members. */ shared?: boolean }) {
  return (
    <View style={styles.middle} role="status" testID="browse-laying-out">
      {done ? (
        <EmptyState icon="check" headline="Your folders are ready" detail={shared ? "Everyone in this workspace can open them." : "They are private until you share them."} />
      ) : (
        <EmptyState busy headline="Setting up your folders" detail="This takes a few seconds." />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  middle: { flexGrow: 1, justifyContent: "center" },
});
