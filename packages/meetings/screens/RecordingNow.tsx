/** The meeting recording now, at the top of the Meetings tab: its name, which opens it, the sound, the clock, Pause and End. */
import { Pressable, StyleSheet, View } from "react-native";
import { Button, radii, space, Text, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { MeetingsApp, MeetingView } from "../src/contract";
import { CallSound, type CallSoundProps } from "./CallSound";
import { CutWords } from "./CutWords";
import { clockWords } from "./logic/recordingWords";
import { PauseButton } from "./PauseButton";
import { SoundMeter, type HearSound } from "./SoundMeter";
import { useHeld, useNow } from "./useMeetingsApp";

export interface RecordingNowProps extends Omit<CallSoundProps, "testID"> {
  readonly meeting: MeetingView;
  readonly hear: HearSound;
  readonly onOpen: () => void;
}

export function RecordingNow({ meeting, hear, onOpen, ...call }: RecordingNowProps) {
  const styles = useThemedStyles(makeStyles);
  const paused = useHeld(meeting);
  const ending = meeting.phase === "ending";
  return (
    <View style={styles.card} testID="aside-live-meeting">
      <Pressable onPress={onOpen} role="link" accessibilityLabel={`Open ${meeting.title}, ${paused ? "paused" : "recording"}`} style={({ pressed }) => pressed && styles.pressed} testID="aside-live-open">
        <CutWords variant="rowTitle" style={styles.name}>{meeting.title}</CutWords>
      </Pressable>
      <View style={styles.line}>
        <SoundMeter app={call.app} hear={hear} live={!paused && !ending} testID="aside-live-level" />
        <Clock app={call.app} id={meeting.id} />
        {ending ? <Text variant="rowSub" style={styles.quiet} testID="aside-live-ending">Saving…</Text> : paused ? <Text variant="rowSub" style={styles.quiet}>Paused</Text> : null}
        <View style={styles.grow} />
        <PauseButton app={call.app} size="sm" paused={paused} disabled={ending} testID="aside-meeting-pause" />
        <Button kind="primary" size="sm" label="End" accessibilityLabel="End the meeting" disabled={ending} onPress={() => void call.app.actions.end()} testID="aside-meeting-stop" />
      </View>
      <CallSound {...call} testID="aside-call-audio-warning" />
    </View>
  );
}

/** Its own, so a second passing draws one line of words again and nothing beside it. */
function Clock({ app, id }: { app: MeetingsApp; id: string }) {
  const styles = useThemedStyles(makeStyles);
  const now = useNow(1000);
  return <Text variant="rowSub" style={styles.clock} testID="aside-live-clock">{clockWords(app.state.elapsedMs(id, now))}</Text>;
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
