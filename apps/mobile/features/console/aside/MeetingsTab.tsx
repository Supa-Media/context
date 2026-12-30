import { useRef } from "react";
import { StyleSheet, View } from "react-native";

import { useFrame } from "../../app/AppFrame";
import { Text } from "../../design/components/Text";
import { fonts, pointerType, space } from "../../design/tokens";
import type { CalendarEvent } from "../../meetings/protocol";
import { noteEditorHref } from "../../meetings/noteLink";
import { savedLoose } from "../../meetings/page/savedLoose";
import { handPlaceBack, useKeysKeepPlace } from "../../meetings/page/keepsPlace";
import { useMeetingShown } from "../../meetings/shownMeeting";
import { useMeetingsSnapshot } from "../../meetings/useMeetings";
import type { PastWorkspace } from "../../meetings/usePastMeetings";
import { useMeetingRoute } from "../meetingPage/MeetingRouteContext";
import { MeetingLists, type ResumeHere } from "./MeetingLists";
import { MeetingNow } from "./MeetingNow";
import { Button } from "../../design/components/Button";

/**
 * The Meetings tab: the meeting recording now, today's from the calendar, and
 * the ones past.
 *
 * It used to be where a meeting was worked in, note box and all. A meeting has
 * the note page for that now (Dev, 2026-12-27: "keep it using the existing
 * note page just with a little bit of additions"), so this is a list again,
 * and every row goes somewhere: to the note, or to the meeting's page when
 * there is no note yet, which is also where Try again and Copy text are.
 */
export function MeetingsTab({
  onOpenNote: openNote,
  onJoin: join = null,
  pastFrom = null,
  onNewMeeting: newMeeting = null,
  resume: carryOn = null,
}: {
  /**
   * Open a finished meeting's note in the console, by its href.
   *
   * `null` on the demo console and the fixtures, where there is no real note
   * behind it — and the row is then absent rather than pressable and inert.
   */
  onOpenNote: ((href: string, path: string) => void) | null;
  /** Join and take notes, for today's meetings on the calendar. `null` where there is none. */
  onJoin?: ((meeting: CalendarEvent) => void) | null;
  /**
   * The workspaces whose meeting notes the Past list reads, from the server.
   * `null` on the demo console and the fixtures, which have no control plane:
   * Past then lists this device's recordings alone.
   */
  pastFrom?: readonly PastWorkspace[] | null;
  /** Start a meeting, from the top of the list; `null` hides it. */
  onNewMeeting?: (() => void) | null;
  /** Carry on a meeting that just stopped, from its own row (`resumeRowFor`); `null` for none. */
  resume?: ResumeHere | null;
}) {
  const snapshot = useMeetingsSnapshot();
  const shown = useMeetingShown();
  const inConsole = useMeetingRoute();
  /*
    Between a phone and a wide window the panel lies over the page, and what is
    opened from it would open underneath: it goes as the page comes.
  */
  const { regions, closeOverlays } = useFrame();
  const uncover = () => {
    if (regions?.aside !== "overlay") return;
    handPlaceBack();
    closeOverlays();
  };
  const route =
    inConsole === undefined
      ? undefined
      : {
          openMeeting: (id: string) => {
            uncover();
            inConsole.openMeeting(id);
          },
          openAll: () => {
            uncover();
            inConsole.openAll();
          },
        };
  const onOpenNote =
    openNote === null
      ? null
      : (href: string, path: string) => {
          uncover();
          openNote(href, path);
        };
  const onJoin =
    join === null
      ? null
      : (meeting: CalendarEvent) => {
          uncover();
          join(meeting);
        };
  const onNewMeeting =
    newMeeting === null
      ? null
      : () => {
          uncover();
          newMeeting();
        };
  const resume =
    carryOn === null
      ? null
      : {
          ...carryOn,
          onResume: () => {
            uncover();
            carryOn.onResume();
          },
        };
  const { live } = snapshot;
  const frame = useRef<View | null>(null);
  useKeysKeepPlace(frame, live === null);

  const openRecord = (id: string) => {
    const record = snapshot.records.find((each) => each.session.id === id);
    const href = record === undefined ? null : noteEditorHref(record);
    if (record !== undefined && href !== null && onOpenNote !== null && savedLoose(record).length === 0) return onOpenNote(href, record.session.notePath ?? "");
    route?.openMeeting(id);
  };
  const continued = live?.continues?.path;
  const openLive =
    live === null
      ? null
      : continued !== undefined && onOpenNote !== null
        ? () => onOpenNote(noteEditorHref({ ...live, session: { ...live.session, notePath: continued } }) ?? "", continued)
        : route === undefined
          ? null
          : () => route.openMeeting(live.session.id);

  // The page that is the meeting has its controls; a second set beside it would be one meeting drawn twice.
  return (
    <View ref={frame} style={styles.frame}>
      <View style={styles.head}>
        <Text variant="paneTitle" role="heading" aria-level={2} style={styles.title}>
          Meetings
        </Text>
        {live !== null || onNewMeeting === null ? null : <Button label="New meeting" kind="quiet" size="sm" onPress={onNewMeeting} testID="meetings-new" />}
      </View>
      {live === null ? null : shown ? (
        <Text variant="rowSub" style={styles.current} numberOfLines={2}>
          {live.session.title} · {live.session.state === "paused" ? "Paused" : "Open"}
        </Text>
      ) : <MeetingNow record={live} onOpen={openLive} />}
      <View style={styles.body}>
        <MeetingLists resume={live === null ? resume : null} running={live !== null} records={snapshot.records} onOpenRecord={openRecord} onOpenNote={onOpenNote} onJoin={onJoin} pastFrom={pastFrom} onSeeAll={route === undefined || pastFrom === null ? null : route.openAll} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, minHeight: 0 },
  title: { fontFamily: fonts.body, fontSize: pointerType.h3, lineHeight: 28 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.x4, paddingTop: space.x3, paddingBottom: space.x1 },
  current: { paddingHorizontal: space.x4, paddingVertical: space.x2 },
  body: { flex: 1, minHeight: 0 },
});
