import { StyleSheet, View, useWindowDimensions } from "react-native";
import { usePathname, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { densityFor } from "../../app/frame";
import { useOptionalGlobalSearchParams } from "../../app/useOptionalLocalSearchParams";
import { noteHref, settingsFromQuery } from "../../console/nav";
import { RecordingPill } from "../../console/plugins/bundledEverywhere";
import { layout, space } from "../../design/tokens";
import { useMeetingCarried } from "../carried";
import { usePillRoom } from "../components/pillRoom";
import { meetingsApp } from "../meetingsApp";
import type { MeetingView } from "../protocol";
import { meetingHref, meetingInConsoleHref } from "../route";
import { hearSound } from "../screensHost";
import { useMeetingShown } from "../shownMeeting";
import { useMeetingsAnswer } from "./useMeetingsAnswer";

/** Where a running meeting is worked in: its note once one is carried on, or else a page of its own. */
const placeOf = ({ id, continuing, destination }: MeetingView, wide: boolean): string =>
  continuing !== null && destination !== null ? noteHref(destination.workspace, continuing) : wide ? meetingInConsoleHref(id) : meetingHref(id);

/**
 * Context's part of the pill over every page, mounted once above them all: where it stands, and when it stands down, which
 * is only where the meeting itself is on the screen or the console has the pill in its title bar.
 */
export function FloatingRecordingPill({ onOpen }: { /** Where the meeting is shown, instead of its page: the homepage's visitor has no account. */ onOpen?: (meetingId: string) => void }) {
  const live = useMeetingsAnswer((state) => state.live());
  const carried = useMeetingCarried();
  const shown = useMeetingShown();
  const room = usePillRoom();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const router = useRouter();
  const pathname = usePathname();
  // Settings lies over the whole window on the same address, so nothing under it counts: not the meeting, nor the title bar.
  const covered = settingsFromQuery(useOptionalGlobalSearchParams<{ settings?: string | string[] }>().settings) !== null;
  if (live === null || ((carried || shown) && !covered)) return null;
  const place = placeOf(live, densityFor(width) !== "compact");
  if (pathname === place && !covered) return null;
  return (
    <View style={[styles.over, room === "beside" && styles.beside, { top: insets.top + (layout.phoneTopBar - PILL) / 2 }]} pointerEvents="box-none">
      <RecordingPill app={meetingsApp} hear={hearSound} place={room === "words" && !(width > 0 && width < 375) ? "floating" : "tight"} onOpen={({ id }: { id: string }) => (onOpen === undefined ? router.push(place) : onOpen(id))} />
    </View>
  );
}

/** The pill in a computer's title bar, on every page but the meeting's own. */
export function ConsoleLiveMeeting({ onOpen }: { onOpen: () => void }) {
  return useMeetingShown() ? null : <RecordingPill app={meetingsApp} hear={hearSound} place="bar" onOpen={() => onOpen()} testID="console-live-meeting" />;
}

const PILL = 36;
const styles = StyleSheet.create({
  over: { position: "absolute", left: 0, right: space.x6, alignItems: "center", zIndex: 1 },
  // Search is a finger wide and stands 16 in from the edge.
  beside: { alignItems: "flex-end", right: space.x4 + layout.minTouchTarget + space.x2 },
});
