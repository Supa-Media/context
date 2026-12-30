import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { usePathname, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Glass } from "../../design/components/Glass";
import { Text } from "../../design/components/Text";
import { fonts, layout, radii, space, touchType } from "../../design/tokens";
import { useTheme, useThemedStyles, type Colors } from "../../design/theme";
import { useOptionalGlobalSearchParams } from "../../app/useOptionalLocalSearchParams";
import { settingsFromQuery } from "../../console/nav";
import { useMeetingCarried } from "../carried";
import { meetingElapsedMs } from "../controller";
import { clock } from "../format";
import { barAudioBadge } from "../keptAudio";
import type { MeetingRecord } from "../record";
import { useMeetingShown } from "../shownMeeting";
import { useMeetingPlace } from "../useMeetingPlace";
import { useMeetingsSnapshot, useTick } from "../useMeetings";
import { LiveWaveform } from "./LiveWaveform";
import { usePillRoom } from "./pillRoom";

/**
 * That a meeting is recording, at the top of every page.
 *
 * "I like that it's currently a pill at the top of the page so you can see you
 * are recording the meeting no matter where you are" (Dev, 2026-12-27, over
 * the mock that drew it so on a phone as well as a computer). It says one
 * thing and does one thing: a press goes back to the meeting, which is where
 * Pause and End are. The phone's floating bar at the bottom, with a second
 * Pause and End of its own, went with it.
 *
 * A capture with no visible indicator is the one thing this product may never
 * be (`docs/decisions/meetings.md`), so it is drawn wherever the meeting's own
 * page is not, and never by a condition about which page it is.
 */
export function RecordingPill({ record, words = true, compact = false, onPress, testID = "recording-pill" }: {
  record: MeetingRecord;
  /** Say "Recording" beside the time, not only to a screen reader. */
  words?: boolean;
  /** The computer's title bar, which is shorter than a finger. */
  compact?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const { shadows } = useTheme();
  const snapshot = useMeetingsSnapshot();
  const now = useTick(true);
  const paused = record.session.state === "paused";
  const ending = snapshot.ending === record.session.id;
  const elapsed = clock(meetingElapsedMs(record, now === 0 ? Date.now() : now));
  const state = ending ? "Ending" : snapshot.typedOnly ? "Typed notes" : paused ? "Paused" : "Recording";
  // Sound this phone is keeping because it could not send it yet: said here, and in full on the meeting.
  const counts = snapshot.audio[record.session.id];
  const kept = !snapshot.typedOnly && !snapshot.captureError && (record.session.transcription === "on-device" || Platform.OS !== "web" || (counts?.waiting ?? 0) > 0) ? barAudioBadge(counts, snapshot.offline, record.session.transcription === "on-device") : null;
  return (
    <Pressable
      onPress={onPress}
      role="button"
      accessibilityLabel={`${record.session.title}, ${state.toLowerCase()}, ${elapsed}.${kept === null ? "" : ` ${kept.label}.`} Open the meeting.`}
      // The pill is 36 on a phone and what answers a finger is 44.
      hitSlop={compact ? undefined : (layout.minTouchTarget - PHONE_PILL) / 2}
      style={({ pressed }) => [styles.pill, compact ? styles.compact : styles.phone, pressed && styles.pressed]}
      testID={testID}
    >
      {compact ? null : <Glass radius={PHONE_PILL / 2} shadow={shadows.glassKey} />}
      {snapshot.typedOnly ? null : <LiveWaveform live={snapshot.capture?.audio === true && !paused && !ending} tone="accent" size={14} />}
      <Text style={[styles.clock, compact && styles.small]} testID={`${testID}-clock`}>
        {elapsed}
      </Text>
      {words ? (
        <Text style={[styles.word, compact && styles.small]} numberOfLines={1}>
          {state}
        </Text>
      ) : null}
    </Pressable>
  );
}

const PHONE_PILL = 36;

/**
 * The pill over every page, mounted once above every route.
 *
 * It stands down for the console on a computer, whose title bar has the pill
 * in it (`ConsoleLiveMeeting`), and for the page that is the meeting. A page
 * that takes the whole window, title bar and all, gets this one.
 */
export function FloatingRecordingPill({ onOpen }: { /** Where the meeting is shown, instead of its page: the homepage's visitor has no account. */ onOpen?: (meetingId: string) => void }) {
  const live = useMeetingsSnapshot().live;
  const carried = useMeetingCarried();
  const shown = useMeetingShown();
  const room = usePillRoom();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const router = useRouter();
  const pathname = usePathname();
  const place = useMeetingPlace();
  /*
    Settings is drawn over the whole window on the same address, so whatever is
    under it is covered: neither the meeting's page nor the title bar counts.
  */
  const covered = settingsFromQuery(useOptionalGlobalSearchParams<{ settings?: string | string[] }>().settings) !== null;
  if (live === null || ((carried || shown) && !covered)) return null;
  const href = place(live);
  // An hour adds two figures to the clock, and Home's bar has keys at both ends.
  const words = room === "words" && !(width > 0 && width < 375) && meetingElapsedMs(live, Date.now()) < 3_600_000;
  if (pathname === href && !covered) return null;
  const top = insets.top + (layout.phoneTopBar - PHONE_PILL) / 2;
  return (
    <View style={[styles.over, room === "beside" && styles.beside, { top }]} pointerEvents="box-none">
      <RecordingPill record={live} words={words} onPress={() => (onOpen === undefined ? router.push(href) : onOpen(live.session.id))} />
    </View>
  );
}

const styles = StyleSheet.create({
  over: { position: "absolute", left: 0, right: space.x6, alignItems: "center", zIndex: 1 },
  // Search is a finger wide and stands 16 in from the edge.
  beside: { alignItems: "flex-end", right: space.x4 + layout.minTouchTarget + space.x2 },
});

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pill: { flexDirection: "row", alignItems: "center", gap: space.x2, borderRadius: radii.pill, cursor: "pointer" },
    phone: { height: PHONE_PILL, paddingHorizontal: 14 },
    compact: { height: 28, paddingHorizontal: space.x3, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, backgroundColor: colors.surface3 },
    pressed: { opacity: 0.7 },
    clock: { fontFamily: fonts.body, fontSize: layout.phoneRowSub, lineHeight: 20, fontWeight: "600", fontVariant: ["tabular-nums"], color: colors.text },
    word: { fontFamily: fonts.body, fontSize: layout.phoneRowSub, lineHeight: 20, color: colors.muted },
    small: { fontSize: touchType.meta, lineHeight: 16 },
  });
