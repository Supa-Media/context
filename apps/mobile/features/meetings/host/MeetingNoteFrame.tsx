import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useKeyboardUp } from "../../console/phoneShell/useKeyboardUp";
import { BAR_ROOM, RecorderOnNote, ResumeOnNote, useMeetingOnNote } from "../../console/plugins/bundledEverywhere";
import { KeyboardRoomMade, useKeyboardRoom } from "../../design/keyboardRoom";
import { meetingsApp } from "../meetingsApp";
import { NO_RING, TAKES_FOCUS, useHoldsPlace, useKeysKeepPlace, useTakesPlace } from "../page/keepsPlace";
import { NoteRecording, NoteResume } from "../page/noteRecording";
import { useOffersNoteSummary } from "../page/noteSummary";
import { hearSound } from "../screensHost";
import { ShowsMeeting } from "../shownMeeting";
import type { MeetingSummary } from "../useMeetingSummary";

/** The open note, as carrying its meeting on needs it. */
export interface FramedNote {
  readonly path: string;
  /** Its saved text: the meeting is the file, not what is being typed. */
  readonly markdown: string;
  readonly contextSlug: string;
  readonly canEdit: boolean;
}

/**
 * Context's part of a meeting's note: Resume beside the facts under its title, and the recorder over its foot with the
 * keyboard's room. It is round every note, so one that becomes a meeting, or starts to record, never mounts the editor
 * again and loses the caret.
 */
export function MeetingNoteFrame({ note, summary, wide, children }: { note: FramedNote | null; summary?: MeetingSummary; wide: boolean; children: ReactNode }) {
  const root = useRef<View | null>(null);
  const insets = useSafeAreaInsets();
  const room = useKeyboardRoom(root);
  const typing = useKeyboardUp() || room > 0;
  const { path = null, markdown = "", contextSlug = "", canEdit = false } = note ?? {};
  const open = useMemo(() => (path === null || !canEdit ? null : { workspace: contextSlug, path, markdown }), [canEdit, contextSlug, markdown, path]);
  const { recording, says } = useMeetingOnNote(meetingsApp, open);
  const apart = recording && !wide && typing;
  useTakesPlace(path, root);
  // The recorder's place on the page, there whether or not it is. End takes its own key away, and the note has the keyboard then.
  const keys = useRef<View | null>(null);
  useKeysKeepPlace(keys, recording, root);
  // Resume goes as it starts: the keyboard that pressed it is left on Pause, which the recorder asks as it appears.
  const resumed = useRef(false);
  useEffect(() => void (resumed.current = false), [recording]);
  // Picked back up from the side panel, whose Resume goes as it starts: the note already here has the place.
  useHoldsPlace(() => (recording ? (root.current as unknown as HTMLElement | null) : null), String(recording));
  useOffersNoteSummary(path, summary, canEdit);

  // Kept with its note: Resume moves as the properties are opened, and a refusal can come after another note was.
  const here = `${contextSlug}/${path}`;
  const [refused, setRefused] = useState<{ note: string; words: string | null } | null>(null);
  const problem = refused?.note === here ? refused.words : null;
  const onProblem = useCallback((words: string | null) => setRefused({ note: here, words }), [here]);
  const onResume = useCallback(() => void (resumed.current = Platform.OS === "web"), []);
  const writing = summary?.pending === true;
  const resume = useMemo(
    () => (open === null || !says ? null : { link: <ResumeOnNote app={meetingsApp} note={open} writing={writing} onResume={onResume} onProblem={onProblem} />, problem }),
    [onProblem, onResume, open, problem, says, writing],
  );

  return (
    <View ref={root} {...TAKES_FOCUS} style={[styles.fill, styles.noRing, recording && !wide && { paddingBottom: Math.max(room, insets.bottom) }]}>
      {recording ? <ShowsMeeting /> : null}
      <NoteRecording.Provider value={recording}>
        <NoteResume.Provider value={resume}>
          <KeyboardRoomMade.Provider value={recording && !wide}>
            {/* A computer's editor keeps the line being typed over the bar (`footRoom`). A phone's scrolls to the keyboard's edge, so while it is up the bar has a strip of its own instead. */}
            <View {...(recording && !apart ? ({ dataSet: { footRoom: BAR_ROOM } } as object) : {})} style={[styles.fill, apart && { paddingBottom: BAR_ROOM }]}>{children}</View>
          </KeyboardRoomMade.Provider>
        </NoteResume.Provider>
      </NoteRecording.Provider>
      {/* As tall as the bar while it is there: Android gives no touch to what is drawn outside its parent. */}
      <View ref={keys} style={recording ? { marginTop: -BAR_ROOM, zIndex: 2, pointerEvents: "box-none" } : null}>{open === null ? null : <RecorderOnNote app={meetingsApp} note={open} wide={wide} hear={hearSound} takesPlace={() => resumed.current} />}</View>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1, minHeight: 0 }, noRing: NO_RING });
