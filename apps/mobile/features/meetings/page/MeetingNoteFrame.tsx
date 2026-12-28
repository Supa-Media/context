import { useMemo, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useKeyboardUp } from "../../console/phoneShell/useKeyboardUp";
import { Text } from "../../design/components/Text";
import { KeyboardRoomMade, useKeyboardRoom } from "../../design/keyboardRoom";
import { space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { meetings } from "../controller";
import type { MeetingRecord } from "../record";
import { continuationFromNote, destinationForNote, mayResume, meetingIdOf } from "../resume";
import { ShowsMeeting } from "../shownMeeting";
import type { MeetingSummary } from "../useMeetingSummary";
import { useMeetingsSnapshot } from "../useMeetings";
import { EndedFoot, LiveFoot } from "./MeetingFoot";
import { NO_RING, TAKES_FOCUS, useHoldsPlace, useKeysKeepPlace, useTakesPlace } from "./keepsPlace";
import { NoteRecording } from "./noteRecording";
import { useOffersNoteSummary } from "./noteSummary";

/** The open note, as the row at its foot needs it. */
export interface FramedNote {
  readonly path: string;
  /** Its saved text: the meeting is the file, not what is being typed. */
  readonly markdown: string;
  readonly contextSlug: string;
  readonly canEdit: boolean;
}

/**
 * The meeting's row under an open note: how long it ran and Resume, or, once
 * it is picked back up, the same sound, clock, Pause and End the meeting's own
 * page has. "where is the resume state" (Dev, 2026-12-27): it is here, on the
 * note the meeting became, on a phone and a computer alike.
 *
 * It is around every note, meeting or not, so that one becoming a meeting or
 * starting to record never mounts the editor again and loses the caret. For
 * any other note it draws nothing and asks nothing.
 */
export function MeetingNoteFrame({ note, summary, wide, children }: { note: FramedNote | null; summary?: MeetingSummary; wide: boolean; children: ReactNode }) {
  const root = useRef<View | null>(null);
  const insets = useSafeAreaInsets();
  const room = useKeyboardRoom(root);
  const typing = useKeyboardUp() || room > 0;
  const foot = useMeetingFoot(note, summary, wide);
  const live = foot?.live === true;
  useTakesPlace(note?.path ?? null, root);
  // The keys' own place on the page, there whether or not they are, so one set can hand the keyboard to the next.
  const keys = useRef<View | null>(null);
  useKeysKeepPlace(keys, `${live} ${foot?.resumable === true}`);
  // Picked back up from the side panel, whose Resume goes as it starts: the note already here has the place, unless its own keys just took it.
  useHoldsPlace(() => (live ? (root.current as unknown as HTMLElement | null) : null), String(live));
  useOffersNoteSummary(note?.path ?? null, summary, note?.canEdit === true);

  // Recording, the row stays over the keyboard. Ended, it is out of the way of somebody writing.
  const drawn = foot === null || (!live && typing && !wide) ? null : foot.row;
  return (
    <View ref={root} {...TAKES_FOCUS} style={[styles.fill, styles.noRing, live && !wide && { paddingBottom: Math.max(room, insets.bottom) }]}>
      {live ? <ShowsMeeting /> : null}
      <NoteRecording.Provider value={live}>
        <KeyboardRoomMade.Provider value={live && !wide}>
          <View style={styles.fill}>{children}</View>
        </KeyboardRoomMade.Provider>
      </NoteRecording.Provider>
      <View ref={keys} style={drawn !== null && !live && !wide ? { paddingBottom: insets.bottom } : null}>
        {drawn}
      </View>
    </View>
  );
}

const sameWorkspace = (a: string | null | undefined, b: string) => a?.replace(/^@/, "") === b.replace(/^@/, "");

function useMeetingFoot(note: FramedNote | null, summary: MeetingSummary | undefined, wide: boolean): { live: boolean; resumable?: boolean; row: ReactNode } | null {
  const snapshot = useMeetingsSnapshot();
  const styles = useThemedStyles(makeStyles);
  const [failed, setFailed] = useState<string | null>(null);
  const path = note?.path ?? null;
  const markdown = note?.markdown ?? "";
  const found = useMemo(() => (path === null ? null : continuationFromNote(path, markdown)), [path, markdown]);
  if (note === null || !note.canEdit) return null;

  const { live } = snapshot;
  if (live?.continues?.path === note.path && sameWorkspace(live.destination?.contextSlug, note.contextSlug)) return { live: true, row: <LiveFoot record={live} wide={wide} /> };
  if (found === null) return null;

  const { meetingId, offsetMs } = found.continues;
  const coming = snapshot.records.find((record) => meetingIdOf(record) === meetingId && landing(record));
  if (coming !== undefined) return { live: false, row: <EndedFoot recordedMs={offsetMs + coming.session.recordedMs} writing onResume={null} wide={wide} /> };
  if (!mayResume({ records: snapshot.records, live, canContinue: snapshot.canContinue, meetingId })) return null;

  const resume = () => {
    setFailed(null);
    void meetings
      .continueMeeting({ continues: found.continues, title: found.title, destination: destinationForNote(note.contextSlug, note.path) })
      .then((id) => (id === null ? setFailed(note.path) : undefined), () => setFailed(note.path));
  };
  return {
    live: false,
    resumable: true,
    row: (
      <>
        {failed !== note.path ? null : (
          <Text variant="rowSub" style={styles.failed} testID="meeting-resume-failed">
            Couldn't start recording. Check that the microphone is allowed, and try again.
          </Text>
        )}
        <EndedFoot recordedMs={offsetMs} writing={summary?.pending === true} onResume={resume} wide={wide} />
      </>
    ),
  };
}

/** Ended, and on its way into the note. */
const landing = (record: MeetingRecord) => record.session.state === "finalizing";

const styles = StyleSheet.create({ fill: { flex: 1, minHeight: 0 }, noRing: NO_RING });

const makeStyles = (colors: Colors) => StyleSheet.create({ failed: { paddingHorizontal: space.x5, paddingVertical: space.x2, color: colors.warnText } });
