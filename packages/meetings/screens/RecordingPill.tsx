/**
 * That a meeting is recording, over every page but its own: a meeting being recorded with nothing on the screen saying so
 * is the one thing this may never be. The host says where it stands and stands it down; a press goes back to the
 * meeting, which is where Pause and End are.
 */
import { Pressable, StyleSheet } from "react-native";
import { fonts, Glass, layout, radii, space, Text, touchType, useShadows, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { MeetingsApp, MeetingView } from "../src/contract";
import { soundWhileRecording } from "./logic/pageWords";
import { clockWords } from "./logic/words";
import { SoundMeter, type HearSound } from "./SoundMeter";
import { useMeetings, useNow } from "./useMeetingsApp";

const HOUR = 3_600_000;

export interface RecordingPillProps {
  readonly app: MeetingsApp;
  readonly hear: HearSound;
  /** `bar` in a computer's title bar, `floating` over a phone's page, and `tight` there with room for the time alone. */
  readonly place: "bar" | "floating" | "tight";
  readonly onOpen: (meeting: MeetingView) => void;
  readonly testID?: string;
}

export function RecordingPill(props: RecordingPillProps) {
  const live = useMeetings(props.app.state, (state) => state.live());
  return live === null ? null : <Running {...props} meeting={live} />;
}

function Running({ app, hear, place, onOpen, meeting, testID = "recording-pill" }: RecordingPillProps & { meeting: MeetingView }) {
  const styles = useThemedStyles(makeStyles);
  const { glassKey } = useShadows();
  const elapsed = app.state.elapsedMs(meeting.id, useNow(1000));
  const { capture, offline } = useMeetings(app.state, (state) => state.device());
  const { notesOnly, captureError } = useMeetings(app.state, (state) => state.notices());
  const sound = useMeetings(app.state, (state) => state.sound(meeting.id));
  const bar = place === "bar";
  const running = meeting.phase === "recording" || meeting.phase === "starting";
  const says = meeting.phase === "ending" ? "Ending" : notesOnly ? "Typed notes" : running ? "Recording" : "Paused";
  // Sound this device keeps because it could not send it yet: said here, and drawn on the meeting.
  const kept = notesOnly || captureError !== null ? null : soundWhileRecording(sound, offline, meeting.transcribedOn === "device");
  return (
    <Pressable
      onPress={() => onOpen(meeting)}
      role="button"
      accessibilityLabel={`${meeting.title}, ${says.toLowerCase()}, ${clockWords(elapsed)}.${kept === null ? "" : ` ${kept}.`} Open the meeting.`}
      hitSlop={bar ? undefined : (layout.minTouchTarget - TALL) / 2}
      style={({ pressed }) => [styles.pill, bar ? styles.bar : styles.phone, pressed && styles.pressed]}
      testID={testID}
    >
      {bar ? null : <Glass radius={TALL / 2} shadow={glassKey} />}
      {notesOnly ? null : <SoundMeter app={app} hear={hear} live={capture.audio && running} size={14} />}
      <Text style={[styles.clock, bar && styles.small]} testID={`${testID}-clock`}>{clockWords(elapsed)}</Text>
      {/* An hour adds two figures to the clock, and a phone's bar has keys at both ends. */}
      {bar || (place === "floating" && elapsed < HOUR) ? <Text style={[styles.word, bar && styles.small]} numberOfLines={1}>{says}</Text> : null}
    </Pressable>
  );
}

const TALL = 36;
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pill: { flexDirection: "row", alignItems: "center", gap: space.x2, borderRadius: radii.pill, cursor: "pointer" },
    phone: { height: TALL, paddingHorizontal: 14 },
    bar: { height: 28, paddingHorizontal: space.x3, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, backgroundColor: colors.surface3 },
    pressed: { opacity: 0.7 },
    clock: { fontFamily: fonts.body, fontSize: layout.phoneRowSub, lineHeight: 20, fontWeight: "600", fontVariant: ["tabular-nums"], color: colors.text },
    word: { fontFamily: fonts.body, fontSize: layout.phoneRowSub, lineHeight: 20, color: colors.muted },
    small: { fontSize: touchType.meta, lineHeight: 16 },
  });
