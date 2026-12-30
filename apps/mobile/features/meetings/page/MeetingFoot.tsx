import type { ReactNode } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";

import { Button } from "../../design/components/Button";
import { Text } from "../../design/components/Text";
import { fonts, radii, space, touchType } from "../../design/tokens";
import { useColors, useTheme, useThemedStyles, type Colors } from "../../design/theme";
import { LiveMeters } from "../components/LiveMeters";
import { LiveWaveform } from "../components/LiveWaveform";
import { PauseKey } from "../components/PauseKey";
import { meetingElapsedMs, meetings } from "../controller";
import { clock } from "../format";
import type { MeetingRecord } from "../record";
import { useMeetingsSnapshot, useTick } from "../useMeetings";

/**
 * The recorder on the page a meeting is written on: the sound, the clock,
 * Pause and End, in a small bar that floats at the foot of the page and stays
 * above the keyboard, so a meeting can be ended from the middle of a sentence.
 *
 * It was a full-width row with a bare pause mark until Dev2 asked for "a
 * floating bar" with real buttons (2026-12-29). Paused, a phone has no room
 * for the word beside a wide Resume, so the still bars and Resume say it.
 */
export function LiveFoot({ record, wide }: { record: MeetingRecord; wide: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const snapshot = useMeetingsSnapshot();
  const now = useTick(true);
  const { width } = useWindowDimensions();
  const narrow = width > 0 && width < 360;
  const paused = record.session.state === "paused";
  /*
    `end()` waits for the recorder to give up its last few seconds, so the end
    of the meeting is in the note. The row says so and takes no more presses:
    a pause pressed then would reach a recorder that has already stopped.
  */
  const ending = snapshot.ending === record.session.id;
  // The meter moves only while something is really being listened to.
  const hearing = snapshot.capture.audio && !paused && !ending;
  return (
    <Row wide={wide} testID="meeting-foot">
      <View style={styles.said}>
        {snapshot.typedOnly ? <Text style={styles.quiet}>Typed notes</Text> : wide ? <LiveMeters live={hearing} bare tone="accent" testID="meeting-level" /> : <LiveWaveform live={hearing} tone="accent" size={22} testID="meeting-level" />}
        <Text style={styles.clock} testID="meeting-clock">
          {clock(meetingElapsedMs(record, now === 0 ? Date.now() : now))}
        </Text>
        {ending || (paused && wide) ? (
          <Text style={styles.quiet} numberOfLines={1} testID={ending ? "meeting-ending" : "meeting-paused"}>
            {ending ? "Saving the end…" : "Paused"}
          </Text>
        ) : null}
      </View>
      {snapshot.typedOnly ? null : <PauseKey bare={narrow} size={wide ? "md" : "lg"} paused={paused} disabled={ending} testID="meeting-pause" />}
      <Button
        kind="primary"
        style={styles.button}
        size={wide ? "md" : "lg"}
        label={ending ? "Ending…" : "End"}
        disabled={ending}
        onPress={() => void meetings.end()}
        accessibilityLabel={ending ? "Ending the meeting. Saving the last of the recording." : "End the meeting and write the note"}
        testID="meeting-end"
      />
    </Row>
  );
}

/**
 * What the bar covers at a page's foot, with the air over it. It is drawn in a
 * strip this tall, which a page lays over its own last lines (`overFoot`): the
 * strip is as tall as the bar because Android gives a view no touch outside its
 * parent's bounds.
 */
export const FOOT_ROOM = 88;
export const overFoot = { marginTop: -FOOT_ROOM, zIndex: 2, pointerEvents: "box-none" } as const;

function Row({ wide, children, testID }: { wide: boolean; children: ReactNode; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const { shadows } = useTheme();
  return (
    <View style={styles.place}>
      <View style={[styles.bar, wide ? styles.barWide : styles.barPhone, { boxShadow: shadows.floating }]} role="toolbar" aria-label="Meeting" testID={testID}>
        {children}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    place: { height: FOOT_ROOM, pointerEvents: "box-none", alignItems: "center" },
    bar: { position: "absolute", flexDirection: "row", alignItems: "center", gap: space.x2, padding: space.x2, paddingLeft: space.x4, borderRadius: radii.floating, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, backgroundColor: colors.menuSurface },
    barWide: { bottom: space.x6, width: 360 },
    barPhone: { bottom: space.x2, left: space.x4, right: space.x4 },
    button: { alignSelf: "center" },
    said: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.x3 },
    clock: { flexShrink: 0, fontFamily: fonts.body, fontSize: touchType.ui, lineHeight: 24, fontWeight: "600", fontVariant: ["tabular-nums"], color: colors.text },
    quiet: { flexShrink: 1, fontFamily: fonts.body, fontSize: touchType.ui, lineHeight: 24, color: colors.muted },
  });
