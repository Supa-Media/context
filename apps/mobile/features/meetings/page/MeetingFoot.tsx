import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { noteColumnWidth } from "../../app/columns";
import { Button } from "../../design/components/Button";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { fonts, layout, space, touchType } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { LiveMeters } from "../components/LiveMeters";
import { LiveWaveform } from "../components/LiveWaveform";
import { PauseKey } from "../components/PauseKey";
import { meetingElapsedMs, meetings } from "../controller";
import { clock } from "../format";
import type { MeetingRecord } from "../record";
import { useMeetingsSnapshot, useTick } from "../useMeetings";

/**
 * The one row a meeting adds to the note page: the sound, the clock, Pause and
 * End while it records, and Resume once it has (the approved mock, Dev,
 * 2026-12-27). It is the last thing on the page and stays above the keyboard,
 * so a meeting can be ended from the middle of a sentence.
 *
 * The page gives it that place; it draws no layer over the notes.
 */
export function LiveFoot({ record, wide }: { record: MeetingRecord; wide: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const snapshot = useMeetingsSnapshot();
  const now = useTick(true);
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
        {ending || paused ? (
          <Text style={styles.quiet} numberOfLines={1} testID={ending ? "meeting-ending" : "meeting-paused"}>
            {ending ? "Saving the end…" : "Paused"}
          </Text>
        ) : null}
      </View>
      {snapshot.typedOnly ? null : <PauseKey size={wide ? "md" : "lg"} paused={paused} disabled={ending} testID="meeting-pause" />}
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

/** The same row once the meeting is over: how long it ran, and Resume where it can be carried on. */
export function EndedFoot({ recordedMs, writing = false, onResume, wide }: { recordedMs: number; /** Its summary is being written. */ writing?: boolean; /** `null` while the end of it is still on its way into the note. */ onResume: (() => void) | null; wide: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const ink = useColors().text;
  return (
    <Row wide={wide} testID="meeting-ended-foot">
      <View style={styles.said}>
        <Text style={styles.clock} testID="meeting-ended-clock">
          {clock(recordedMs)}
        </Text>
        <Text style={styles.quiet} numberOfLines={1}>
          {writing ? "Writing the summary…" : "Ended"}
        </Text>
      </View>
      {onResume === null ? null : (
        <Button
          kind="quiet"
          style={styles.button}
          size={wide ? "md" : "lg"}
          label="Resume"
          icon={({ size, color }) => <Icon name="mic" size={size} color={wide ? color : ink} />}
          onPress={onResume}
          accessibilityLabel="Resume recording this meeting"
          testID="meeting-resume"
        />
      )}
    </Row>
  );
}

function Row({ wide, children, testID }: { wide: boolean; children: ReactNode; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.foot} role="toolbar" aria-label="Meeting" testID={testID}>
      <View style={[styles.row, wide && styles.rowWide]}>{children}</View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    foot: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.noteSheet },
    row: { height: 64, paddingLeft: space.x4, paddingRight: space.x3, flexDirection: "row", alignItems: "center", gap: space.x2 },
    // Down the note's own column, so the row starts where the words do.
    rowWide: { height: 60, alignSelf: "center", width: "100%", maxWidth: noteColumnWidth + layout.notePadX * 2, paddingLeft: layout.notePadX, paddingRight: layout.notePadX },
    button: { alignSelf: "center" },
    said: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.x3 },
    clock: { fontFamily: fonts.body, fontSize: touchType.ui, lineHeight: 24, fontWeight: "600", fontVariant: ["tabular-nums"], color: colors.text },
    quiet: { flexShrink: 1, fontFamily: fonts.body, fontSize: touchType.ui, lineHeight: 24, color: colors.muted },
  });
