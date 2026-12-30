import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useKeyboardUp } from "../../console/phoneShell/useKeyboardUp";
import { KeyboardRoomMade, useKeyboardRoom } from "../../design/keyboardRoom";
import { meetings } from "../controller";
import type { MeetingRecord } from "../record";
import { continuationFromNote, destinationForNote, mayResume, meetingIdOf } from "../resume";
import { ShowsMeeting } from "../shownMeeting";
import type { MeetingSummary } from "../useMeetingSummary";
import { useMeetingsSnapshot } from "../useMeetings";
import { FOOT_ROOM, LiveFoot, overFoot } from "./MeetingFoot";
import { firstKey, NO_RING, TAKES_FOCUS, useHoldsPlace, useKeysKeepPlace, useTakesPlace } from "./keepsPlace";
import { NoteRecording, NoteResume, type ResumeOffer } from "./noteRecording";
import { useOffersNoteSummary } from "./noteSummary";

/** The open note, as carrying its meeting on needs it. */
export interface FramedNote {
  readonly path: string;
  /** Its saved text: the meeting is the file, not what is being typed. */
  readonly markdown: string;
  readonly contextSlug: string;
  readonly canEdit: boolean;
}

/**
 * What an open meeting note has over any other: Resume beside the facts under
 * its title (`NoteResume`, drawn by `PropertyChips`), and, once it is picked
 * back up, the same floating recorder the meeting's own page has. "where is
 * the resume state" (Dev, 2026-12-27): it is here, on the note the meeting
 * became, on a phone and a computer alike.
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
  const { live, offer } = useCarriedOn(note, summary);
  const apart = live !== null && !wide && typing;
  useTakesPlace(note?.path ?? null, root);
  // The recorder's place on the page, there whether or not it is. End takes its own key away, and the note has the keyboard then.
  const keys = useRef<View | null>(null);
  useKeysKeepPlace(keys, live !== null, root);
  // Resume is up beside the facts and goes as it starts: the keyboard that pressed it is left on Pause.
  const resumed = useRef(false);
  useEffect(() => {
    if (live !== null && resumed.current && document.activeElement === document.body) firstKey(keys)?.focus({ preventScroll: true });
    resumed.current = false;
  }, [live !== null]);
  const resume = offer === null ? null : { ...offer, onResume: () => {
    resumed.current = Platform.OS === "web";
    offer.onResume();
  } };
  // Picked back up from the side panel, whose Resume goes as it starts: the note already here has the place, unless its own keys just took it.
  useHoldsPlace(() => (live === null ? null : (root.current as unknown as HTMLElement | null)), String(live !== null));
  useOffersNoteSummary(note?.path ?? null, summary, note?.canEdit === true);

  return (
    <View ref={root} {...TAKES_FOCUS} style={[styles.fill, styles.noRing, live !== null && !wide && { paddingBottom: Math.max(room, insets.bottom) }]}>
      {live === null ? null : <ShowsMeeting />}
      <NoteRecording.Provider value={live !== null}>
        <NoteResume.Provider value={resume}>
          <KeyboardRoomMade.Provider value={live !== null && !wide}>
            {/* A computer's editor keeps the line being typed over the bar (`footRoom`). A phone's scrolls to the keyboard's edge, so while it is up the bar has a strip of its own instead. */}
            <View {...(live === null || apart ? {} : UNDER_BAR)} style={[styles.fill, apart && styles.underBar]}>{children}</View>
          </KeyboardRoomMade.Provider>
        </NoteResume.Provider>
      </NoteRecording.Provider>
      <View ref={keys} style={live === null ? null : overFoot}>{live === null ? null : <LiveFoot record={live} wide={wide} />}</View>
    </View>
  );
}

const UNDER_BAR = { dataSet: { footRoom: FOOT_ROOM } } as object;

const sameWorkspace = (a: string | null | undefined, b: string) => a?.replace(/^@/, "") === b.replace(/^@/, "");

const NEITHER = { live: null, offer: null } as const;

/** The meeting recording into this note now, or the way to carry its own on. */
function useCarriedOn(note: FramedNote | null, summary: MeetingSummary | undefined): { live: MeetingRecord | null; offer: ResumeOffer | null } {
  const snapshot = useMeetingsSnapshot();
  const [failed, setFailed] = useState<string | null>(null);
  const path = note?.path ?? null;
  const markdown = note?.markdown ?? "";
  const found = useMemo(() => (path === null ? null : continuationFromNote(path, markdown)), [path, markdown]);
  if (note === null || !note.canEdit) return NEITHER;

  const { live } = snapshot;
  if (live?.continues?.path === note.path && sameWorkspace(live.destination?.contextSlug, note.contextSlug)) return { live, offer: null };
  if (found === null) return NEITHER;

  const { meetingId } = found.continues;
  const coming = snapshot.records.some((record) => meetingIdOf(record) === meetingId && landing(record));
  // The part just ended is on its way into this note.
  if (coming) return { live: null, offer: { onResume: () => {}, writing: true, failed: false } };
  if (!mayResume({ records: snapshot.records, live, canContinue: snapshot.canContinue, meetingId })) return NEITHER;

  const onResume = () => {
    setFailed(null);
    void meetings
      .continueMeeting({ continues: found.continues, title: found.title, destination: destinationForNote(note.contextSlug, note.path) })
      .then((id) => (id === null ? setFailed(note.path) : undefined), () => setFailed(note.path));
  };
  return { live: null, offer: { onResume, writing: summary?.pending === true, failed: failed === note.path } };
}

/** Ended, and on its way into the note. */
const landing = (record: MeetingRecord) => record.session.state === "finalizing";

const styles = StyleSheet.create({ fill: { flex: 1, minHeight: 0 }, noRing: NO_RING, underBar: { paddingBottom: FOOT_ROOM } });
