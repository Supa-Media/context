import { meetingElapsedMs, meetings, type MeetingsController, type MeetingsSnapshot } from "./controller";
import { RECORDING_ELSEWHERE } from "./controller/types";
import { joinStartInput } from "./join";
import { meetingLanding, removalLanding, unacknowledgedStranded } from "./landing";
import { LEFT_OVER, savedLoose } from "./page/savedLoose";
import type {
  DeviceView, Done, LiveNotices, MeetingPhase, MeetingsActions, MeetingsApp, MeetingsState, MeetingView, OpenNote, Refusal, StartMeeting,
  Started, TranscriptLine, TranscriptSegment,
} from "./protocol";
import { normalizeProject } from "./protocol";
import type { MeetingRecord } from "./record";
import { continuationFromNote, continuationFromRecord, destinationForNote, mayResume, meetingIdOf, recentMeetingToResume, recordedSoFarMs } from "./resume";
import { hasNothingCaptured, isLive, UNTITLED_MEETING } from "./session";

/**
 * The contract Meetings' screens are written against (`packages/meetings/src/contract.d.ts`), over today's controller.
 *
 * It decides nothing: each word here is one the old screens worked out for themselves from the same records, said once.
 * When saving moves into the app's package this file goes and the contract stays.
 */
export function meetingsAppOver(controller: MeetingsController): MeetingsApp {
  return { state: stateOver(controller), actions: actionsOver(controller) };
}

export function phaseOf(record: MeetingRecord, snapshot: MeetingsSnapshot): MeetingPhase {
  const { id, state } = record.session;
  if (record.discarding) return "discarding";
  if (state === "idle") return "starting";
  if (state === "complete") return "saved";
  if (state === "empty" || state === "failed") return state;
  if (snapshot.ending === id) return "ending";
  if (state !== "finalizing") return state;
  if (record.rejection !== undefined) {
    // The refusal can be older than the words: it was given before anybody spoke, and it stays on the record.
    return hasNothingCaptured(record.session) && meetingLanding(record)?.kind === "nothing-captured" ? "empty" : "failed";
  }
  return snapshot.transcribing === id || record.localQueue !== undefined || (snapshot.audio[id]?.waiting ?? 0) > 0 ? "transcribing" : "saving";
}

function viewOf(record: MeetingRecord, snapshot: MeetingsSnapshot, noticed: ReadonlySet<string>): MeetingView {
  const { session } = record;
  const running = isLive(session.state) && record.rejection === undefined;
  const landing = record.discarding ? removalLanding(record) : running ? null : meetingLanding(record);
  return {
    id: session.id,
    meetingId: meetingIdOf(record),
    title: session.title,
    untitled: session.title === UNTITLED_MEETING,
    phase: phaseOf(record, snapshot),
    typedOnly: record.typedOnly === true,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    recordedMs: recordedSoFarMs(record),
    offsetMs: record.continues?.offsetMs ?? 0,
    continuing: record.continues?.path ?? null,
    people: session.attendees.map(({ name, email, self }) => ({ name, email: email ?? null, self: self === true })),
    source: session.source.kind,
    callUrl: session.source.url ?? null,
    transcribedOn: session.transcription === null ? null : session.transcription === "on-device" ? "device" : "cloud",
    destination: record.destination === null ? null : { workspace: record.destination.contextSlug, folder: record.destination.folder },
    notePath: session.notePath,
    project: session.project ?? null,
    summary: session.enhanced,
    outcome: landing === null ? null : { kind: landing.kind, title: landing.title, detail: landing.detail, retry: landing.retry !== null },
    looseEnds: session.state === "complete" ? savedLoose(record).filter(({ id }) => id !== LEFT_OVER) : [],
    needsNotice: noticed.has(session.id),
    tried: record.attempts > 0,
    interrupted: record.interrupted === true,
  };
}

/** Whether two views say the same. They are plain values all the way down. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && same(a[key as never], b[key as never]));
}

/** The last answer, handed back for as long as a new one would say the same. */
function steady<T>(): (next: T) => T {
  let last: { value: T } | null = null;
  return (next) => (last !== null && same(last.value, next) ? last.value : (last = { value: next }).value);
}

const NO_SOUND = { waiting: 0, kept: 0 } as const;
const NO_LINES: readonly TranscriptLine[] = [];
const DISCARDED = (record: MeetingRecord) => record.discarding === true;

function stateOver(controller: MeetingsController): MeetingsState {
  let read: MeetingsSnapshot | null = null;
  let views = new Map<string, MeetingView>();
  const list = steady<readonly MeetingView[]>();
  const unsaved = steady<readonly MeetingView[]>();
  const device = steady<DeviceView>();
  const notices = steady<LiveNotices>();
  const lines = new Map<string, { said: readonly TranscriptSegment[]; made: readonly TranscriptLine[] }>();
  const sounds = new Map<string, { waiting: number; kept: number }>();
  let note: { path: string; markdown: string; found: ReturnType<typeof continuationFromNote> } | null = null;

  /** Work the views out once for each snapshot, keeping every one that still says the same. */
  const current = (): MeetingsSnapshot => {
    const snapshot = controller.getSnapshot();
    if (snapshot === read) return snapshot;
    const noticed = new Set(unacknowledgedStranded(snapshot.records.filter((each) => !DISCARDED(each))).map((each) => each.session.id));
    const next = new Map<string, MeetingView>();
    for (const record of snapshot.records) {
      const before = views.get(record.session.id);
      const view = viewOf(record, snapshot, noticed);
      next.set(view.id, before !== undefined && same(before, view) ? before : view);
    }
    views = next;
    for (const id of lines.keys()) if (!next.has(id)) lines.delete(id);
    for (const id of sounds.keys()) if (!next.has(id)) sounds.delete(id);
    read = snapshot;
    return snapshot;
  };
  const recordOf = (id: string) => controller.getSnapshot().records.find((each) => each.session.id === id);
  const meeting = (id: string) => {
    current();
    return views.get(id) ?? null;
  };

  return {
    subscribe: controller.subscribe,
    device: () => {
      const { status, offline, durabilityReason, unreadable, foreignIds, capture } = controller.getSnapshot();
      return device({
        status: status === "ready" ? "ready" : "loading",
        offline,
        notDurable: durabilityReason,
        unreadable,
        recordingElsewhere: (foreignIds?.length ?? 0) > 0,
        capture: {
          audio: capture.audio,
          systemAudio: capture.systemAudio,
          systemAudioNeedsPicker: capture.systemAudioNeedsPicker,
          transcribesAt: capture.transcribesAt,
          unavailableReason: capture.unavailableReason,
        },
      });
    },
    notices: () => {
      const { live, typedOnly, captureError, backgroundCaptureWarning, callAudioWarning, callAudioNote } = controller.getSnapshot();
      const on = live !== null;
      return notices({
        notesOnly: on && typedOnly === true,
        // Kept past the end: it is also how a discard that could not finish says so.
        captureError,
        background: on ? backgroundCaptureWarning : null,
        callAudio: on ? callAudioWarning : null,
        callAudioNote: on && callAudioNote !== null ? { kind: callAudioNote.kind, message: callAudioNote.message } : null,
      });
    },
    live: () => {
      const { live } = current();
      return live === null ? null : meeting(live.session.id);
    },
    meetings: () => list(current().records.map((each) => views.get(each.session.id)!)),
    meeting,
    recent: (now) => {
      const { records, live, canContinue } = current();
      const found = recentMeetingToResume({ records, live, canContinue, now });
      return found === null || DISCARDED(found) ? null : meeting(found.session.id);
    },
    sound: (id) => {
      const counts = current().audio[id];
      if (counts === undefined || !views.has(id)) return NO_SOUND;
      const before = sounds.get(id);
      if (before !== undefined && before.waiting === counts.waiting && before.kept === counts.kept) return before;
      const next = { waiting: counts.waiting, kept: counts.kept };
      sounds.set(id, next);
      return next;
    },
    unsaved: () => unsaved(current().records.map((each) => views.get(each.session.id)!).filter((each) => each.needsNotice)),
    transcript: (id) => {
      current();
      const said = recordOf(id)?.session.transcript;
      if (said === undefined || said.length === 0) return NO_LINES;
      const known = lines.get(id);
      if (known?.said === said) return known.made;
      const next = said.map(({ id: line, startMs, endMs, speaker, text }) => ({ id: line, startMs, endMs, speaker, text }));
      // A chunk sent again is a new list that says the same.
      const made = known !== undefined && same(known.made, next) ? known.made : next;
      lines.set(id, { said, made });
      return made;
    },
    notes: (id) => recordOf(id)?.session.notes ?? "",
    elapsedMs: (id, now) => {
      const record = recordOf(id);
      return record === undefined ? 0 : meetingElapsedMs(record, now);
    },
    canResume: (what) => {
      if ("id" in what) return resumeInput(controller, what) !== null;
      // Asked on every change while a note is open, and reading a long note each time is not free.
      if (note === null || note.path !== what.note.path || note.markdown !== what.note.markdown) {
        note = { ...what.note, found: continuationFromNote(what.note.path, what.note.markdown) };
      }
      return note.found !== null && resumable(controller.getSnapshot(), note.found.continues.meetingId);
    },
  };
}

const resumable = ({ records, live, canContinue }: MeetingsSnapshot, meetingId: string) => mayResume({ records, live, canContinue, meetingId });

function resumeInput(controller: MeetingsController, what: { readonly id: string } | { readonly note: OpenNote }) {
  const snapshot = controller.getSnapshot();
  if ("note" in what) {
    const found = continuationFromNote(what.note.path, what.note.markdown);
    if (found === null || !resumable(snapshot, found.continues.meetingId)) return null;
    return { ...found, destination: destinationForNote(what.note.workspace, what.note.path) };
  }
  const record = snapshot.records.find((each) => each.session.id === what.id);
  if (record === undefined || DISCARDED(record) || !resumable(snapshot, meetingIdOf(record))) return null;
  const continues = continuationFromRecord(snapshot.records, record);
  return continues === null ? null : { continues, title: record.session.title, destination: record.destination };
}

const OK = { ok: true } as const;
const no = (why: Refusal, id?: string) => ({ ok: false, why, ...(id === undefined ? {} : { id }) }) as const;

function actionsOver(controller: MeetingsController): MeetingsActions {
  let starting: { press: Promise<Started>; generation: number; opened: boolean } | null = null;

  /**
   * One press, one meeting: a second press while the first is being answered gets the first one's answer. Not once
   * that meeting has been shown and is over (ended while the microphone was still being asked for), and not after the
   * account or workspace changed: then it is a press of its own.
   */
  const open = (begin: () => Promise<string | null>): Promise<Started> => {
    const { live, status } = controller.getSnapshot();
    if (live !== null) return Promise.resolve(no("already-recording", live.session.id));
    if (status !== "ready") return Promise.resolve(no("not-ready"));
    const generation = controller.held;
    if (starting !== null && starting.generation === generation && !starting.opened) return starting.press;
    const mine = { press: Promise.resolve<Started>(no("not-ready")), generation, opened: false };
    const off = controller.subscribe(() => {
      if (controller.getSnapshot().live !== null) mine.opened = true;
    });
    const press = (async (): Promise<Started> => {
      try {
        const id = await begin();
        if (controller.held !== generation) return no("not-ready");
        // Discarded before the recorder answered: there is no such meeting to show.
        return gone(id) ? no("not-now") : { ok: true, id };
      } catch (error) {
        if (controller.held !== generation) return no("not-ready");
        const now = controller.getSnapshot().live;
        if (now !== null) return no("already-recording", now.session.id);
        return no(error instanceof Error && error.message === RECORDING_ELSEWHERE ? "recording-elsewhere" : "failed");
      }
    })();
    mine.press = press;
    starting = mine;
    void press.then(() => {
      off();
      if (starting === mine) starting = null;
    });
    return press;
  };

  /** Do something to the running recorder, and say whether it took. */
  const move = async (to: "paused" | "recording", act: () => Promise<void>): Promise<Done> => {
    const { live, ending } = controller.getSnapshot();
    if (live === null) return no("no-meeting");
    const { id, state } = live.session;
    if (ending === id || state === to) return no("not-now");
    try {
      await act();
    } catch {
      return no("failed");
    }
    return find(id)?.session.state === to ? OK : no("failed");
  };
  const gone = (id: string | null): id is null => {
    const record = id === null ? undefined : find(id);
    return record === undefined || DISCARDED(record);
  };
  const find = (id: string) => controller.getSnapshot().records.find((each) => each.session.id === id);

  return {
    start: (input: StartMeeting = {}) =>
      open(() => {
        const { title = UNTITLED_MEETING, people = [], event, destination, typedOnly, callAudio } = input;
        const guests = people.map(({ name, email }) => ({ name, ...(email === undefined ? {} : { email }) }));
        return controller.start({
          title,
          attendees: guests,
          ...(event === undefined
            ? {}
            : joinStartInput({
                id: event.id, title, attendees: guests, startsAt: "", endsAt: "",
                ...(event.callUrl === undefined ? {} : { conferenceUrl: event.callUrl }),
              })),
          ...(destination === undefined
            ? {}
            : { destination: { kind: "currentPage", contextSlug: destination.workspace.replace(/^@/, ""), folder: destination.folder, label: destination.label } }),
          ...(typedOnly ? { typedOnly: true } : {}),
          ...(callAudio === undefined ? {} : { systemAudio: callAudio }),
        });
      }),
    resumeMeeting: (what) =>
      open(() => {
        const input = resumeInput(controller, what);
        return input === null ? Promise.resolve(null) : controller.continueMeeting(input);
      }),
    pause: () => move("paused", () => controller.pause()),
    resume: () => move("recording", () => controller.resume()),
    end: async () => {
      const { live, ending } = controller.getSnapshot();
      if (live === null) return no("no-meeting");
      if (ending === live.session.id) return no("not-now");
      try {
        await controller.end();
      } catch {
        return no("failed");
      }
      return controller.getSnapshot().live?.session.id === live.session.id ? no("failed") : OK;
    },
    setNotes: (id, markdown) => {
      const record = find(id);
      if (record === undefined || DISCARDED(record)) return false;
      controller.setNotes(id, markdown);
      return true;
    },
    setTitle: (id, title) => {
      const record = find(id);
      if (record === undefined || DISCARDED(record) || !isLive(record.session.state) || record.continues !== undefined) return false;
      controller.setTitle(id, title);
      return true;
    },
    setProject: (id, project) => {
      const record = find(id);
      if (record === undefined || DISCARDED(record) || !isLive(record.session.state) || record.continues !== undefined) return false;
      const to = normalizeProject(project);
      if (project !== null && to === null) return false;
      controller.setProject(id, to);
      return true;
    },
    discard: async (id) => {
      if (find(id) === undefined) return no("no-meeting");
      if (controller.discards.has(id)) return no("not-now");
      const generation = controller.held;
      try {
        await controller.discard(id);
      } catch {
        return no("failed");
      }
      if (controller.held !== generation) return no("not-ready");
      return find(id) === undefined ? OK : no("failed");
    },
    retry: async (id) => {
      const record = find(id);
      if (record === undefined) return no("no-meeting");
      const way = DISCARDED(record) ? null : (meetingLanding(record)?.retry ?? null);
      if (way === null) return no("not-now");
      const adding = record.session.state === "complete" && record.leftOver !== undefined;
      try {
        await (way === "finalize" ? controller.retryFinalize(id) : controller.retry(id));
        // The words are still only here: offline, or the note is not where it was.
        return adding && find(id)?.leftOver?.length ? no("failed") : OK;
      } catch {
        return no("failed");
      }
    },
    dismissNotice: (id) => controller.dismissNotice(id),
    shareCallAudio: async () => {
      if (controller.getSnapshot().live === null) return no("no-meeting");
      return (await controller.shareCallAudio()) ? OK : no("failed");
    },
  };
}

/** The app's one Meetings, over its one controller. */
export const meetingsApp = meetingsAppOver(meetings);
