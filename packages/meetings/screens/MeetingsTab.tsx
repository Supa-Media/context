/**
 * The Meetings tab beside a page: the meeting recording now, what is coming up today, and the ones past. A list, whose
 * every row goes somewhere: to the meeting's note, or to its own page while it has none. The host draws its frame.
 */
import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Button, fonts, ListGroup, ListRow, pointerType, space, StatusWords, Text, TextLink, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { MeetingsApp, MeetingView } from "../src/contract";
import { folderLabel, type PastMeeting } from "../src/directory.js";
import type { CalendarEvent } from "../src/protocol.js";
import { nextMeeting } from "../src/scheduled.js";
import type { ComputerBrowser } from "./CallSound";
import { Scheduled, stillToCome, TODAY_SHOWN } from "./ComingUp";
import { meetingRows, RUNNING, type MeetingRow, type NotePlace } from "./logic/meetingRows";
import { lengthWords, shortWhen, startWords } from "./logic/words";
import { RecordingNow } from "./RecordingNow";
import type { HearSound } from "./SoundMeter";
import { useHeld, useMeetings, useNow } from "./useMeetingsApp";

/** The page of all meetings has the rest. */
const PAST_SHOWN = 8;

/** Today on the person's calendars, and which of those did not answer. */
export interface CalendarDay {
  readonly meetings: readonly CalendarEvent[];
  /** Calendars, by address, that have to be signed in to again. */
  readonly reconnect: readonly string[];
  /** Calendars, by address, that did not answer just now. */
  readonly unanswered: readonly string[];
  /** None of them answered just now. */
  readonly unavailable: boolean;
}

export interface MeetingsTabProps {
  readonly app: MeetingsApp;
  /** The meeting notes the server lists; null while it has not answered. */
  readonly notes: readonly PastMeeting[] | null;
  readonly today: CalendarDay;
  /** The page beside this is the running meeting, which has its controls: a second set would be one meeting drawn twice. */
  readonly beside: boolean;
  /** The one meeting that can be carried on, and what does. */
  readonly resume: { readonly note: NotePlace; readonly onResume: () => void } | null;
  readonly hear: HearSound;
  readonly browser: ComputerBrowser | null;
  readonly onMacApp: () => void;
  /** Where a calendar is signed in to again; null for somebody who can't. */
  readonly onReconnect: (() => void) | null;
  /** Null where nothing can be started, as on the demo; so are the next two where there is nothing to open. */
  readonly onNew: (() => void) | null;
  readonly onJoin: ((meeting: CalendarEvent) => void) | null;
  readonly onAll: (() => void) | null;
  readonly onNote: ((note: NotePlace) => void) | null;
  readonly onMeeting: (id: string) => void;
}

export function MeetingsTab({ app, notes, today, beside, resume, hear, browser, onMacApp, onReconnect, onNew, onJoin, onAll, onNote, onMeeting }: MeetingsTabProps) {
  const styles = useThemedStyles(makeStyles);
  const live = useMeetings(app.state, (state) => state.live());
  const held = useHeld(live);
  const openLive = (meeting: MeetingView) => {
    // A later part is recorded into its meeting's note, so that is its page.
    if (meeting.continuing !== null && meeting.destination !== null && onNote !== null) onNote({ workspace: meeting.destination.workspace, path: meeting.continuing });
    else onMeeting(meeting.id);
  };
  return (
    <>
      <View style={styles.head}>
        <Text variant="paneTitle" role="heading" aria-level={2} style={styles.title}>Meetings</Text>
        {live !== null || onNew === null ? null : <Button label="New meeting" kind="quiet" size="sm" onPress={onNew} testID="meetings-new" />}
      </View>
      {live === null ? null : beside ? (
        <Text variant="rowSub" style={styles.current} numberOfLines={2}>{live.title} · {held ? "Paused" : "Open"}</Text>
      ) : (
        <RecordingNow app={app} meeting={live} hear={hear} browser={browser} onMacApp={onMacApp} onOpen={() => openLive(live)} />
      )}
      <View style={styles.body}>
        <Lists app={app} notes={notes} today={today} running={live !== null} resume={live === null ? resume : null} onReconnect={onReconnect} onJoin={onJoin} onAll={onAll} onNote={onNote} onMeeting={onMeeting} />
      </View>
    </>
  );
}

type ListsProps = Pick<MeetingsTabProps, "app" | "notes" | "today" | "resume" | "onReconnect" | "onJoin" | "onAll" | "onNote" | "onMeeting"> & { readonly running: boolean };

function Lists({ app, notes, today, running, resume, onReconnect, onJoin, onAll, onNote, onMeeting }: ListsProps) {
  const styles = useThemedStyles(makeStyles);
  const meetings = useMeetings(app.state, (state) => state.meetings());
  const now = useNow(30_000);
  const coming = onJoin === null ? [] : stillToCome(today.meetings, now);
  // The clock is only asked whether a note's meeting has started, so time passing makes no new list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const past = useMemo(() => meetingRows(over(meetings), notes ?? [], now, true), [meetings, notes]);
  const troubles = [
    today.reconnect.length === 0 ? null : { id: "reconnect", words: `Signed out of ${today.reconnect.join(", ")}.`, press: onReconnect },
    today.unanswered.length === 0 ? null : { id: "unanswered", words: `Google didn't answer for ${today.unanswered.join(", ")} just now. Trying again.`, press: null },
    !today.unavailable ? null : { id: "unavailable", words: "Google didn't answer just now. Trying again.", press: null },
  ].filter((each) => each !== null);
  const open = (row: MeetingRow) => {
    // A note still owed something, such as words that were not sent, is opened on the page that says so.
    const owed = row.recordingId !== null && (app.state.meeting(row.recordingId)?.looseEnds.length ?? 0) > 0;
    if (row.note !== null && onNote !== null && !owed) onNote(row.note);
    else if (row.recordingId !== null) onMeeting(row.recordingId);
  };
  return (
    <ScrollView contentContainerStyle={styles.lists} testID="aside-meetings">
      {running || coming.length > 0 || past.length > 0 || troubles.length > 0 || notes === null ? null : <Text variant="rowSub" style={styles.empty} testID="aside-no-meeting">No meetings yet.</Text>}
      {coming.length === 0 && troubles.length === 0 ? null : (
        <View style={styles.section} testID="aside-today">
          <Today coming={coming} now={now} running={running} onJoin={onJoin} />
          {troubles.map(({ id, words, press }) => (
            <View key={id} style={styles.trouble}>
              <StatusWords tone="waiting" variant="foot" style={styles.words} testID={`aside-today-${id}`}>{words}</StatusWords>
              {press === null ? null : <TextLink label="Reconnect" accessibilityLabel="Reconnect in Settings" onPress={press} testID={`aside-today-${id}-go`} />}
            </View>
          ))}
        </View>
      )}
      {past.length === 0 ? null : (
        <View style={styles.section} testID="aside-past">
          <ListGroup title="Past" aside={onAll === null ? undefined : <TextLink label="See all" accessibilityLabel="See all meetings" onPress={onAll} testID="aside-past-all" />}>
            {past.slice(0, onAll === null ? undefined : PAST_SHOWN).map((row) => (
              <PastRow key={row.key} row={row} now={now} onResume={resume !== null && carriesOn(resume.note, row) ? resume.onResume : null} onOpen={row.recordingId === null && onNote === null ? null : open} />
            ))}
          </ListGroup>
        </View>
      )}
    </ScrollView>
  );
}

/** Those that are over. One picked back up is not, and neither are its earlier parts. */
function over(meetings: readonly MeetingView[]): MeetingView[] {
  const running = new Set(meetings.filter((each) => RUNNING.has(each.phase)).map((each) => each.meetingId));
  return meetings.filter((each) => !running.has(each.meetingId));
}

function Today({ coming, now, running, onJoin }: { coming: readonly CalendarEvent[]; now: number; running: boolean; onJoin: ((meeting: CalendarEvent) => void) | null }) {
  const styles = useThemedStyles(makeStyles);
  const [all, setAll] = useState(false);
  const next = running ? null : nextMeeting(coming, now, Number.POSITIVE_INFINITY);
  return (
    <>
      <ListGroup title="Coming up">
        {onJoin === null ? null : coming.slice(0, all ? undefined : TODAY_SHOWN).map((meeting) => (
          <Scheduled key={meeting.id} meeting={meeting} when={startWords(meeting, now)} next={meeting.id === next?.id} onJoin={onJoin} touch={false} />
        ))}
      </ListGroup>
      {all || coming.length <= TODAY_SHOWN ? null : <TextLink label={`${coming.length - TODAY_SHOWN} more today`} onPress={() => setAll(true)} style={styles.link} testID="aside-today-more" />}
    </>
  );
}

/** The same path in another workspace is another meeting. */
const carriesOn = (note: NotePlace, row: MeetingRow) => row.path === note.path && (row.note === null || row.note.workspace === note.workspace.replace(/^@/, ""));

function PastRow({ row, now, onResume, onOpen }: { row: MeetingRow; now: number; onResume: (() => void) | null; onOpen: ((row: MeetingRow) => void) | null }) {
  // One that only ever held typed notes has no length to say.
  const length = row.length === lengthWords(0) ? "" : row.length;
  const filed = row.note !== null;
  // The same words as on the page of all meetings.
  const stands = filed ? "" : row.left || "Not filed yet";
  const facts = [length, filed ? folderLabel(row.path) : stands].filter(Boolean).join(" · ");
  return (
    <ListRow
      role="link"
      oneLine
      title={row.title}
      sub={[shortWhen(row.when, now), length, stands].filter(Boolean).join(" · ")}
      {...(onOpen === null ? {} : { onPress: () => onOpen(row) })}
      label={row.recordingId === null ? `Open the note for ${row.title}, ${facts}` : `${row.title}, ${facts}`}
      {...(onResume === null ? {} : { button: <Button kind="quiet" size="sm" label="Resume" accessibilityLabel={`Resume ${row.title}`} onPress={onResume} testID="meetings-resume" /> })}
      testID={row.recordingId === null ? `aside-past-note-${row.path}` : `aside-meeting-row-${row.recordingId}`}
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    title: { fontFamily: fonts.body, fontSize: pointerType.h3, lineHeight: 28 },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.x4, paddingTop: space.x3, paddingBottom: space.x1 },
    current: { paddingHorizontal: space.x4, paddingVertical: space.x2 },
    body: { flex: 1, minHeight: 0 },
    lists: { paddingTop: space.x4, paddingBottom: space.x4, paddingHorizontal: space.x4, gap: space.x6 },
    empty: { color: colors.muted, paddingTop: space.x3 },
    section: { gap: 0, paddingTop: space.x1 },
    link: { paddingVertical: space.x2 },
    trouble: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingTop: space.x1 },
    words: { flexShrink: 1, alignSelf: "center" },
  });
