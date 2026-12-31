/**
 * Every Meetings screen, in every state a person can meet it in: what to put on the device, what to draw, and the words
 * that say the state was reached. A page rebuilt inside the app is drawn from the same list (SUPA-543). The question
 * before sound goes to the cloud is here where a screen asks it; its dialog, and the rest of Settings, have their own.
 */
import { createElement as h, Fragment, useContext, type ReactElement } from "react";
import type { MeetingsSnapshot } from "../../../features/meetings/controller";
import type { PastMeeting } from "../../../features/meetings/pastMeetings";
import type { ScheduledMeetings } from "../../../features/meetings/scheduled";
import { MeetingsTab } from "../../../features/console/aside/MeetingsTab";
import { NO_MEETING } from "../../../features/console/aside/tabs";
import { MeetingJoinSettingsView } from "../../../features/console/settings/panels/MeetingJoinSettings";
import { RedoSummary } from "../../../features/console/panes/browsePane/RedoSummary";
import { CallAudioPrimer } from "../../../features/meetings/components/CallAudioPrimer";
import { ConnectRecorder } from "../../../features/meetings/components/ConnectRecorder";
import { MeetingRefusal } from "../../../features/meetings/components/MeetingRefusal";
import { NextUpCard } from "../../../features/meetings/components/NextUpCard";
import { FloatingRecordingPill } from "../../../features/meetings/components/RecordingPill";
import { StrandedBar } from "../../../features/meetings/components/StrandedBar";
import { MeetingsListScreen } from "../../../features/meetings/MeetingsListScreen";
import { renderMeetingNote } from "../../../features/meetings/note";
import { NO_WORKSPACE_REFUSAL } from "../../../features/meetings/useMeetingFlow";
import { MeetingNoteFrame } from "../../../features/meetings/page/MeetingNoteFrame";
import { MeetingPage } from "../../../features/meetings/page/MeetingPage";
import { NoteResume } from "../../../features/meetings/page/noteRecording";
import { ShowsMeeting } from "../../../features/meetings/shownMeeting";
import { MeetingsTable } from "../../../features/meetings/table/MeetingsTable";
import { ASKS_TO_SHARE, CLOUD, device, filed, FROM, ID, listed, NO_MICROPHONE, NOTE, over, planned, record, VOICE_ONLY } from "./madeUp";

export interface State {
  readonly name: string;
  readonly device: MeetingsSnapshot;
  /** What the server lists; `null` while it has not answered. */
  readonly notes?: readonly PastMeeting[] | null;
  readonly calendar?: Partial<ScheduledMeetings>;
  /** Pressed in order, by test id, once it is drawn. */
  readonly press?: readonly string[];
  /** Why a meeting will not start, where one is refused. */
  readonly refuses?: string;
  /** Typed into the field with this test id. */
  readonly type?: readonly [field: string, words: string];
  readonly says: readonly string[];
  readonly lacks?: readonly string[];
}

export interface Screen {
  readonly screen: string;
  readonly widths: readonly ("phone" | "computer")[];
  readonly draw: (wide: boolean, state: State) => ReactElement;
  readonly states: readonly State[];
}

const nothing = () => {};
const BOTH = ["phone", "computer"] as const;
const running = () => record({ state: "recording" });
const paused = () => record({ state: "paused" });
const waiting = (count: number, kept = count) => ({ [ID]: { waiting: count, kept } }) as MeetingsSnapshot["audio"];
const refused = (code: string, message: string) => ({ rejection: { code, message, noticedAt: 0 } });
const HARBOR = [listed("Yard call", 1), listed("Open day planning", 2, { people: ["Ife"], tasks: { open: 0, done: 3 } })];
const TODAY = [planned("a", "Leadership weekly", 10), planned("b", "Walk with Ruth", 60, null), planned("c", "Yard follow-up", 90), planned("d", "Boat rota", 120)];
const part = () => record({ state: "recording", id: "mtg_2222222222222222222", recordedMs: 0 }, { continues: { path: NOTE, meetingId: ID, offsetMs: 1_080_000, previousEndedAt: over("complete").session.endedAt, part: 2 } });

export const SCREENS: readonly Screen[] = [
  {
    screen: "all meetings",
    widths: BOTH,
    draw: (wide) => h(MeetingsTable, { wide, from: FROM, onOpenMeeting: nothing, onOpenNote: nothing, onNewMeeting: nothing, onClose: nothing }),
    states: [
      { name: "waiting for the server", device: device(), notes: null, says: ["Loading your meetings"], lacks: ["No meetings yet"] },
      { name: "none yet", device: device(), says: ["No meetings yet. Record one and it is kept here."] },
      { name: "some, filed", device: device(), notes: HARBOR, says: ["Yard call", "Yesterday", "32 min", "Mara", "Everyone", "Open day planning"], lacks: ["0 to do"] },
      { name: "one of a person's", device: device(), notes: HARBOR, press: ["meetings-person-Ife"], says: ["Open day planning"], lacks: ["Yard call"] },
      { name: "one with a word in it", device: device(), notes: HARBOR, type: ["meetings-search", "yard"], says: ["Yard call"], lacks: ["Open day planning"] },
      { name: "none that match", device: device(), notes: HARBOR, type: ["meetings-search", "zebra"], says: ["No meetings match."] },
      { name: "one recording", device: device([running()]), notes: HARBOR, says: ["Crew meeting", "Recording"], lacks: ["New meeting"] },
      { name: "one picked back up, on its note's row", device: device([part(), filed()]), notes: [listed("Crew meeting, renamed", 0, { path: NOTE, people: ["Ife"] }), ...HARBOR], says: ["Crew meeting, renamed", "Recording", "Ife", "Yard call"] },
      { name: "one filed here and listed by the server", device: device([filed({}, { destination: { kind: "personalInbox", contextSlug: "@harbor", folder: "meetings" } })]), notes: [listed("Crew meeting", 0, { path: NOTE, people: [], tasks: null })], says: ["Crew meeting", "18 min", "Mara, Jonah"] },
      { name: "one filed nowhere this device can name", device: device([filed({ attendees: [{ name: "Ada", self: true }, { name: "Mara" }] }, { destination: null })]), says: ["Crew meeting", "Mara"], lacks: ["Ada"] },
      { name: "one still being discarded", device: device([over("failed", { title: "Removal pending", attendees: [], failureReason: "Removal pending. Try Discard again." }, { discarding: true })]), says: ["Removal pending", "Not saved yet"] },
      { name: "one being written", device: device([over("finalizing")]), says: ["Writing the summary…"] },
      { name: "one not saved", device: device([over("failed", { failureReason: "it timed out." })]), says: ["Not saved yet"] },
      { name: "more than fit", device: device(), notes: Array.from({ length: 51 }, (_, n) => listed(`Meeting ${n}`, n + 1)), says: ["Meeting 49", "Show more"], lacks: ["Meeting 50"] },
      { name: "only one recording in another tab", device: device([], { foreignIds: ["mtg_4444444444444444444"] }), says: [], lacks: ["No meetings yet"] },
      { name: "some this device can't read", device: device([], { unreadable: 2 }), notes: HARBOR, says: ["2 meetings on this device could not be read."] },
    ],
  },
  {
    screen: "the phone's Meetings page",
    widths: ["phone"],
    draw: () => h(MeetingsListScreen, { from: FROM }),
    states: [
      { name: "the device not ready", device: device([], { status: "loading" }), says: ["Meetings"], lacks: ["New meeting", "No meetings yet"] },
      { name: "nothing yet", device: device(), says: ["New meeting", "No meetings yet"], lacks: ["Coming up"] },
      { name: "a day of meetings", device: device(), notes: HARBOR, calendar: { meetings: TODAY }, says: ["Coming up", "Join and take notes", "1 more today", "Past", "Yard call"], lacks: ["Boat rota"] },
      { name: "the whole day", device: device(), calendar: { meetings: TODAY }, press: ["meetings-today-more"], says: ["Boat rota"], lacks: ["1 more today"] },
      { name: "one recording", device: device([running()]), says: ["Crew meeting"], lacks: ["New meeting"] },
      { name: "asking before sound goes to the cloud", device: device([], { capture: CLOUD }), press: ["meetings-record"], says: ["Use AI for meeting notes?"] },
      { name: "a yes that did not save", device: device([], { capture: CLOUD }), press: ["meetings-record", "transcription-consent-allow"], says: ["That did not save, so nothing was recorded."] },
      { name: "one recording in another tab", device: device([], { foreignIds: ["mtg_4444444444444444444"] }), press: ["meetings-record"], refuses: "A meeting is recording in another tab.", says: ["A meeting is recording in another tab."] },
      { name: "one that would not start", device: device(), press: ["meetings-record"], refuses: "no", says: ["Could not start the meeting. Try again."] },
      { name: "a device that keeps nothing", device: device([], { durabilityReason: "This browser is private, so nothing is kept." }), says: ["This browser is private, so nothing is kept."] },
    ],
  },
  {
    screen: "the Meetings tab",
    widths: ["computer"],
    draw: (_wide, { name }) =>
      h(Fragment, null, name.endsWith("on its own page") ? h(ShowsMeeting) : null, h(MeetingsTab, { onOpenNote: nothing, onJoin: nothing, pastFrom: FROM, onNewMeeting: nothing, resume: name === "one to carry on" ? { path: NOTE, slug: "harbor", onResume: nothing } : null })),
    states: [
      { name: "nothing yet", device: device(), says: ["New meeting", NO_MEETING], lacks: ["Coming up", "Past"] },
      { name: "a day of meetings", device: device(), notes: HARBOR, calendar: { meetings: TODAY }, says: ["Coming up", "Leadership weekly", "Join and take notes", "1 more today", "Past", "Yard call"] },
      { name: "a calendar signed out", device: device(), calendar: { reconnect: ["ada@example.test"] }, says: ["Reconnect ada@example.test in Settings › Connected apps."] },
      { name: "one calendar silent", device: device(), calendar: { unanswered: ["ada@example.test"] }, says: ["Google didn't answer for ada@example.test just now. Trying again."] },
      { name: "no calendar answering", device: device(), calendar: { unavailable: true }, says: ["Google didn't answer just now. Trying again."] },
      { name: "one not filed", device: device([over("finalizing")]), says: ["Crew meeting", "Not filed yet"] },
      { name: "one to carry on", device: device([filed()]), says: ["Crew meeting", "Resume"] },
      { name: "recording", device: device([running()]), says: ["Crew meeting", "18:00", "Pause", "End"], lacks: ["New meeting"] },
      { name: "paused", device: device([paused()]), says: ["Paused", "Resume", "End"] },
      { name: "recording, on its own page", device: device([running()]), says: ["Crew meeting · Open"], lacks: ["Pause", "End"] },
      { name: "paused, on its own page", device: device([paused()]), says: ["Crew meeting · Paused"], lacks: ["Resume", "End"] },
      { name: "saving the end", device: device([running()], { ending: ID }), says: ["Saving…"] },
      { name: "its next part being written", device: device([over("finalizing", { id: "mtg_2222222222222222222" }, { continues: { ...part().continues!, offsetMs: 0 } }), filed()]), notes: [listed("Crew meeting", 0, { path: NOTE, folder: "12", people: [], tasks: null })], says: ["Not filed yet"] },
      { name: "one that still owes something", device: device([filed({}, { folderRejected: true })]), says: ["Crew meeting"], lacks: ["Not filed yet"] },
      { name: "recording into its note", device: device([part(), filed()]), says: ["Crew meeting", "18:00", "Pause"] },
      { name: "the call's sound missing", device: device([running()], { capture: ASKS_TO_SHARE, callAudioWarning: "Only your voice is being recorded." }), says: ["Only your voice is being recorded.", "Share call audio"] },
      { name: "the call's sound not asked for", device: device([running()], { callAudioNote: { kind: "skipped", message: "Recording your voice only." } }), says: ["Recording your voice only.", "Try again"] },
      { name: "recording the room", device: device([running()], { callAudioNote: { kind: "room", message: "Recording the room." } }), says: ["Recording the room.", "Add call audio"] },
      { name: "a browser that can't hear calls", device: device([running()], { capture: VOICE_ONLY }), says: ["can't hear the call, only your voice."] },
    ],
  },
  {
    screen: "a meeting",
    widths: BOTH,
    draw: (wide, { name }) => h(MeetingPage, { meetingId: name === "a bad link" ? "nowhere" : ID, wide, onBack: nothing, onNote: nothing, onFolder: nothing }),
    states: [
      { name: "a bad link", device: device(), says: ["That link doesn't point at a meeting."] },
      { name: "the device not ready", device: device([], { status: "loading" }), says: [], lacks: ["not on this device"] },
      { name: "one that isn't here", device: device(), says: ["That meeting is not on this device."] },
      { name: "recording", device: device([running()]), says: ["Crew meeting", "Mara, Jonah", "18:00", "Pause", "End", "Transcript", "Through 0:14"], lacks: ["Summary"] },
      { name: "recording, the words open", device: device([running()]), press: ["meeting-transcript-toggle"], says: ["Line 1 of what was said."] },
      { name: "paused", device: device([paused()]), says: ["Resume", "End"] },
      { name: "saving the end", device: device([running()], { ending: ID }), says: ["Saving the end…", "Ending…"] },
      { name: "typed notes only", device: device([record({ state: "recording", transcript: [] }, { typedOnly: true })], { typedOnly: true }), says: ["Crew meeting"], lacks: ["Pause", "Transcript"] },
      { name: "no microphone", device: device([running()], { capture: NO_MICROPHONE, typedOnly: true }), says: ["This device can't record. Typed notes only."] },
      { name: "a microphone that failed", device: device([running()], { captureError: "The microphone stopped.", typedOnly: true }), says: ["The microphone stopped."] },
      { name: "recording offline", device: device([running()], { offline: true }), says: ["Transcribing on this device"] },
      { name: "sound waiting for the cloud", device: device([record({ state: "recording", transcription: "cloud" })], { audio: waiting(3) }), says: ["Saved on this device · 3 pieces of audio waiting to be transcribed"] },
      { name: "not reaching the workspace", device: device([record({ state: "recording" }, refused("meeting_forbidden", "no"))]), says: ["This meeting is not reaching your workspace yet. It is kept on this device."] },
      { name: "only while the app is open", device: device([running()], { backgroundCaptureWarning: "Keep Context open to go on recording." }), says: ["Keep Context open to go on recording."] },
      { name: "the call's sound missing", device: device([running()], { capture: ASKS_TO_SHARE, callAudioWarning: "Only your voice is being recorded." }), says: ["Only your voice is being recorded.", "Share call audio"] },
      { name: "the call's sound not asked for", device: device([running()], { callAudioNote: { kind: "skipped", message: "Recording your voice only." } }), says: ["Recording your voice only.", "Try again"] },
      { name: "recording the room", device: device([running()], { callAudioNote: { kind: "room", message: "Recording the room." } }), says: ["Recording the room.", "Add call audio"] },
      { name: "a browser that can't hear calls", device: device([running()], { capture: VOICE_ONLY }), says: ["can't hear the call, only your voice."] },
      { name: "asking before it is discarded", device: device([running()]), press: ["meeting-actions", "meeting-discard"], says: ["Discard this recording?", "This cannot be undone."] },
      { name: "being discarded", device: device([record({ state: "recording" }, { discarding: true })]), says: ["Removal pending. Try Discard again."] },
      { name: "writing the summary", device: device([over("finalizing")]), says: ["Summary", "Writing the summary…", "My notes"], lacks: ["Pause"] },
      { name: "waiting to be sent", device: device([over("finalizing", {}, { attempts: 1 })]), says: ["Not in your workspace yet", "The summary is written once the meeting is sent."] },
      { name: "ended offline", device: device([over("finalizing")], { offline: true }), says: ["The summary is written when you are back online."] },
      { name: "ended with sound waiting", device: device([over("finalizing")], { audio: waiting(2) }), says: ["2 pieces of this recording are still being transcribed"] },
      { name: "nothing in it", device: device([over("empty", { notes: "", transcript: [], emptyReason: null })]), says: ["Nothing was recorded and no notes were typed.", "Record again"], lacks: ["Summary"] },
      { name: "failed", device: device([over("failed", { failureReason: "it timed out." })]), says: ["Not filed: it timed out.", "Try again"] },
      { name: "refused", device: device([over("finalizing", {}, refused("meeting_forbidden", "no"))]), says: ["This meeting has not left the device", "Try again"] },
      { name: "another copy here", device: device([filed({}, refused("EDITED_COPY", "The note was changed elsewhere."))]), says: ["This device has a different copy", "The note was changed elsewhere."] },
      { name: "saved somewhere else", device: device([filed({}, { folderRejected: true })]), says: ["Saved", NOTE, "Open the note", "The boat goes to the yard in January."] },
      { name: "saved, with sound left over", device: device([filed({}, { folderRejected: true })], { audio: waiting(0, 1) }), says: ["1 piece of this recording could not be transcribed and is kept on this device."] },
    ],
  },
  {
    screen: "a meeting's note",
    widths: BOTH,
    draw: (wide, { name }) =>
      h(MeetingNoteFrame, { wide, note: { path: NOTE, markdown: name === "any other note" ? "# Paint" : renderMeetingNote(filed().session), contextSlug: "harbor", canEdit: name !== "one they may only read" }, children: h(Offer, { name }) }),
    states: [
      { name: "any other note", device: device(), says: ["no offer"] },
      { name: "one they may only read", device: device(), says: ["no offer"] },
      { name: "one to carry on", device: device(), says: ["Resume"], lacks: ["End"] },
      { name: "one that would not carry on", device: device(), press: ["offer"], refuses: "no", says: ["Could not resume"] },
      { name: "its next part being written", device: device([over("finalizing", { id: ID })]), says: ["writing"] },
      { name: "recording into it", device: device([part()]), says: ["18:00", "Pause", "End"] },
    ],
  },
  {
    screen: "Redo summary",
    widths: ["computer"],
    draw: (_wide, { name }) => h(RedoSummary, { summary: { isMeeting: true, pending: name === "writing", message: name === "failed" ? "Couldn't write it." : null, redo: nothing } }),
    states: [
      { name: "ready", device: device(), says: ["Redo summary"] },
      { name: "writing", device: device(), says: ["Writing summary…"] },
      { name: "failed", device: device(), says: ["Couldn't write it."] },
    ],
  },
  {
    screen: "the recording pill",
    widths: ["phone"],
    draw: () => h(FloatingRecordingPill),
    states: [
      { name: "nothing recording", device: device(), says: [], lacks: ["Recording"] },
      { name: "recording", device: device([running()]), says: ["18:00", "Recording"] },
      { name: "paused", device: device([paused()]), says: ["Paused"] },
      { name: "ending", device: device([running()], { ending: ID }), says: ["Ending"] },
      { name: "typed notes only", device: device([running()], { typedOnly: true }), says: ["Typed notes"] },
      { name: "over an hour", device: device([record({ state: "recording", recordedMs: 3_661_000 })]), says: ["1:01:01"] },
      { name: "sound kept here", device: device([running()], { offline: true }), says: ["Transcribing on this device"] },
    ],
  },
  {
    screen: "the not saved notice",
    widths: BOTH,
    draw: () => h(StrandedBar),
    states: [
      { name: "nothing stuck", device: device([filed(), over("finalizing", { id: "mtg_3333333333333333333" })]), says: [], lacks: ["not saved"] },
      { name: "one stuck", device: device([over("failed")]), says: ["Crew meeting", "not saved", "Retry"] },
      { name: "several stuck", device: device([over("failed"), over("failed", { id: "mtg_3333333333333333333" })]), says: ["Crew meeting +1"] },
      { name: "one stuck while another records", device: device([over("failed"), record({ state: "recording", id: "mtg_3333333333333333333" })]), says: [], lacks: ["not saved"] },
    ],
  },
  {
    screen: "the next meeting card",
    widths: ["computer"],
    draw: (_wide, { name }) => h(NextUpCard, { meeting: name === "started, with no call" ? planned("a", "Leadership weekly", 0, null) : planned("a", "Leadership weekly", 1), onJoin: nothing }),
    states: [
      { name: "about to start", device: device(), says: ["Starts in 1 min", "Google Meet", "Leadership weekly", "Join and take notes", "Not now"] },
      { name: "started, with no call", device: device(), says: ["Starting now", "No call link", "Take notes"] },
    ],
  },
  {
    screen: "starting a meeting",
    widths: BOTH,
    draw: (_wide, { name }) =>
      name === "how to share a call's sound"
        ? h(CallAudioPrimer, { onContinue: nothing, onRoom: nothing, onClose: nothing })
        : name === "nowhere to keep it"
          ? h(MeetingRefusal, { reason: NO_WORKSPACE_REFUSAL, onClaimName: nothing, onClose: nothing })
          : h(ConnectRecorder, { bridge: { connection: { onChange: () => nothing, connect: nothing } } as never, initial: { state: name === "a computer that is ready" ? "connected" : "disconnected", gateway: null, encrypted: true, connecting: false, error: null }, onType: nothing, onRecord: nothing, onClose: nothing }),
    states: [
      { name: "how to share a call's sound", device: device(), says: ["Record both sides of the call", "Pick Entire screen", "Use microphone only", "Continue"] },
      { name: "nowhere to keep it", device: device(), says: ["This meeting can't start", "A meeting is written into your own context, and you do not have one yet.", "Claim your @name"] },
      { name: "a computer not connected", device: device(), says: ["This meeting can't start", "Type notes", "Connect"] },
      { name: "a computer that is ready", device: device(), says: ["Ready to record", "Record"] },
    ],
  },
  {
    screen: "which calendars to join from",
    widths: BOTH,
    draw: (_wide, { name }) => h(MeetingJoinSettingsView, { calendars: name === "no calendar" ? [] : ["ada@example.test"], off: [], ask: "1", problem: name === "a change that wasn't saved", onToggle: nothing, onAsk: nothing }),
    states: [
      { name: "no calendar", device: device(), says: ["No calendar connected"] },
      { name: "one calendar", device: device(), says: ["ada@example.test", "Ask on the Mac"] },
      { name: "a change that wasn't saved", device: device(), says: ["Couldn't save that."] },
    ],
  },
];

/** The frame's offer to carry the meeting on, said in words. The note's own page draws it, with its failure (`PropertyChips`). */
function Offer({ name }: { name: string }): ReactElement {
  const offer = useContext(NoteResume);
  return h(Fragment, null, offer === null || "link" in offer ? `no offer on ${name}` : offer.writing ? "writing" : h("button", { "data-testid": "offer", onClick: offer.onResume }, offer.failed ? "Could not resume" : "Resume"));
}
