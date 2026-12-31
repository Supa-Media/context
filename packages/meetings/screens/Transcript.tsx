/** What was said, folded at the end of a meeting's page: words arriving beside somebody typing would be a second thing moving. */
import { useRef, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, StyleSheet, View, type NativeScrollEvent } from "react-native";
import { fonts, Icon, layout, pointerType, space, Text, touchType, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { MeetingsApp, MeetingView } from "../src/contract";
import { isRunning } from "./logic/pageWords";
import { clockWords } from "./logic/recordingWords";
import { lengthWords } from "./logic/words";
import { useMeetings } from "./useMeetingsApp";

/** The words being said now, which are kept nowhere and may still change. */
export interface HearWords {
  subscribe(listener: () => void): () => void;
  /** Empty when there are none for this meeting. */
  words(id: string): string;
}

/** How far from the last line somebody may be and still be reading along. */
const NEAR_END = 48;

/** `boxed` is where the page itself does not scroll: the words get a scroller of their own under a heading that stays, and follow what is said. */
export function Transcript({ app, meeting, hearWords, wide, boxed = false }: { app: MeetingsApp; meeting: MeetingView; hearWords: HearWords; wide: boolean; boxed?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const [open, setOpen] = useState(false);
  const { id, offsetMs } = meeting;
  const live = isRunning(meeting);
  const lines = useMeetings(app.state, (state) => state.transcript(id));
  const { waiting, kept } = useMeetings(app.state, (state) => state.sound(id));
  const offline = useMeetings(app.state, (state) => state.device().offline);
  const failed = useMeetings(app.state, (state) => state.notices().captureError !== null);
  const saying = () => (live ? hearWords.words(id) : "");
  const now = useSyncExternalStore(hearWords.subscribe, saying, saying);
  const progress = now !== "" ? "Transcribing…"
    : waiting > 0 ? (offline ? "Waiting for connection" : "Transcribing…")
    : lines.length === 0 ? (failed ? "No transcript yet" : "Waiting for speech")
    : `Through ${clockWords(offsetMs + Math.max(...lines.map((line) => line.endMs)))}`;
  const said = [styles.words, wide && styles.wordsWide];
  const box = useRef<ScrollView>(null);
  // Somebody who has gone back to read is left where they are.
  const along = useRef(true);
  const scrolled = ({ contentOffset, contentSize, layoutMeasurement }: NativeScrollEvent) => {
    along.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - NEAR_END;
  };
  const toggle = () => {
    along.current = true;
    setOpen(!open);
  };
  const words = !open ? null : (
    <View style={styles.lines} testID="meeting-transcript">
      {kept === 0 ? null : (
        <Text style={styles.quiet} testID="meeting-transcript-incomplete">
          {`Incomplete — ${kept === 1 ? "1 piece" : `${kept} pieces`} of audio on this device ${kept === 1 ? "is" : "are"} not in this transcript yet.`}
        </Text>
      )}
      {lines.length > 0 || now !== "" || kept > 0 ? null : <Text style={styles.quiet}>{live ? "No transcript yet." : "Nothing was transcribed for this meeting."}</Text>}
      {lines.map((line) => (
        <View key={line.id}>
          <Text style={styles.quiet}>{line.speaker === null ? null : <Text style={styles.who}>{`${line.speaker}  `}</Text>}{clockWords(offsetMs + line.startMs)}</Text>
          <Text style={said}>{line.text}</Text>
        </View>
      ))}
      {now === "" ? null : <Text style={[...said, styles.now]} testID="meeting-transcript-preview">{now}</Text>}
    </View>
  );
  return (
    <View style={[styles.wrap, boxed && styles.boxed]}>
      <Pressable onPress={toggle} role="button" accessibilityLabel={`${open ? "Hide" : "Show"} the transcript${live ? `, ${progress}` : ""}`} aria-expanded={open} style={({ pressed }) => [styles.head, pressed && styles.pressed]} testID="meeting-transcript-toggle">
        <Icon name={open ? "chevronDown" : "chevronRight"} size={16} />
        <Text style={[styles.name, wide && styles.nameWide]}>Transcript</Text>
        <Text style={styles.quiet}>{live ? progress : lengthWords(meeting.recordedMs)}</Text>
      </Pressable>
      {!boxed || words === null ? words : (
        <ScrollView ref={box} style={styles.box} onScroll={(event) => scrolled(event.nativeEvent)} scrollEventThrottle={100} onContentSizeChange={() => along.current && box.current?.scrollToEnd({ animated: false })} testID="meeting-transcript-scroll">
          {words}
        </ScrollView>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrap: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    boxed: { flexShrink: 1, maxHeight: "45%" },
    box: { flexGrow: 0, flexShrink: 1 },
    head: { minHeight: layout.minTouchTarget + space.x2, flexDirection: "row", alignItems: "center", gap: 10 },
    pressed: { opacity: 0.6 },
    name: { flex: 1, fontFamily: fonts.body, fontSize: touchType.ui, lineHeight: 22, fontWeight: "600", color: colors.text },
    nameWide: { fontSize: pointerType.ui },
    quiet: { fontFamily: fonts.body, fontSize: layout.phoneRowMeta, lineHeight: 20, fontVariant: ["tabular-nums"], color: colors.muted },
    who: { fontFamily: fonts.body, fontSize: layout.phoneRowMeta, fontWeight: "600", color: colors.text },
    lines: { gap: space.x4, paddingTop: space.x1, paddingBottom: space.x4 },
    words: { fontFamily: fonts.reading, fontSize: touchType.body, lineHeight: 26, color: colors.text },
    wordsWide: { fontSize: pointerType.body, lineHeight: 24 },
    now: { color: colors.muted },
  });
