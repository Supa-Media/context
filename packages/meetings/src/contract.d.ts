/**
 * What Meetings' screens read and press, and nothing else about saving.
 *
 * Saving, recovery and filing sit behind this: a screen never sees a queue, an acknowledgement or a raw refusal, so all
 * of that can move without a page changing. Whoever supplies it is the host (`apps/mobile/features/meetings/meetingsApp.ts`
 * while the controller is still there).
 *
 * Every read answers with the same object until something it says has changed, so a screen can pass one to
 * `useSyncExternalStore` and is drawn again only for that. Words arriving, seconds passing and somebody typing change
 * `transcript` and `notes`; they do not change a `MeetingView`. The one exception is a clock, which is worked out from
 * `elapsedMs` when a screen ticks.
 */

/** How far a meeting has got. One word, so no screen has to combine a state with what else is going on. */
export type MeetingPhase =
  /** Made, and not recording yet. A meeting whose microphone is still being asked for already says `recording`. */
  | "starting"
  | "recording"
  | "paused"
  /** End was pressed and the device is still being let go. The clock should stop. */
  | "ending"
  /** Ended, and the last of its sound is still becoming words. */
  | "transcribing"
  /** Ended, and its note is not written yet. */
  | "saving"
  /** Its note is written: `notePath` says where. */
  | "saved"
  /** Nothing was said or typed. Final. */
  | "empty"
  /** Saving gave up. It is still on this device, and `outcome.retry` says whether trying again can help. */
  | "failed"
  /** Discard was confirmed and the device is still clearing it. Its words are already gone. */
  | "discarding";

/** What is true of a meeting whose note is not where it should be, in words ready to draw. */
export interface MeetingOutcome {
  readonly kind: "empty" | "nothing-captured" | "refused" | "failed" | "pending";
  readonly title: string;
  readonly detail: string | null;
  /** Whether `retry` can help. */
  readonly retry: boolean;
}

/** Something a saved meeting still owes, such as words that were not sent. `id` is stable, for a test or a key. */
export interface LooseEnd {
  readonly id: string;
  readonly line: string;
}

export interface MeetingPerson {
  readonly name: string;
  readonly email: string | null;
  /** The person holding this device. */
  readonly self: boolean;
}

export interface MeetingView {
  readonly id: string;
  /** The whole meeting's id. Differs from `id` when this is a later part added to a note by Resume. */
  readonly meetingId: string;
  readonly title: string;
  /** Nobody has named it, so a screen may say "New meeting". */
  readonly untitled: boolean;
  readonly phase: MeetingPhase;
  /** Notes only: no recorder was opened for it. */
  readonly typedOnly: boolean;
  readonly startedAt: string;
  readonly endedAt: string | null;
  /** How much was recorded across its parts, up to the last pause. For a running clock use `elapsedMs`. */
  readonly recordedMs: number;
  /** What the meeting held before this part. Add it to a transcript line's time. */
  readonly offsetMs: number;
  /** For a later part, the note it is being added to, which keeps its own title. `notePath` stays null until it lands. */
  readonly continuing: string | null;
  readonly people: readonly MeetingPerson[];
  /** `zoom`, `meet`, `in-person`, `unknown` and the rest of the protocol's kinds. */
  readonly source: string;
  readonly callUrl: string | null;
  readonly transcribedOn: "device" | "cloud" | null;
  /** Where it is going, or `null` for the recorder's own Meetings folder. */
  readonly destination: { readonly workspace: string; readonly folder: string } | null;
  readonly notePath: string | null;
  /** The ID of the project it was put in, such as `SUPA-12`. The note's own `project` property says it once it is saved. */
  readonly project: string | null;
  readonly summary: string | null;
  /** For a discarded one, set once only its saved note is left to move to the trash. `null` while it records normally and once its note is written, unless this device's copy then turns out to differ. */
  readonly outcome: MeetingOutcome | null;
  /** Empty until its note is written. */
  readonly looseEnds: readonly LooseEnd[];
  /** The person has not closed the notice about this problem. */
  readonly needsNotice: boolean;
  /** Saving was tried and has not worked yet. */
  readonly tried: boolean;
  /** The device stopped while it was recording, so its end may be missing. */
  readonly interrupted: boolean;
}

export interface TranscriptLine {
  readonly id: string;
  /** From the start of this part. Add `MeetingView.offsetMs`. */
  readonly startMs: number;
  readonly endMs: number;
  readonly speaker: string | null;
  readonly text: string;
}

/** What this device can do, and what it has to say about the meeting it is recording. */
export interface DeviceView {
  readonly status: "loading" | "ready";
  readonly offline: boolean;
  /** Why a meeting would not survive a restart here, or `null`. */
  readonly notDurable: string | null;
  /** Meetings here that this version cannot read. Never zero them out: they are somebody's. */
  readonly unreadable: number;
  /** Another tab of this browser is recording. */
  readonly recordingElsewhere: boolean;
  readonly capture: {
    readonly audio: boolean;
    readonly systemAudio: boolean;
    readonly systemAudioNeedsPicker: boolean;
    readonly transcribesAt: "device" | "cloud" | "nowhere";
    readonly unavailableReason: string | null;
  };
}

/** The sentences about the running recording. All `null` in the ordinary case. */
export interface LiveNotices {
  /** Only notes are being taken: it was asked for, or the recorder stopped. */
  readonly notesOnly: boolean;
  /** Outlives the recording: a discard that could not finish says so here too. */
  readonly captureError: string | null;
  readonly background: string | null;
  readonly callAudio: string | null;
  readonly callAudioNote: { readonly kind: "skipped" | "room"; readonly message: string } | null;
}

/** An open note somebody might resume a meeting into. */
export interface OpenNote {
  /** The workspace's name, with or without its `@`. */
  readonly workspace: string;
  readonly path: string;
  readonly markdown: string;
}

export interface MeetingsState {
  /** Called after any change. Read again and compare: most changes leave most answers as they were. */
  subscribe(listener: () => void): () => void;
  device(): DeviceView;
  notices(): LiveNotices;
  /** The meeting that is recording or paused, until its recorder has stopped. */
  live(): MeetingView | null;
  /** Everything on this device, newest first. For one row a meeting, take the first view with each `meetingId`. */
  meetings(): readonly MeetingView[];
  meeting(id: string): MeetingView | null;
  /** The meeting that just stopped, while it is still worth offering to resume. Null once it is not. */
  recent(now: number): MeetingView | null;
  /**
   * Pieces of sound on this device: still to become words, and all that is kept. Its own read, because it changes with
   * every piece and a list of meetings should not be drawn again for each.
   */
  sound(id: string): { readonly waiting: number; readonly kept: number };
  /** The meetings the "not saved" notice should name. */
  unsaved(): readonly MeetingView[];
  transcript(id: string): readonly TranscriptLine[];
  /** What the person typed. */
  notes(id: string): string;
  /** The clock a person reads: every part, less the pauses. */
  elapsedMs(id: string, now: number): number;
  /** Whether Resume should be offered: for a meeting on this device by any of its parts' ids, or for an open note. */
  canResume(what: { readonly id: string } | { readonly note: OpenNote }): boolean;
}

/** Why something did not happen. None of these is a fault, so none is thrown. */
export type Refusal =
  /** This device's meetings are still being read, or somebody signed out or changed workspace meanwhile. */
  | "not-ready"
  /** One is already recording here; `id` says which, so a screen can show it. */
  | "already-recording"
  | "recording-elsewhere"
  /** Nothing is recording, or no such meeting is on this device. */
  | "no-meeting"
  /** The meeting is not in a state that allows it. */
  | "not-now"
  /** The device refused. The meeting is as it was, and anything to say is in `notices` or `outcome`. */
  | "failed";

export type Done = { readonly ok: true } | { readonly ok: false; readonly why: Refusal; readonly id?: string };
export type Started = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly why: Refusal; readonly id?: string };

export interface StartMeeting {
  readonly title?: string;
  readonly people?: readonly { readonly name: string; readonly email?: string }[];
  /** The calendar event it was started from. */
  readonly event?: { readonly id: string; readonly callUrl?: string };
  /** Leave out for the recorder's own Meetings folder, which is what every ordinary start wants. */
  readonly destination?: { readonly workspace: string; readonly folder: string; readonly label: string };
  readonly typedOnly?: boolean;
  /** `false` records the room only. Leave out to take whatever this device can hear. */
  readonly callAudio?: boolean;
}

/**
 * None of these throws, and each answers once the device has done its part. Call `start`, `resumeMeeting` and
 * `shareCallAudio` inside the press itself: a browser only opens its share prompt from one.
 *
 * `ok` is about the press, never about the note: a meeting can end well and still fail to save, which its `phase` and
 * `outcome` say. Asking for consent, and explaining a browser's share prompt, come before `start` and are not its job.
 */
export interface MeetingsActions {
  /** A refused microphone is still a started meeting: it takes notes, and `notices` says why. */
  start(input?: StartMeeting): Promise<Started>;
  /** Record another part into a meeting's note. Refused with `not-now` when `canResume` is false. */
  resumeMeeting(what: { readonly id: string } | { readonly note: OpenNote }): Promise<Started>;
  pause(): Promise<Done>;
  resume(): Promise<Done>;
  /** Answers after the first try at saving. `phase` leaves `recording` long before that, so draw from it. */
  end(): Promise<Done>;
  /** Safe on every keystroke. `false` when no such meeting is here to take the words. */
  setNotes(id: string, markdown: string): boolean;
  /** `false` once it has ended or when it adds to a note: that title is the note's. */
  setTitle(id: string, title: string): boolean;
  /**
   * Put it in a project by its ID, or `null` for none. `false` for anything that is not an ID, and when `setTitle` would
   * be: from then on it is a property of the note, changed there.
   */
  setProject(id: string, project: string | null): boolean;
  /** Destroys the recording, the words and the notes. Ask first. */
  discard(id: string): Promise<Done>;
  /** Try saving again, whatever kind of trouble it was in. Refused with `not-now` when `outcome.retry` is false. */
  retry(id: string): Promise<Done>;
  /** Hide the notice for this problem only. The meeting stays, and a different problem brings it back. */
  dismissNotice(id: string): void;
  /** Must be called inside the press: a browser's prompt needs it. */
  shareCallAudio(): Promise<Done>;
}

export interface MeetingsApp {
  readonly state: MeetingsState;
  readonly actions: MeetingsActions;
}
