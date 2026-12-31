/**
 * The recorder on the page a meeting is written on: the sound, the clock, Pause and End, in a small bar that floats at
 * the foot of the page and over the keyboard, so a meeting can be ended from the middle of a sentence.
 */
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Button, fonts, radii, space, Text, touchType, useShadows, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { MeetingsApp, MeetingView } from "../src/contract";
import { clockWords } from "./logic/recordingWords";
import { PauseButton } from "./PauseButton";
import { SoundMeter, type HearSound } from "./SoundMeter";
import { useHeld, useMeetings, useNow } from "./useMeetingsApp";

/** What the bar covers at a page's foot, with the air over it. The strip is this tall because Android gives a view no touch outside its parent. */
export const BAR_ROOM = 88;

export function RecorderBar({ app, meeting, hear, wide }: { app: MeetingsApp; meeting: MeetingView; hear: HearSound; wide: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const notesOnly = useMeetings(app.state, (state) => state.notices().notesOnly);
  const hears = useMeetings(app.state, (state) => state.device().capture.audio);
  const { floating } = useShadows();
  const { width } = useWindowDimensions();
  const paused = useHeld(meeting);
  // Ending waits for the recorder's last few seconds, and a press then would reach one that has already stopped.
  const ending = meeting.phase === "ending";
  return (
    <View style={styles.strip}>
      <View style={[styles.bar, wide ? styles.wide : styles.phone, { boxShadow: floating }]} role="toolbar" aria-label="Meeting" testID="meeting-foot">
        <View style={styles.said}>
          {notesOnly ? <Text style={styles.quiet}>Typed notes</Text> : <SoundMeter app={app} hear={hear} live={hears && !paused && !ending} {...(wide ? {} : { size: 22 })} testID="meeting-level" />}
          <Clock app={app} id={meeting.id} />
          {ending ? <Text style={styles.quiet} numberOfLines={1} testID="meeting-ending">Saving the end…</Text> : paused && wide ? <Text style={styles.quiet} numberOfLines={1} testID="meeting-paused">Paused</Text> : null}
        </View>
        {/* While it ends there is nothing to pause, and its room is the words'. */}
        {notesOnly || ending ? null : <PauseButton app={app} bare={width > 0 && width < 360} size={wide ? "md" : "lg"} paused={paused} testID="meeting-pause" />}
        <Button
          kind="primary"
          style={fixed.button}
          size={wide ? "md" : "lg"}
          label={ending ? "Ending…" : "End"}
          disabled={ending}
          onPress={() => void app.actions.end()}
          accessibilityLabel={ending ? "Ending the meeting. Saving the last of the recording." : "End the meeting and write the note"}
          testID="meeting-end"
        />
      </View>
    </View>
  );
}

function Clock({ app, id }: { app: MeetingsApp; id: string }) {
  const styles = useThemedStyles(makeStyles);
  const now = useNow(1000);
  return <Text style={styles.clock} testID="meeting-clock">{clockWords(app.state.elapsedMs(id, now))}</Text>;
}

const fixed = StyleSheet.create({ button: { alignSelf: "center" } });
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    strip: { height: BAR_ROOM, pointerEvents: "box-none", alignItems: "center" },
    bar: { position: "absolute", flexDirection: "row", alignItems: "center", gap: space.x2, padding: space.x2, paddingLeft: space.x4, borderRadius: radii.floating, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, backgroundColor: colors.menuSurface },
    wide: { bottom: space.x6, width: 360 },
    phone: { bottom: space.x2, left: space.x4, right: space.x4 },
    said: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.x3 },
    clock: { flexShrink: 0, fontFamily: fonts.body, fontSize: touchType.ui, lineHeight: 24, fontWeight: "600", fontVariant: ["tabular-nums"], color: colors.text },
    quiet: { flexShrink: 1, fontFamily: fonts.body, fontSize: touchType.ui, lineHeight: 24, color: colors.muted },
  });
