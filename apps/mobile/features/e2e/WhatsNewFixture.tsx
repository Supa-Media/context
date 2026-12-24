import { StyleSheet, View } from "react-native";
import type { DevlogWeek } from "@context/shared";
import { AppFrameVisualFixture } from "./AppFrameVisualFixture";
import { WhatsNewPanel } from "../console/whatsNew/WhatsNewPanelEntry";
import type { WhatsNewState } from "../console/whatsNew/whatsNew";
import { useThemedStyles, type Colors } from "../design/theme";

/**
 * What's new, opened over a window, for looking at.
 *
 * The real `WhatsNewPanel` with a ready state built from a dense, invented
 * week: every section carries several items so the list, the "more" link and
 * the exploring line all show. Words are product words only, no real names.
 * The panel is a modal over the real app window, as it is in the app.
 */

const WEEK: DevlogWeek = {
  number: 42,
  dates: "oct 12 to oct 18",
  sectioned: true,
  legacy: [],
  exploringDisclaimed: true,
  sections: {
    shipped: [
      "Sheet notes open beside the table of contents, with the heading kept in view",
      "Search reads the folder you are in first and says so in the field",
      "Links to a shared folder open the folder, not the first note inside it",
      "Exports include the attachments folder when it is not empty",
      "The status strip counts indexed notes on its own line",
      "Sign-in remembers the last workspace you opened on this device",
      "Keyboard shortcuts for moving a note between folders",
    ],
    inProgress: [
      "Offline copies of folders you have pinned, with a line saying when they were last synced",
      "A quieter review queue for changes made by connected assistants",
      "Long tables scroll sideways inside the note instead of wrapping",
    ],
    exploring: [
      "A timeline view of one note's history, drawn from its saved versions",
      "Templates for weekly notes that fill the dates in for you",
      "Read-only links that expire on their own after a set number of days",
    ],
    declined: [
      "A built-in chat window in every note",
      "Auto-tagging every line with a colour",
    ],
  },
};

const READY: WhatsNewState = { kind: "ready", week: WEEK };

export function WhatsNewFixture() {
  const styles = useThemedStyles(sheet);
  return (
    <View style={styles.window} testID="whats-new-fixture">
      {/* The real window behind the panel, so the picture is the app with What's new open, not a blank page. */}
      <AppFrameVisualFixture />
      <WhatsNewPanel state={READY} onClose={() => undefined} onRetry={() => undefined} />
    </View>
  );
}

const sheet = (colors: Colors) =>
  StyleSheet.create({
    window: { flex: 1, backgroundColor: colors.pageSurface },
  });
