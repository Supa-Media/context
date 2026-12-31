import { useState } from "react";
import { useWindowDimensions, Pressable, StyleSheet, View } from "react-native";

import { densityFor } from "../../app/density";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { fonts, layout, space, pointerType, touchType } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { recordings } from "../recordings";
import { clock, duration } from "../format";
import { transcriptIncompleteLine } from "../keptAudio";
import type { MeetingRecord } from "../record";
import { recordedSoFarMs } from "../resume";
import { useMeetingsSnapshot } from "../useMeetings";

/**
 * What was said, folded at the end of the page: "So far" while it records, and
 * how long it ran after. Folded, because words arriving beside somebody typing
 * is a second thing moving on a page whose promise is that nothing does.
 */
export function MeetingTranscript({ record, live }: { record: MeetingRecord; live: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const snapshot = useMeetingsSnapshot();
  const [open, setOpen] = useState(false);
  const segments = record.session.transcript;
  const preview = recordings.live.usePreview(live ? record.session.id : "");
  // Sound still on this device means these words are not the whole meeting yet.
  const incomplete = transcriptIncompleteLine(snapshot.audio[record.session.id]);
  const wide = densityFor(useWindowDimensions().width) !== "compact";
  const offset = record.continues?.offsetMs ?? 0;
  const latest = segments.reduce((end, segment) => Math.max(end, segment.endMs), 0);
  const progress = preview ? "Transcribing…" : snapshot.audio[record.session.id]?.waiting ? (snapshot.offline ? "Waiting for connection" : "Transcribing…") :
    segments.length === 0 ? (snapshot.captureError ? "No transcript yet" : "Waiting for speech") : `Through ${clock(offset + latest)}`;
  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={() => setOpen((was) => !was)}
        role="button"
        accessibilityLabel={`${open ? "Hide" : "Show"} the transcript${live ? `, ${progress}` : ""}`}
        aria-expanded={open}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
        testID="meeting-transcript-toggle"
      >
        <Icon name={open ? "chevronDown" : "chevronRight"} size={16} color={useColors().text} />
        <Text style={[styles.name, wide && styles.nameWide]}>Transcript</Text>
        <Text style={styles.quiet}>{live ? progress : duration(recordedSoFarMs(record))}</Text>
      </Pressable>
      {!open ? null : (
        <View style={styles.turns} testID="meeting-transcript">
          {incomplete === null ? null : (
            <Text style={styles.quiet} testID="meeting-transcript-incomplete">
              {incomplete}
            </Text>
          )}
          {segments.length === 0 && !preview && incomplete === null ? (
            <Text style={styles.quiet}>{live ? "No transcript yet." : "Nothing was transcribed for this meeting."}</Text>
          ) : null}
          {segments.map((segment) => (
            <View key={segment.id}>
              <Text style={styles.quiet}>
                {segment.speaker === null ? null : <Text style={styles.who}>{`${segment.speaker}  `}</Text>}
                {clock(offset + segment.startMs)}
              </Text>
              <Text style={[styles.words, wide && styles.wordsWide]}>{segment.text}</Text>
            </View>
          ))}
          {preview ? <Text style={[styles.words, wide && styles.wordsWide, styles.preview]} testID="meeting-transcript-preview">{preview}</Text> : null}
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    wrap: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    head: { minHeight: layout.minTouchTarget + space.x2, flexDirection: "row", alignItems: "center", gap: 10 },
    pressed: { opacity: 0.6 },
    name: { flex: 1, fontFamily: fonts.body, fontSize: touchType.ui, lineHeight: 22, fontWeight: "600", color: colors.text },
    nameWide: { fontSize: pointerType.ui },
    preview: { color: colors.muted },
    wordsWide: { fontSize: pointerType.body, lineHeight: 24 },
    quiet: { fontFamily: fonts.body, fontSize: layout.phoneRowMeta, lineHeight: 20, fontVariant: ["tabular-nums"], color: colors.muted },
    who: { fontFamily: fonts.body, fontSize: layout.phoneRowMeta, fontWeight: "600", color: colors.text },
    turns: { gap: space.x4, paddingTop: space.x1, paddingBottom: space.x4 },
    words: { fontFamily: fonts.reading, fontSize: touchType.body, lineHeight: 26, color: colors.text },
  });
