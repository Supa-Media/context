/**
 * The one way into a recording from outside a meeting. A press records: where the note goes is a rule, not a question.
 * What can still stand between the press and the microphone is asked or said here, over whatever page is up; the host
 * asks for consent to the cloud, which is its own, and shows the meeting once there is one.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import { Button, Dialog, DialogActions, ListGroup, ListRow, Text, TextLink, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { MeetingsApp } from "../src/contract";
import type { CalendarEvent } from "../src/protocol.js";

/** The computer this runs on, where it sends what it records with a sign-in of its own. */
export interface RecordingComputer {
  readonly ready: boolean;
  readonly connecting: boolean;
  /** How connecting is going, or what stops it. */
  readonly words: string | null;
  /** Asked at the press. `left` once somebody signed out or changed workspace meanwhile. */
  readonly check: () => Promise<"ready" | "not-connected" | "no-answer" | "left">;
  readonly connect: () => void;
  /** The question about it is gone, so nothing asked of it from there goes on. */
  readonly leave: () => void;
}

export interface StartMeetingKeys {
  readonly start: () => void;
  /** "Join and take notes": named after the event, with its guests. The call opens in the same press where nothing else needs the press. */
  readonly join: (meeting: CalendarEvent, alreadyOpened?: boolean) => void;
}

export interface StartMeetingProps {
  readonly app: MeetingsApp;
  /** Whether this person has a workspace a meeting can go to. */
  readonly hasPlace: boolean;
  readonly onClaimName: (() => void) | null;
  /** Null where a page records by itself. */
  readonly computer: RecordingComputer | null;
  /** Runs what it is given once sending sound away has been answered, whatever the answer. */
  readonly consent: (run: () => void) => void;
  /** Whether a browser is about to ask to share the screen, and has never handed over a call's sound before. */
  readonly asksToShare: () => boolean;
  /** The browser's name, where it is known. */
  readonly browser: string | null;
  readonly onMacApp: () => void;
  readonly onCall: (url: string) => void;
  /** A meeting started, or the one already running that a press for another is taken to be looking for. */
  readonly onShow: (id: string) => void;
}

const NOT_READY = "This device has not opened your context yet, so there is nowhere to record into.";
const FAILED = "This meeting did not start. Check that your browser or system settings allow the microphone, and try again.";
const ELSEWHERE = "Another tab of this browser is recording a meeting. End that one first.";
const NO_ANSWER = "This computer didn’t answer. Reopen Context and try recording again.";
const NOWHERE = "A meeting is kept in your personal workspace, and you do not have one yet.";

type Asked = { readonly kind: "share"; readonly meeting: CalendarEvent | null } | { readonly kind: "connect"; readonly meeting: CalendarEvent | null } | { readonly kind: "nowhere" } | { readonly kind: "problem"; readonly words: string; /** The same press once more; null where it would only fail again. */ readonly again: (() => void) | null };
interface How {
  /** `false` records the room alone. */
  readonly callAudio?: false;
  readonly typedOnly?: true;
}

export const StartMeeting = forwardRef<StartMeetingKeys, StartMeetingProps>(function StartMeeting(props, ref) {
  const { app, computer } = props;
  const [asked, setAsked] = useState<Asked | null>(null);
  // One press, one meeting: a second before the first has opened the device would be the same talk in two files.
  const starting = useRef(false);
  const problem = (words: string, again: (() => void) | null = null) => setAsked({ kind: "problem", words, again });

  const begin = async (meeting: CalendarEvent | null, how: How = {}) => {
    if (starting.current) return;
    starting.current = true;
    try {
      if (computer !== null && how.typedOnly !== true) {
        const answer = await computer.check();
        if (answer === "no-answer") return problem(NO_ANSWER, () => void begin(meeting, how));
        if (answer === "left" || app.state.live() !== null) return;
        if (answer === "not-connected") return setAsked({ kind: "connect", meeting });
      }
      const started = await app.actions.start({
        ...(meeting === null ? {} : {
          title: meeting.title,
          people: meeting.attendees.filter(({ self }) => self !== true).map(({ name, email }) => ({ name, ...(email === undefined ? {} : { email }) })),
          event: { id: meeting.id, ...(meeting.conferenceUrl === undefined ? {} : { callUrl: meeting.conferenceUrl }) },
        }),
        ...how,
      });
      if (started.ok) props.onShow(started.id);
      else if (started.why === "already-recording" && started.id !== undefined) props.onShow(started.id);
      // Discarded as it opened, which says enough.
      else if (started.why !== "not-now") problem(started.why === "not-ready" ? NOT_READY : started.why === "recording-elsewhere" ? ELSEWHERE : FAILED, () => void begin(meeting, how));
    } finally {
      starting.current = false;
    }
  };

  const press = (meeting: CalendarEvent | null, alreadyOpened: boolean) => {
    setAsked(null);
    const running = app.state.live();
    if (running !== null) return props.onShow(running.id);
    const device = app.state.device();
    if (device.status !== "ready") return problem(NOT_READY);
    if (!props.hasPlace) return setAsked({ kind: "nowhere" });
    // A browser's share prompt needs the press for itself, so there the running meeting offers the call instead.
    const call = meeting?.conferenceUrl;
    if (!alreadyOpened && call !== undefined && !device.capture.systemAudioNeedsPicker) props.onCall(call);
    props.consent(() => (props.asksToShare() ? setAsked({ kind: "share", meeting }) : void begin(meeting)));
  };
  useImperativeHandle(ref, () => ({ start: () => press(null, false), join: (meeting, alreadyOpened = false) => press(meeting, alreadyOpened) }));

  if (asked === null) return null;
  const close = () => setAsked(null);
  /** Closes the question, then goes on in the same press: a browser's prompt needs it. */
  const then = (go: () => void) => () => {
    close();
    go();
  };
  if (asked.kind === "share") {
    const { meeting } = asked;
    return <HowToShare browser={props.browser} onMacApp={props.onMacApp} onContinue={then(() => void begin(meeting))} onRoom={then(() => void begin(meeting, { callAudio: false }))} onClose={close} />;
  }
  if (asked.kind === "connect") {
    const { meeting } = asked;
    return computer === null ? null : <Connect computer={computer} onRecord={then(() => props.consent(() => void begin(meeting)))} onType={then(() => void begin(meeting, { callAudio: false, typedOnly: true }))} onClose={close} />;
  }
  const claim = asked.kind === "nowhere" ? props.onClaimName : null;
  const again = asked.kind === "problem" ? asked.again : null;
  return <CannotStart reason={asked.kind === "nowhere" ? NOWHERE : asked.words} onClaimName={claim === null ? null : then(claim)} onAgain={again === null ? null : then(again)} onClose={close} />;
});

/** What the browser is about to ask, said before it asks, in its own words. Continue is the press its prompt needs. */
function HowToShare({ browser, onMacApp, onContinue, onRoom, onClose }: { browser: string | null; onMacApp: () => void; onContinue: () => void; onRoom: () => void; onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Dialog title="Record both sides of the call" onClose={onClose} closable testID="meeting-call-audio-primer">
      <Text variant="body">{`${browser ?? "Your browser"} will ask to share your screen. That's how a browser hears a call in your headphones.`}</Text>
      <ListGroup>
        <ListRow title="1. Pick Entire screen" />
        <ListRow title="2. Turn on Also share system audio" />
      </ListGroup>
      <Text variant="rowSub" style={styles.quiet}>
        {"Only the sound is used, never your screen. The "}
        <TextLink label="Mac app" onPress={onMacApp} testID="meeting-call-audio-primer-mac-app" />
        {" doesn't ask at all."}
      </Text>
      <DialogActions>
        <Button kind="quiet" label="Use microphone only" onPress={onRoom} testID="meeting-call-audio-primer-room" />
        <Button kind="primary" label="Continue" onPress={onContinue} testID="meeting-call-audio-primer-continue" />
      </DialogActions>
    </Dialog>
  );
}

/** This computer has no sign-in to send with. Connecting it never opens a microphone: Record is its own press. */
function Connect({ computer, onRecord, onType, onClose }: { computer: RecordingComputer; onRecord: () => void; onType: () => void; onClose: () => void }) {
  const [tried, setTried] = useState(false);
  const { ready, connecting, words, leave } = computer;
  const left = useRef(leave);
  left.current = leave;
  useEffect(() => () => left.current(), []);
  const says = ready ? "Press Record to start your meeting." : words ?? (tried ? "Connecting this computer…" : "Connect this computer to record audio. You can still take typed notes.");
  const connect = () => {
    setTried(true);
    computer.connect();
  };
  return (
    <Dialog closable title={ready ? "Ready to record" : CANNOT} onClose={onClose} testID="connect-recorder">
      <Text variant="body">{says}</Text>
      <DialogActions>
        {ready ? null : <Button kind="quiet" label="Type notes" onPress={onType} testID="meeting-type-only" />}
        {ready ? (
          <Button kind="primary" label="Record" onPress={onRecord} testID="meeting-connected-record" />
        ) : (
          <Button kind="primary" label={connecting ? "Connecting…" : "Connect"} disabled={connecting} onPress={connect} testID="meeting-connect" />
        )}
      </DialogActions>
    </Dialog>
  );
}

/** Why a press opened no microphone, and the one thing that can be done about it. */
function CannotStart({ reason, onClaimName, onAgain, onClose }: { reason: string; onClaimName: (() => void) | null; onAgain: (() => void) | null; onClose: () => void }) {
  return (
    <Dialog title={CANNOT} onClose={onClose} testID="meeting-refusal">
      <Text variant="body" testID="meeting-refusal-reason">{reason}</Text>
      <DialogActions>
        <Button kind="quiet" label="Not now" onPress={onClose} testID="meeting-refusal-close" />
        {onClaimName === null ? null : <Button kind="primary" label="Claim your @name" onPress={onClaimName} testID="meeting-refusal-claim" />}
        {onAgain === null ? null : <Button kind="primary" label="Try again" onPress={onAgain} testID="meeting-refusal-again" />}
      </DialogActions>
    </Dialog>
  );
}

const CANNOT = "This meeting can't start";
const makeStyles = (colors: Colors) => StyleSheet.create({ quiet: { color: colors.muted } });
