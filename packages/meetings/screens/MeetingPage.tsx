/**
 * A meeting, on the note page: a note's title, a quiet line under it and room to write, with the recorder over its foot
 * and the transcript folded at the end. Before and after End it is one page: the recorder goes, the length appears, and
 * the summary says it is being written. Once the note is written the page gives way to it (`onNote`), and stays only
 * while there is something the note cannot say. The host draws the frame round it, and knows about the keyboard.
 *
 * Nothing that arrives while somebody types may touch the caret, so the title and the pad are memoised on functions that
 * never change, and words and seconds are read by the parts that draw them.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Banner, Busy, Button, EmptyState, fonts, Icon, layout, Loading, pointerType, space, StatusWords, Text, TextLink, touchType, useThemedStyles, type Colors, type IconName } from "@context/sdk/screens";
import type { MeetingsApp, MeetingView } from "../src/contract";
import { isMeetingId } from "../src/protocol.js";
import { callNameOf, safeJoinUrl } from "../src/scheduled.js";
import { CallSound, type CallSoundProps } from "./CallSound";
import { asDrawn, type LineMark } from "./logic/lineMarks";
import type { NotePlace } from "./logic/meetingRows";
import { factsOf, gaveUp, isRunning, settled, soundLeft, summaryWaits, troubleOf, WRITING } from "./logic/pageWords";
import { NotesPad, type NotesPadKeys } from "./NotesPad";
import { noteBeside, Outcome } from "./Outcome";
import { PageActions } from "./PageActions";
import { BAR_ROOM, RecorderBar } from "./RecorderBar";
import type { HearSound } from "./SoundMeter";
import { TitleField } from "./TitleField";
import { Transcript, type HearWords } from "./Transcript";
import { useMeetings } from "./useMeetingsApp";

const WEB = Platform.OS === "web";

export interface MeetingPageProps {
  readonly app: MeetingsApp;
  readonly id: string;
  /** Where a note would be, beside the files: a note's column, and no Back key. */
  readonly wide: boolean;
  /** What is at the bar's left: the way back, or the path the note will have. */
  readonly leading: ReactNode;
  /** The keyboard is over the page, and what puts it away. */
  readonly typing: boolean;
  readonly onDoneTyping: () => void;
  readonly hear: HearSound;
  readonly hearWords: HearWords;
  readonly browser: CallSoundProps["browser"];
  readonly onMacApp: () => void;
  /** Its note is written, and says everything there is to say: go to it, in this page's place. */
  readonly onNote: (note: NotePlace) => void;
  /** Read only for a meeting that is not on this device. */
  readonly elsewhere?: Elsewhere;
  readonly onGone: () => void;
  /** Null where nothing new is recorded. */
  readonly onRecordAgain: (() => void) | null;
  /** Puts the whole meeting on the clipboard; false when it could not. */
  readonly onCopy: (id: string) => Promise<boolean>;
}

/** Where a meeting this device doesn't hold is: still being looked for, recorded in another tab, or nowhere it knows of. */
export type Elsewhere = { readonly kind: "looking" } | { readonly kind: "tab"; readonly note: NotePlace | null } | { readonly kind: "unknown" };

const NOWHERE: Elsewhere = { kind: "unknown" };

/** One page a meeting: what was asked of one answers nothing on the next. */
export function MeetingPage(page: MeetingPageProps) {
  return <Page key={page.id} {...page} />;
}

function Page(page: MeetingPageProps) {
  const { app, id, wide, leading, onCopy, onGone, elsewhere = NOWHERE } = page;
  const styles = useThemedStyles(makeStyles);
  const meeting = useMeetings(app.state, (state) => state.meeting(id));
  const ready = useMeetings(app.state, (state) => state.device().status === "ready");
  const failure = useMeetings(app.state, (state) => state.notices().captureError);
  const live = meeting !== null && isRunning(meeting);

  const goTo = useRef(page.onNote);
  goTo.current = page.onNote;
  const workspace = meeting?.destination?.workspace;
  const written = meeting?.phase === "saved" && meeting.outcome === null && meeting.looseEnds.length === 0 && workspace !== undefined ? meeting.notePath : null;
  useEffect(() => {
    if (written !== null && workspace !== undefined) goTo.current({ workspace, path: written });
  }, [written, workspace]);

  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  // A discard takes a moment, and only one that was left behind, or takes longer than that, has something to say.
  const discarding = meeting?.phase === "discarding";
  const [stuck, setStuck] = useState(discarding);
  useEffect(() => {
    if (!discarding) return undefined;
    const later = setTimeout(() => setStuck(true), 3_000);
    return () => clearTimeout(later);
  }, [discarding]);
  /** One already said yes to, that the device could not finish. */
  const discard = async () => {
    const done = await app.actions.discard(id);
    if (done.ok && here.current && app.state.meeting(id) === null) onGone();
  };
  const [copied, setCopied] = useState<boolean | null>(null);
  // What was copied while it recorded is not the whole of what it became.
  useEffect(() => setCopied(null), [live]);

  const column = [styles.column, wide && styles.columnWide];
  return (
    <>
      <View style={wide ? styles.barWide : styles.bar}>
        {leading}
        {meeting === null ? null : (
          <PageActions key={live ? "live" : "ended"} app={app} meeting={meeting} wide={wide} onCopy={() => void onCopy(id).then((ok) => here.current && setCopied(ok))} onGone={() => here.current && onGone()} />
        )}
      </View>
      {meeting === null ? (
        // Asked first whether it is here: a meeting this device holds is shown, whatever its id looks like.
        !isMeetingId(id) ? <View style={styles.alone}><EmptyState headline="That link doesn't point at a meeting." testID="meeting-dead-link" /></View>
          : !ready || elsewhere.kind === "looking" ? <Loading words="Opening the meeting" place="pane" testID="meeting-opening" />
          : elsewhere.kind === "tab" ? <View style={styles.alone}><RecordedInTab note={elsewhere.note} onNote={page.onNote} /></View>
          : <View style={styles.alone}><EmptyState headline="That meeting is not on this device." testID="meeting-missing" /></View>
      ) : meeting.phase === "discarding" ? (
        <View style={[...column, styles.stack]}>
          {/* Its own title went with what was removed first. */}
          <Text style={[styles.title, wide && styles.titleWide]} accessibilityRole="header">Discarding this meeting</Text>
          {failure === null && meeting.outcome === null && !stuck ? null : <Banner status="blocked" compact={!wide} title={meeting.outcome?.title ?? "Not discarded yet"} action={<Button kind="quiet" size="sm" label="Try again" accessibilityLabel="Try discarding this meeting again" onPress={() => void discard()} testID="meeting-discard-again" />} testID="meeting-discarding">
            {meeting.outcome?.detail ?? failure ?? "Some of it is still on this device."}
          </Banner>}
        </View>
      ) : (
        <Written {...page} meeting={meeting} live={live} copied={copied} />
      )}
    </>
  );
}

function Written({ app, meeting, live, wide, copied, typing, onDoneTyping, hear, hearWords, browser, onMacApp, onNote, onRecordAgain }: MeetingPageProps & { meeting: MeetingView; live: boolean; copied: boolean | null }) {
  const styles = useThemedStyles(makeStyles);
  const { id, phase, outcome } = meeting;
  const { state, actions } = app;
  const device = useMeetings(state, (each) => each.device());
  const notices = useMeetings(state, (each) => each.notices());
  const sound = useMeetings(state, (each) => each.sound(id));
  const onNotes = useCallback((markdown: string) => void actions.setNotes(id, markdown), [actions, id]);
  const onTitle = useCallback((title: string) => void actions.setTitle(id, title), [actions, id]);
  const pad = useRef<NotesPadKeys>(null);
  const toNotes = useCallback(() => pad.current?.focus(), []);
  const scroller = useRef<ScrollView | null>(null);

  const over = !live;
  const waiting = over && outcome?.kind === "pending" && !meeting.tried;
  useHoldsPlace(scroller, `${phase} ${outcome?.kind} ${waiting}`);
  // Notes can be added until the note is written from them. After that they are the note's.
  const writable = !settled(meeting);
  const left = over && (settled(meeting) || gaveUp(meeting)) ? soundLeft(meeting, sound, device.offline) : null;
  const trouble = live ? troubleOf(meeting, sound, device, notices) : null;
  const call = live ? safeJoinUrl(meeting.callUrl) : null;
  const beside = noteBeside(meeting);
  const waits = meeting.summary === null ? summaryWaits(meeting, sound, device.offline) : null;
  const heading = [styles.heading, wide && styles.headingWide];
  const body = [styles.body, wide && styles.bodyWide];

  const head = (
    <View>
      {live && meeting.continuing === null ? (
        <TitleField initialValue={meeting.untitled ? "" : meeting.title} onChange={onTitle} onDone={toNotes} wide={wide} />
      ) : (
        // The note's own from End on, and from the start for a part added to one.
        <Text style={[styles.title, wide && styles.titleWide]} accessibilityRole="header" testID={live ? "meeting-title-static" : "meeting-title"}>{meeting.title}</Text>
      )}
      <View style={styles.facts}>
        <Text style={styles.quiet} testID="meeting-facts">{factsOf(meeting, Date.now())}</Text>
        {call === null ? null : <TextLink label={callNameOf(call) ?? "Open the call"} accessibilityLabel={`Open ${callNameOf(call) ?? "the call"}`} onPress={() => void Linking.openURL(call).catch(() => {})} testID="meeting-open-call" />}
        {beside === null ? null : <TextLink label="Open the note" onPress={() => onNote(beside)} testID="meeting-edit-note" />}
      </View>
    </View>
  );
  const warnings = (
    <>
      {copied === null ? null : (
        <StatusWords tone={copied ? "ok" : "blocked"} variant="rowSub" testID="meeting-copy-said">
          {!copied ? "Couldn't reach the clipboard, so nothing was copied. It is all still here." : live ? "What is written so far is on your clipboard." : "The whole note is on your clipboard."}
        </StatusWords>
      )}
      {trouble === null ? null : <StatusWords tone={trouble.warn ? "waiting" : "quiet"} variant="rowSub" testID={trouble.id}>{trouble.line}</StatusWords>}
      {!live || notices.background === null ? null : <StatusWords tone="waiting" variant="rowSub" testID="meeting-background-warning">{notices.background}</StatusWords>}
      {live ? <CallSound app={app} browser={browser} onMacApp={onMacApp} testID="meeting-call-audio-warning" /> : null}
    </>
  );
  const notes = !writable ? null : (
    <NotesPad
      key={live ? "live" : "ended"}
      initialValue={state.notes(id)}
      onChange={onNotes}
      autoFocus={live && state.notes(id) === ""}
      placeholder={!live ? "Add what you did not have time to type." : notices.notesOnly ? "Write your notes here." : "Write your own notes, or just talk. The summary comes when you end."}
      wide={wide}
      keys={pad}
      testID={live ? "meeting-notes" : "meeting-own-notes-pad"}
    />
  );
  const ended = live ? null : (
    <>
      {waiting ? null : <Outcome app={app} meeting={meeting} wide={wide} onNote={onNote} onRecordAgain={onRecordAgain} />}
      {left === null ? null : <StatusWords tone="waiting" variant="rowSub" testID="meeting-audio-kept">{left}</StatusWords>}
      {phase === "empty" && (settled(meeting) || sound.kept === 0) ? null : (
        <View testID="meeting-summary">
          <Text style={heading} accessibilityRole="header">Summary</Text>
          {waits === WRITING ? <StatusWords tone="quiet" variant="rowSub" leading={<Busy />}>{waits}</StatusWords> : <Text style={[...body, waits !== null && styles.faint]}>{waits ?? meeting.summary}</Text>}
        </View>
      )}
      <View testID="meeting-own-notes">
        {writable || state.notes(id).trim() !== "" ? <Text style={heading} accessibilityRole="header">My notes</Text> : null}
        {notes ?? <Text style={body}>{asDrawn(state.notes(id))}</Text>}
      </View>
    </>
  );
  const transcript = <Said app={app} meeting={meeting} hearWords={hearWords} wide={wide} silent={live ? notices.notesOnly : phase === "empty"} boxed={live && !WEB} />;

  const column = [styles.column, wide && styles.columnWide];
  return (
    <>
      {over || WEB ? (
        <ScrollView ref={scroller} {...TAKES_FOCUS} style={[styles.fill, styles.noRing, live && WEB && CARET_ROOM]} contentContainerStyle={[styles.scrolled, live && styles.scrolledLive]} keyboardShouldPersistTaps="handled" testID="meeting-scroll">
          <View style={[column, styles.stack]}>{head}{warnings}{live ? notes : ended}{transcript}</View>
        </ScrollView>
      ) : (
        // In an app the pad keeps a scroller of its own while it records: the caret is known to stay in sight in that one.
        <View style={[styles.fill, column, styles.stack, styles.underBar]}>
          {head}
          {warnings}
          <View style={styles.fill}>{notes}</View>
          {typing ? null : transcript}
        </View>
      )}
      {!live ? null : <View style={styles.overFoot}><RecorderBar app={app} meeting={meeting} hear={hear} wide={wide} /></View>}
      {!live || wide || !typing ? null : <WriteKeys onMark={(mark) => pad.current?.mark(mark)} onDone={onDoneTyping} />}
    </>
  );
}

/** Only the tab with the microphone can show it as it goes, or end it. */
function RecordedInTab({ note, onNote }: { note: NotePlace | null; onNote: (note: NotePlace) => void }) {
  return (
    <EmptyState
      icon="mic"
      headline="This meeting is being recorded in another tab"
      detail="Keep that tab open, and end the meeting there."
      action={note === null ? undefined : { label: "Open its note", onPress: () => onNote(note), testID: "meeting-in-tab-note" }}
      testID="meeting-in-tab"
    />
  );
}

/** Typed notes, and a meeting with nothing in it, have no transcript unless something was heard. */
function Said({ silent, ...said }: Parameters<typeof Transcript>[0] & { silent: boolean }) {
  const none = useMeetings(said.app.state, (state) => state.transcript(said.meeting.id).length === 0);
  return silent && none ? null : <Transcript {...said} />;
}

/** The few keys over the keyboard: the two kinds of list, and the way to put the keyboard away. */
function WriteKeys({ onMark, onDone }: { onMark: (mark: LineMark) => void; onDone: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const key = (icon: IconName, label: string, mark: LineMark) => (
    <Pressable onPress={() => onMark(mark)} role="button" accessibilityLabel={label} {...HOLDS_FOCUS} style={({ pressed }) => [styles.writeKey, pressed && styles.pressed]} testID={`meeting-key-${icon}`}>
      <Icon name={icon} size={20} color={styles.ink.color} />
    </Pressable>
  );
  return (
    <View style={styles.writeKeys}>
      {key("checkCircle", "To-do", "☐ ")}
      {key("bulletList", "List", "• ")}
      <View style={styles.fill} />
      <Pressable onPress={onDone} role="button" accessibilityLabel="Hide the keyboard" style={({ pressed }) => [styles.writeKey, styles.done, pressed && styles.pressed]} testID="meeting-keyboard-hide">
        <Text style={styles.doneWord}>Done</Text>
      </Pressable>
    </View>
  );
}

/**
 * The page has the keyboard's place when nothing else does: the key that opened it goes as it opens, and End and Try
 * again go as they answer. `now` is what changes when they do.
 */
function useHoldsPlace(scroller: { readonly current: ScrollView | null }, now: string): void {
  useEffect(() => {
    if (!WEB) return undefined;
    const take = () => {
      const node = (scroller.current as unknown as { getScrollableNode?: () => HTMLElement } | null)?.getScrollableNode?.();
      if (document.activeElement === document.body) node?.focus({ preventScroll: true });
    };
    take();
    // What opened this page may go only once the page has said it is there.
    const later = setTimeout(take, 50);
    return () => clearTimeout(later);
  }, [scroller, now]);
}

/** Focused by the page itself, never by Tab. */
const TAKES_FOCUS: object = WEB ? { tabIndex: -1 } : {};
/** A browser scrolls the line being typed clear of the recorder over the page's foot, not only into the window. */
const CARET_ROOM = { scrollPaddingBottom: BAR_ROOM } as object;
/** A press on a key must not take the focus from the notes, which would put the keyboard away. */
const HOLDS_FOCUS: object = WEB ? { onMouseDown: (event: { preventDefault(): void }) => event.preventDefault() } : {};

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    fill: { flex: 1, minHeight: 0 },
    alone: { flex: 1, justifyContent: "center", paddingBottom: layout.phoneTopBar },
    noRing: { outlineWidth: 0, outlineStyle: "none" as never },
    bar: { height: layout.phoneTopBar, paddingHorizontal: space.x4, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    barWide: { height: layout.noteBarHeight, paddingLeft: 24, paddingRight: space.x4, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    scrolled: { flexGrow: 1, paddingBottom: space.x8 },
    scrolledLive: { paddingBottom: BAR_ROOM + space.x6 },
    underBar: { paddingBottom: BAR_ROOM },
    overFoot: { marginTop: -BAR_ROOM, zIndex: 2, pointerEvents: "box-none" },
    column: { width: "100%", paddingHorizontal: space.x4 },
    columnWide: { alignSelf: "center", maxWidth: layout.noteColumn + layout.notePadX * 2, paddingHorizontal: layout.notePadX, paddingTop: space.x4 },
    stack: { gap: space.x6, paddingTop: space.x4 },
    title: { fontFamily: fonts.reading, fontSize: touchType.noteTitle, lineHeight: 34, fontWeight: "600", color: colors.text },
    titleWide: { fontSize: pointerType.noteTitle, lineHeight: 40 },
    facts: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x2, marginTop: space.x2 },
    quiet: { fontFamily: fonts.body, fontSize: layout.phoneRowMeta, lineHeight: 20, color: colors.muted },
    heading: { fontFamily: fonts.reading, fontSize: touchType.h2, lineHeight: 30, fontWeight: "600", color: colors.text, marginBottom: space.x3 },
    headingWide: { fontSize: pointerType.h2, lineHeight: 32 },
    body: { fontFamily: fonts.reading, fontSize: touchType.body, lineHeight: 26, color: colors.text },
    bodyWide: { fontSize: pointerType.body, lineHeight: 24 },
    faint: { color: colors.muted },
    writeKeys: { height: 48, paddingHorizontal: space.x2, flexDirection: "row", alignItems: "center", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    writeKey: { minWidth: layout.minTouchTarget, height: layout.minTouchTarget, alignItems: "center", justifyContent: "center" },
    ink: { color: colors.text },
    done: { paddingHorizontal: space.x2 },
    doneWord: { fontFamily: fonts.body, fontSize: touchType.ui, fontWeight: "600", color: colors.accentText },
    pressed: { opacity: 0.6 },
  });
