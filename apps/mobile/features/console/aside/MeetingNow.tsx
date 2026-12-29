import { Pressable, StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { Text } from "../../design/components/Text";
import { radii, space } from "../../design/tokens";
import { CutText } from "../../design/components/CutText";
import { useThemedStyles, type Colors } from "../../design/theme";
import { CallAudioWarning } from "../../meetings/components/CallAudioWarning";
import { LiveMeters } from "../../meetings/components/LiveMeters";
import { PauseKey } from "../../meetings/components/PauseKey";
import { meetingElapsedMs, meetings } from "../../meetings/controller";
import { clock } from "../../meetings/format";
import type { MeetingRecord } from "../../meetings/record";
import { useMeetingsSnapshot, useTick } from "../../meetings/useMeetings";

/**
 * The meeting recording now, at the top of the Meetings tab: its name, which
 * opens its page, the sound, the clock, Pause and End (the approved mock, Dev,
 * 2026-12-27). Everything else about it is on the page.
 */
export function MeetingNow({ record, onOpen }: { record: MeetingRecord; /** `null` where there is no page to open. */ onOpen: (() => void) | null }) {
  const styles = useThemedStyles(makeStyles);
  const snapshot = useMeetingsSnapshot();
  const now = useTick(true);
  const paused = record.session.state === "paused";
  const ending = snapshot.ending === record.session.id;
  const name = (
    <CutText variant="rowTitle" style={styles.name}>
      {record.session.title}
    </CutText>
  );
  return (
    <View style={styles.card} testID="aside-live-meeting">
      {onOpen === null ? (
        name
      ) : (
        <Pressable onPress={onOpen} role="link" accessibilityLabel={`Open ${record.session.title}, ${paused ? "paused" : "recording"}`} style={({ pressed }) => pressed && styles.pressed} testID="aside-live-open">
          {name}
        </Pressable>
      )}
      <View style={styles.line}>
        <LiveMeters live={!paused && !ending} bare tone="accent" testID="aside-live-level" />
        <Text variant="rowSub" style={styles.clock} testID="aside-live-clock">
          {clock(meetingElapsedMs(record, now === 0 ? Date.now() : now))}
        </Text>
        {ending ? (
          <Text variant="rowSub" style={styles.quiet} testID="aside-live-ending">
            Saving…
          </Text>
        ) : paused ? (
          <Text variant="rowSub" style={styles.quiet}>
            Paused
          </Text>
        ) : null}
        <View style={styles.grow} />
        <PauseKey size="sm" paused={paused} disabled={ending} testID="aside-meeting-pause" />
        <Button kind="primary" size="sm" label="End" accessibilityLabel="End the meeting" disabled={ending} onPress={() => void meetings.end()} testID="aside-meeting-stop" />
      </View>
      <CallAudioWarning testID="aside-call-audio-warning" />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    card: { marginHorizontal: space.x3, marginTop: space.x2, padding: space.x3, gap: space.x2, borderRadius: radii.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong },
    name: { fontWeight: "600" },
    pressed: { opacity: 0.6 },
    line: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    clock: { color: colors.text, fontWeight: "600", fontVariant: ["tabular-nums"] },
    quiet: { color: colors.muted },
    grow: { flex: 1 },
  });
