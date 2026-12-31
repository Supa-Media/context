/**
 * What a meeting's note has over any other: a way to carry the meeting on, and the recorder while that is happening. The
 * host draws the note, puts these two in their places beside it, and leaves both out of one the person may only read.
 */
import { useEffect, useMemo, useRef } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Text, TextLink, touchType, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { MeetingsApp, MeetingView, OpenNote } from "../src/contract";
import { meetingNoteFacts } from "../src/note.js";
import { BAR_ROOM, RecorderBar } from "./RecorderBar";
import type { HearSound } from "./SoundMeter";
import { useMeetings } from "./useMeetingsApp";

type Place = Pick<OpenNote, "workspace" | "path">;
const bare = (workspace: string) => workspace.replace(/^@/, "");
const goesInto = (meeting: MeetingView, note: Place) =>
  meeting.continuing === note.path && meeting.destination !== null && bare(meeting.destination.workspace) === bare(note.workspace);

/**
 * Resume, for the line of facts under the note's title; nothing for a note that is no meeting's, or one that can't be
 * carried on now.
 */
export function ResumeOnNote(props: {
  app: MeetingsApp;
  /** Its saved text: the meeting is the file, not what is being typed. */
  note: OpenNote;
  /** Its summary is being written, which is said in Resume's place. */
  writing: boolean;
  /** Resume was pressed: whoever pressed it from a keyboard is owed the recorder (`RecorderOnNote`'s `takesPlace`). */
  onResume: () => void;
  /** Why nothing started, for the host to say under the line, and `null` once that is no longer so. */
  onProblem: (words: string | null) => void;
}) {
  return <Resume key={`${bare(props.note.workspace)}/${props.note.path}`} {...props} />;
}

function Resume({ app, note, writing, onResume, onProblem }: Parameters<typeof ResumeOnNote>[0]) {
  const styles = useThemedStyles(makeStyles);
  const id = useMemo(() => meetingNoteFacts(note.markdown)?.meetingId ?? null, [note.markdown]);
  // The part just ended is on its way into this note.
  const coming = useMeetings(app.state, (state) => id !== null && state.meetings().some((each) => each.meetingId === id && (each.phase === "saving" || each.phase === "transcribing")));
  const offered = useMeetings(app.state, (state) => id !== null && state.canResume({ note }));
  const busy = useRef(false);
  const here = useRef(true);
  const say = useRef(onProblem);
  say.current = onProblem;
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      say.current(null);
    };
  }, []);
  const resume = async () => {
    if (busy.current) return;
    busy.current = true;
    say.current(null);
    onResume();
    const started = await app.actions.resumeMeeting({ note });
    busy.current = false;
    // One discarded as it opened, or left behind by a sign-out, is nobody's microphone.
    if (!started.ok && started.why !== "not-now" && started.why !== "not-ready" && here.current) say.current("Couldn't start recording. Check that the microphone is allowed, and try again.");
  };
  if (coming || (offered && writing)) return <Text style={styles.writing} testID="meeting-writing">Writing the summary…</Text>;
  return offered ? <TextLink label="Resume" accessibilityLabel="Resume recording this meeting" onPress={() => void resume()} testID="meeting-resume" /> : null;
}

/** The recorder over the note's foot while a meeting records into it. The host leaves `BAR_ROOM` under the note's last line. */
export function RecorderOnNote({ app, note, wide, hear, takesPlace }: { app: MeetingsApp; note: Place; wide: boolean; hear: HearSound; /** Resume went as it started, so the keyboard that pressed it is left on Pause. */ takesPlace: () => boolean }) {
  const live = useMeetings(app.state, (state) => state.live());
  const bar = useRef<View | null>(null);
  const into = live !== null && goesInto(live, note);
  useEffect(() => {
    if (!into || Platform.OS !== "web" || !takesPlace() || document.activeElement !== document.body) return;
    (bar.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>('[role="button"], button')?.focus({ preventScroll: true });
    // Only as it appears.
  }, [into]);
  return into ? <View ref={bar} style={styles.over}><RecorderBar app={app} meeting={live} hear={hear} wide={wide} /></View> : null;
}

const styles = StyleSheet.create({ over: { marginTop: -BAR_ROOM, zIndex: 2, pointerEvents: "box-none" } });
const makeStyles = (colors: Colors) => StyleSheet.create({ writing: { flexShrink: 1, fontSize: touchType.meta, lineHeight: 22, color: colors.muted } });
