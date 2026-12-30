import { StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { Text } from "../../design/components/Text";
import { space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";

/**
 * The two ways into a meeting that the console's corner `+` used to offer,
 * drawn at the top of the Meetings list (`MeetingsTab`).
 *
 * New meeting starts a recording; Resume carries on one that just stopped, and
 * the muted line under it says which (`resumeRowFor`). Each is absent when its
 * handler is `null`, so a surface with no recorder (the demo console, the
 * fixtures) draws neither rather than a control that does nothing.
 */
export function MeetingStarts({
  onNewMeeting,
  resume,
}: {
  /** Start a meeting. `null` hides the button. */
  onNewMeeting: (() => void) | null;
  /** Carry on a meeting that just stopped. `null` hides the row. */
  resume: { detail: string; onResume: () => void } | null;
}) {
  const styles = useThemedStyles(makeStyles);
  if (onNewMeeting === null && resume === null) return null;
  return (
    <View style={styles.starts} testID="meetings-starts">
      <View style={styles.row}>
        {onNewMeeting === null ? null : (
          <Button label="New meeting" kind="quiet" size="sm" onPress={onNewMeeting} testID="meetings-new" />
        )}
        {resume === null ? null : (
          <Button label="Resume" kind="quiet" size="sm" onPress={resume.onResume} testID="meetings-resume" />
        )}
      </View>
      {resume === null ? null : (
        <Text variant="rowSub" style={styles.detail} numberOfLines={1} testID="meetings-resume-detail">
          {resume.detail}
        </Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    starts: { paddingHorizontal: space.x4, paddingTop: space.x2, gap: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, flexWrap: "wrap" },
    detail: { color: colors.muted },
  });
