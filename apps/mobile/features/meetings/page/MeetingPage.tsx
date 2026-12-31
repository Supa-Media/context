import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SAFE_AREA_MARK } from "../../app/Screen";
import { noteColumnWidth } from "../../app/columns";
import type { MenuItem } from "../../console/files/menuItem";
import { Breadcrumb } from "../../console/files/Breadcrumb";
import { InkIcon } from "../../console/phoneShell/makeMenu";
import { useKeyboardUp } from "../../console/phoneShell/useKeyboardUp";
import { writeClipboard } from "../../design/clipboard";
import type { IconName } from "../../design/components/Icon";
import { MoreMenu } from "../../design/components/MoreMenu";
import { PhoneKey } from "../../console/phoneShell/PhoneKeys";
import { Text } from "../../design/components/Text";
import { Button } from "../../design/components/Button";
import { Dialog, DialogActions } from "../../design/components/Dialog";
import { useKeyboardRoom } from "../../design/keyboardRoom";
import { dismissKeyboard } from "../../design/keyboardSticky";
import { fonts, layout, pointerType, space, touchType } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { BackgroundCaptureWarning } from "../components/BackgroundCaptureWarning";
import { CallAudioWarning } from "../components/CallAudioWarning";
import { handPlaceTo, NO_RING, scrollerOf, TAKES_FOCUS, useHoldsPlace } from "./keepsPlace";
import { asDrawn, type LineMark } from "./lineMarks";
import { MeetingTitleField } from "../components/MeetingTitleField";
import { NotesPad, type NotesPadControls } from "../components/NotesPad";
import { OpenCallButton } from "../components/OpenCallButton";
import { meetings } from "../controller";
import { endedAudioLine, liveAudioLine } from "../keptAudio";
import { INBOX_FOLDER } from "../destination";
import { meetingLanding, removalLanding } from "../landing";
import { renderMeetingNote } from "../note";
import { noteEditorHref } from "../noteLink";
import { isMeetingId } from "../protocol";
import type { MeetingRecord } from "../record";
import { isLive, UNTITLED_MEETING } from "../session";
import { useShowsMeeting } from "../shownMeeting";
import { useMeetingsSnapshot } from "../useMeetings";
import { FOOT_ROOM, LiveFoot, overFoot } from "./MeetingFoot";
import { meetingFacts } from "./meetingFacts";
import { MeetingOutcome } from "./MeetingOutcome";
import { MeetingTranscript } from "./MeetingTranscript";
import { savedLoose } from "./savedLoose";

/**
 * A meeting, on the note page.
 *
 * "I'd love to keep it using the existing note page just with a little bit of
 * additions" (Dev, 2026-12-27, who then approved the mock this follows). So it
 * is a note's title, a quiet line under it, and room to write; the additions
 * are the recorder over its foot (`MeetingFoot`) and the transcript folded at the
 * end. One component on a phone, where it is a page, and on a computer, where
 * it stands where a note would (`features/console/meetingPage/`).
 *
 * ## Before and after End is one page
 *
 * End does not go anywhere: the recorder goes, the length appears, and the summary
 * says it is being written over the notes that were typed. When the note is in
 * the workspace the page becomes that note (`onNote`), which has Resume beside its facts and
 * Redo summary of its own. It stays only while there is something the note
 * cannot say: it was not sent, not filed, or saved with a loose end.
 *
 * ## Nothing that arrives while somebody types may touch the caret
 *
 * Words and seconds arrive all the time and re-render this component. The pad
 * and the title are uncontrolled and memoised on stable callbacks, so neither
 * hears of it; `meetingsTyping.test.ts` counts the renders.
 */
export function MeetingPage({ meetingId, wide = false, onBack, onNote, onFolder }: {
  meetingId: string;
  /** Where a note would be, beside the files: no Back key and a note's column. */
  wide?: boolean;
  onBack: () => void;
  /** Open the folder its note goes in, from the path over the page. */
  onFolder?: (path: string, slug: string | null) => void;
  /** Its note is written: go to it, in this page's place. */
  onNote: (href: string, path: string, slug: string | null) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const snapshot = useMeetingsSnapshot();
  const active = useMemo(() => ({ current: true }), [meetingId]);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, [active]);
  const record = useMemo(() => snapshot.records.find((each) => each.session.id === meetingId) ?? null, [snapshot.records, meetingId]);
  const live = record !== null && isLive(record.session.state);
  useShowsMeeting(live);

  const root = useRef<View | null>(null);
  const room = useKeyboardRoom(root);
  const insets = useSafeAreaInsets();
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);

  const note = record !== null && record.session.state === "complete" && savedLoose(record).length === 0 ? noteEditorHref(record) : null;
  const goTo = useRef(onNote);
  goTo.current = onNote;
  const path = record?.session.notePath ?? "";
  const slug = record?.destination?.contextSlug ?? null;
  useEffect(() => {
    if (note === null) return;
    handPlaceTo(path, root);
    goTo.current(note, path, slug);
  }, [note, path, slug]);

  // What was copied while it recorded is not the whole of what it became.
  useEffect(() => setCopied(null), [live]);
  const copy = useCallback(() => {
    if (record === null) return;
    void writeClipboard(renderMeetingNote(record.session)).then((ok) => setCopied(ok ? "copied" : "failed"));
  }, [record]);

  const gone = record !== null ? null : !isMeetingId(meetingId) ? "dead-link" : snapshot.status !== "ready" ? "loading" : "missing";
  return (
    <View ref={root} {...(wide ? {} : SAFE_AREA_MARK)} style={[styles.page, { paddingBottom: Math.max(room, wide ? 0 : insets.bottom) }, !wide && { paddingTop: insets.top }]} testID={live ? "live-meeting" : gone === "loading" ? "meeting-loading" : "meeting-note"}>
      <View style={wide ? styles.barWide : styles.bar}>
        {wide ? (
          <View style={styles.path}>
            <Breadcrumb path={path || `${record?.destination?.folder ?? INBOX_FOLDER}/meeting.md`} quiet onSelectFolder={(folder) => onFolder?.(folder, slug)} history={{ canBack: true, canForward: false, onBack, onForward: NOWHERE }} />
          </View>
        ) : (
          <PhoneKey icon="chevronLeft" label="Back" onPress={onBack} testID="meeting-back" />
        )}
        {record === null ? null : <PageActions key={live ? "live" : "ended"} record={record} live={live} touch={!wide} onCopy={copy} onGone={() => { if (active.current) onBack(); }} />}
      </View>
      {record === null ? (
        gone === "loading" ? null : (
          <Text style={[styles.quiet, styles.column, wide && styles.columnWide]} testID={`meeting-${gone}`}>
            {gone === "dead-link" ? "That link doesn't point at a meeting." : "That meeting is not on this device."}
          </Text>
        )
      ) : record.discarding ? (
        <Text style={[styles.quiet, styles.column, wide && styles.columnWide]}>{removalLanding(record)?.detail ?? snapshot.captureError ?? "Removal pending. Try Discard again."}</Text>
      ) : (
        <Written key={meetingId} record={record} live={live} wide={wide} copied={copied} typing={room > 0} />
      )}
    </View>
  );
}

function Written({ record, live, wide, copied, typing }: { record: MeetingRecord; live: boolean; wide: boolean; copied: "copied" | "failed" | null; typing: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const snapshot = useMeetingsSnapshot();
  const keyboardUp = useKeyboardUp();
  const { session } = record;
  const id = session.id;
  // Stable across every render, so nothing that arrives re-renders the fields somebody is typing in.
  const onChangeText = useCallback((text: string) => meetings.setNotes(id, text), [id]);
  const onChangeTitle = useCallback((text: string) => meetings.setTitle(id, text), [id]);
  const pad = useRef<NotesPadControls>(null);
  const toNotes = useCallback(() => pad.current?.focus(), []);
  const page = useRef<ScrollView | null>(null);
  const landing = live ? null : meetingLanding(record);
  const waiting = session.state === "finalizing" && landing?.kind === "pending" && record.attempts === 0;
  useHoldsPlace(() => scrollerOf(page), `${session.state} ${landing?.kind} ${waiting}`);
  /*
    Notes can be added until the note is written from them. After that they are
    the note's, and a pad here would take words nothing will ever write out.
  */
  const writable = live || session.state === "finalizing" || session.state === "failed";
  /*
    A title is the meeting's until End and the note's after it. A rename while
    a finalize is being retried would file the same meeting under two names,
    and a part added to a note keeps the heading that note already has.
  */
  const nameable = live && record.continues === undefined;

  const facts = meetingFacts(record, { live, now: Date.now() });
  const trouble = live ? liveTrouble(record, snapshot) : null;
  const kept = live || session.state === "finalizing" ? null : endedAudioLine(snapshot.audio[id], snapshot.offline, session.state);

  const head = (
    <View>
      {nameable ? (
        <MeetingTitleField
          initialValue={session.title === UNTITLED_MEETING ? "" : session.title}
          onChangeText={onChangeTitle}
          placeholder="New meeting"
          onDone={toNotes}
          onPage={wide ? "computer" : "phone"}
          testID="meeting-title"
        />
      ) : (
        <Text style={[styles.title, wide && styles.titleWide]} accessibilityRole="header" testID={live ? "meeting-title-static" : "meeting-title"}>
          {session.title}
        </Text>
      )}
      <View style={styles.facts}>
        <Text style={styles.quiet} testID="meeting-facts">
          {facts.join(" · ")}
        </Text>
        {live ? <OpenCallButton session={session} link testID="meeting-open-call" /> : null}
      </View>
    </View>
  );

  const warnings = (
    <>
      {copied === null ? null : (
        <Text style={copied === "failed" ? [styles.quiet, styles.warn] : styles.quiet} testID="meeting-copy-said">
          {copied === "copied" ? live ? "What is written so far is on your clipboard." : "The whole note is on your clipboard." : "Couldn't reach the clipboard, so nothing was copied. It is all still here."}
        </Text>
      )}
      {trouble === null ? null : (
        <Text style={[styles.quiet, trouble.warn && styles.warn]} testID={trouble.id}>
          {trouble.line}
        </Text>
      )}
      {live ? <BackgroundCaptureWarning message={snapshot.backgroundCaptureWarning} /> : null}
      {live ? <CallAudioWarning /> : null}
    </>
  );

  const pads = !writable ? null : (
    <NotesPad
      key={live ? "live" : "ended"}
      initialValue={session.notes}
      onChangeText={onChangeText}
      autoFocus={live && session.notes === ""}
      placeholder={live && snapshot.typedOnly ? "Write your notes here." : live ? "Write your own notes, or just talk. The summary comes when you end." : "Add what you did not have time to type."}
      style={wide ? styles.padWide : styles.pad}
      grows
      controls={pad}
      testID={live ? "meeting-notes" : "meeting-own-notes-pad"}
    />
  );

  const ended = live ? null : (
    <>
      {waiting ? null : <MeetingOutcome record={record} />}
      {kept === null ? null : (
        <Text style={styles.quiet} testID="meeting-audio-kept">
          {kept}
        </Text>
      )}
      {session.state === "empty" ? null : (
        <View testID="meeting-summary">
          <Text style={[styles.heading, wide && styles.headingWide]} accessibilityRole="header">
            Summary
          </Text>
          <Text style={[styles.body, wide && styles.bodyWide, session.enhanced === null && styles.faint]}>{session.enhanced ?? summaryLine(record, snapshot)}</Text>
        </View>
      )}
      <View testID="meeting-own-notes">
        {writable || session.notes.trim() !== "" ? (
          <Text style={[styles.heading, wide && styles.headingWide]} accessibilityRole="header">
            My notes
          </Text>
        ) : null}
        {writable ? pads : <Text style={[styles.body, wide && styles.bodyWide]}>{asDrawn(session.notes)}</Text>}
      </View>
    </>
  );

  const column = [styles.column, wide && styles.columnWide];
  const transcript = live && snapshot.typedOnly && session.transcript.length === 0 ? null : <MeetingTranscript record={record} live={live} />;
  /*
    In a browser the page scrolls as one, as a note does. In the app the pad
    keeps a scroller of its own while it records: that is the one the caret is
    known to stay in sight of over the keyboard, and the transcript waits
    under it until the keyboard is down.
  */
  const oneScroll = !live || Platform.OS === "web";
  return (
    <>
      {oneScroll ? (
        <ScrollView ref={page} {...TAKES_FOCUS} style={[styles.fill, styles.noRing, live && Platform.OS === "web" && CARET_ROOM]} contentContainerStyle={[styles.scrolled, live && styles.scrolledLive]} keyboardShouldPersistTaps="handled" testID="meeting-scroll">
          <View style={[column, styles.stack]}>
            {head}
            {warnings}
            {live ? pads : ended}
            {transcript}
          </View>
        </ScrollView>
      ) : (
        <View style={[styles.fill, column, styles.stack, styles.underBar]}>
          {head}
          {warnings}
          <View style={styles.fill}>{pads}</View>
          {keyboardUp ? null : <ScrollView style={styles.said}>{transcript}</ScrollView>}
        </View>
      )}
      {live ? (
        <>
          {wide && record.typedOnly ? null : <View style={overFoot}><LiveFoot record={record} wide={wide} /></View>}
          {!wide && (keyboardUp || typing) ? <WriteKeys onMark={(mark) => pad.current?.mark(mark)} /> : null}
        </>
      ) : null}
    </>
  );
}

/** The few keys over the keyboard: the two kinds of list, and the way to put the keyboard away. */
function WriteKeys({ onMark }: { onMark: (mark: LineMark) => void }) {
  const styles = useThemedStyles(makeStyles);
  const key = (icon: IconName, label: string, mark: LineMark) => (
    <Pressable onPress={() => onMark(mark)} role="button" accessibilityLabel={label} {...HOLDS_FOCUS} style={({ pressed }) => [styles.writeKey, pressed && styles.pressed]} testID={`meeting-key-${icon}`}>
      <InkIcon name={icon} />
    </Pressable>
  );
  return (
    <View style={styles.writeKeys}>
      {key("checkCircle", "To-do", "☐ ")}
      {key("bulletList", "List", "• ")}
      <View style={styles.fill} />
      <Pressable onPress={dismissKeyboard} role="button" accessibilityLabel="Hide the keyboard" style={({ pressed }) => [styles.writeKey, styles.done, pressed && styles.pressed]} testID="meeting-keyboard-hide">
        <Text style={styles.doneWord}>Done</Text>
      </Pressable>
    </View>
  );
}

/** A browser scrolls the line being typed clear of the recorder over the page's foot, not only into the window. */
const CARET_ROOM = { scrollPaddingBottom: FOOT_ROOM } as object;

/** A press on a key must not take the focus from the notes, which would put the keyboard away. */
const HOLDS_FOCUS = Platform.OS === "web" ? ({ onMouseDown: (event: { preventDefault(): void }) => event.preventDefault() } as object) : {};

const NOWHERE = () => {};

type Act = "finish" | "copy" | "discard";

/**
 * What else can be done here. Discard is the one thing in the product that
 * destroys a recording, so it asks first, in the app's own dialog.
 */
function PageActions({ record, live, touch, onCopy, onGone }: { record: MeetingRecord; live: boolean; touch: boolean; onCopy: () => void; onGone: () => void }) {
  const [asking, setAsking] = useState(false);
  const typed = record.typedOnly === true;
  const items: MenuItem<Act>[] = [
    ...(live && typed && !touch ? [{ id: "finish" as const, label: "Finish notes", testID: "meeting-finish-notes" }] : []),
    ...(record.discarding ? [] : [{ id: "copy" as const, label: "Copy text", leading: <InkIcon name="copy" />, testID: "meeting-copy" }]),
    // A part added to a note has nothing of its own on screen to throw away but the sound; the note is kept.
    ...(live || record.discarding ? [{ id: "discard" as const, label: typed ? "Discard notes" : "Discard recording", leading: <InkIcon name="trash" />, separatorBefore: !record.discarding, testID: "meeting-discard" }] : []),
  ];
  const discard = () => {
    setAsking(false);
    const generation = meetings.held;
    void meetings.discard(record.session.id).then(() => {
      if (meetings.held !== generation) return;
      if (!meetings.getSnapshot().records.some((each) => each.session.id === record.session.id)) onGone();
    });
  };
  return (
    <>
      <MoreMenu
        items={items}
        label="Meeting actions"
        touch={touch}
        onSelect={(id) => {
          if (id === "finish") return void meetings.end();
          if (id === "copy") return onCopy();
          setAsking(true);
        }}
        testID="meeting-actions"
      />
      {!asking ? null : (
        <Dialog title={typed ? "Discard these notes?" : "Discard this recording?"} onClose={() => setAsking(false)} testID="meeting-discard-ask">
          <Text variant="rowSub">{typed ? "The typed notes will be deleted. This cannot be undone." : `The recording and what you typed will be deleted. This cannot be undone. ${record.continues ? "The note it was being added to stays as it is." : "A note already saved moves to the trash."}`}</Text>
          <DialogActions>
            <Button label="Cancel" variant="dialog" onPress={() => setAsking(false)} testID="meeting-discard-no" />
            <Button label="Discard" variant="dialogDanger" onPress={discard} testID="meeting-discard-yes" />
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}

/** What is keeping the words from being written, while it records: nothing in the ordinary case. */
function liveTrouble(record: MeetingRecord, snapshot: ReturnType<typeof useMeetingsSnapshot>): { id: string; line: string; warn: boolean } | null {
  const counts = snapshot.audio[record.session.id];
  // Storage failures must stay visible even while the network is down.
  const kept = snapshot.capture.audio && (record.session.transcription === "on-device" || Platform.OS !== "web" || (counts?.waiting ?? 0) > 0) ? liveAudioLine(counts, snapshot.offline, record.session.transcription === "on-device") : null;
  if (kept !== null && snapshot.captureError === null && (snapshot.offline || (counts?.waiting ?? 0) > 1)) return { id: "meeting-audio-kept", line: kept, warn: record.session.transcription !== "on-device" };
  // This meeting's own failure is newer and truer than what the device can do in general.
  if (snapshot.captureError !== null) return { id: "meeting-transcript-chip", line: snapshot.captureError, warn: true };
  if (!snapshot.capture.audio) return { id: "meeting-transcript-chip", line: snapshot.capture.unavailableReason ?? "Typed notes only.", warn: false };
  if (record.rejection !== undefined) return { id: "meeting-sync-chip", line: "This meeting is not reaching your workspace yet. It is kept on this device.", warn: true };
  return null;
}

/** What the summary is waiting for, in the words that are true of it. */
function summaryLine(record: MeetingRecord, snapshot: ReturnType<typeof useMeetingsSnapshot>): string {
  const { session } = record;
  if (session.state !== "finalizing") return "No summary yet. Your own notes are below, as you typed them.";
  const audio = endedAudioLine(snapshot.audio[session.id], snapshot.offline, session.state);
  if (audio !== null) return audio;
  if (snapshot.offline) return "The summary is written when you are back online. Your notes are safe on this device.";
  // Asked for and not answered: where it is waiting is said over this (`MeetingOutcome`).
  if (record.attempts > 0) return "The summary is written once the meeting is sent.";
  return "Writing the summary…";
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, minHeight: 0, backgroundColor: colors.noteSheet },
    fill: { flex: 1, minHeight: 0 },
    path: { flex: 1, minWidth: 0 },
    noRing: NO_RING,
    bar: { height: layout.phoneTopBar, paddingHorizontal: space.x4, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    barWide: { height: layout.noteBarHeight, paddingLeft: 24, paddingRight: space.x4, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    scrolled: { flexGrow: 1, paddingBottom: space.x8 },
    scrolledLive: { paddingBottom: FOOT_ROOM + space.x6 },
    underBar: { paddingBottom: FOOT_ROOM },
    column: { width: "100%", paddingHorizontal: space.x4 },
    columnWide: { alignSelf: "center", maxWidth: noteColumnWidth + layout.notePadX * 2, paddingHorizontal: layout.notePadX, paddingTop: space.x4 },
    stack: { gap: space.x6, paddingTop: space.x4 },
    title: { fontFamily: fonts.reading, fontSize: touchType.noteTitle, lineHeight: 34, fontWeight: "600", color: colors.text },
    titleWide: { fontSize: pointerType.noteTitle, lineHeight: 40 },
    facts: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2, marginTop: space.x2 },
    quiet: { fontFamily: fonts.body, fontSize: layout.phoneRowMeta, lineHeight: 20, color: colors.muted },
    warn: { color: colors.warnText },
    heading: { fontFamily: fonts.reading, fontSize: touchType.h2, lineHeight: 30, fontWeight: "600", color: colors.text, marginBottom: space.x3 },
    headingWide: { fontSize: pointerType.h2, lineHeight: 32 },
    body: { fontFamily: fonts.reading, fontSize: touchType.body, lineHeight: 26, color: colors.text },
    bodyWide: { fontSize: pointerType.body, lineHeight: 24 },
    faint: { color: colors.muted },
    pad: { paddingHorizontal: 0, paddingTop: 0, minHeight: 80, fontFamily: fonts.reading, fontSize: touchType.body, lineHeight: 26 },
    padWide: { paddingHorizontal: 0, paddingTop: 0, minHeight: 80, fontFamily: fonts.reading, fontSize: pointerType.body, lineHeight: 24 },
    said: { flexGrow: 0, maxHeight: "45%" },
    writeKeys: { height: 48, paddingHorizontal: space.x2, flexDirection: "row", alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    writeKey: { minWidth: layout.minTouchTarget, height: layout.minTouchTarget, alignItems: "center", justifyContent: "center" },
    done: { paddingHorizontal: space.x2 },
    doneWord: { fontFamily: fonts.body, fontSize: touchType.ui, fontWeight: "600", color: colors.accentText },
    pressed: { opacity: 0.6 },
  });
