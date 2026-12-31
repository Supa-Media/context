/**
 * What Meetings' screens read and press (`packages/meetings/src/contract.d.ts`), over today's controller.
 *
 * Sabotage, confirmed: `steady` handing back every new answer, `current` rebuilding each view, `live` dropped from
 * `open`, `starting` never kept, `continues` dropped from `setTitle`, `discarding` dropped from `phaseOf`, a press
 * joined after its meeting was over, the account not compared, `lines` keyed on the list alone, the word check dropped
 * from `phaseOf`, `discards` not asked.
 */
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { fakeSegment } from "../features/meetings/capture/fake";
import { setAudioSpool } from "../features/recordings/spool";
import { MeetingGatewayError } from "../features/meetings/gateway";
import { meetingsAppOver } from "../features/meetings/meetingsApp";
import type { MeetingPhase } from "../features/meetings/protocol";
import { fakeGateway, fakeRecorder, harness, memoryStore, settle, type Harness } from "./meetingsController/fixtures";
import { bucket, writerOver } from "./meetingsController/checkpointFixture";

beforeEach(() => setAudioSpool(null));
afterEach(() => setAudioSpool(undefined));

async function opened(options: Parameters<typeof harness>[0] = {}) {
  const made = await harness(options);
  return { ...made, ...meetingsAppOver(made.controller) };
}
const started = async (app: { actions: ReturnType<typeof meetingsAppOver>["actions"] }, input = {}) => {
  const answer = await app.actions.start(input);
  if (!answer.ok) throw Error(answer.why);
  return answer.id;
};
/** Every phase a meeting passes through while `act` runs, each once. */
async function phases(app: Harness & ReturnType<typeof meetingsAppOver>, id: string, act: () => Promise<unknown>): Promise<MeetingPhase[]> {
  const seen: MeetingPhase[] = [];
  const off = app.state.subscribe(() => {
    const phase = app.state.meeting(id)?.phase;
    if (phase !== undefined && seen.at(-1) !== phase) seen.push(phase);
  });
  await act();
  off();
  return seen;
}

describe("what a screen reads", () => {
  test("a meeting goes through one word at a time, from the press to its note", async () => {
    const app = await opened();
    const id = await started(app, { title: "Planning" });
    expect(app.state.meeting(id)).toMatchObject({ title: "Planning", untitled: false, phase: "recording", outcome: null, notePath: null });
    expect(await phases(app, id, () => app.actions.pause())).toEqual(["paused"]);
    expect(await phases(app, id, () => app.actions.resume())).toEqual(["recording"]);
    app.recorder.emit(fakeSegment("s1", 0, "hello"));
    expect(await phases(app, id, () => app.actions.end())).toEqual(["ending", "saving", "transcribing", "saving", "saved"]);
    expect(app.state.live()).toBeNull();
    expect(app.state.meeting(id)).toMatchObject({ phase: "saved", outcome: null, looseEnds: [], needsNotice: false });
    expect(app.state.meeting(id)!.notePath).toMatch(/\.md$/);
  });

  test("words, typing and seconds leave a meeting's view as it was, and a screen beside it", async () => {
    const app = await opened();
    const id = await started(app);
    const [view, list, device, notices] = [app.state.meeting(id), app.state.meetings(), app.state.device(), app.state.notices()];
    expect(app.state.meetings()).toBe(list);
    app.recorder.emit(fakeSegment("s1", 0, "hello"));
    const said = app.state.transcript(id);
    app.actions.setNotes(id, "mine");
    app.clock.advance(65_000);
    expect(said).toEqual([{ id: "s1", startMs: 0, endMs: expect.any(Number), speaker: null, text: "hello" }]);
    expect(app.state.transcript(id)).toBe(said);
    expect(app.state.notes(id)).toBe("mine");
    expect(app.state.elapsedMs(id, app.clock.now())).toBe(65_000);
    expect(app.state.meeting(id)).toBe(view);
    expect(app.state.live()).toBe(view);
    expect(app.state.meetings()).toBe(list);
    expect(app.state.device()).toBe(device);
    expect(app.state.notices()).toBe(notices);
    app.actions.setTitle(id, "Named");
    expect(app.state.meeting(id)).not.toBe(view);
  });

  test("a refused save is said in words, with one way to try again", async () => {
    const gateway = fakeGateway();
    const finalize = gateway.finalize;
    gateway.finalize = async () => { throw new MeetingGatewayError("invalid", "The folder is not there."); };
    const app = await opened({ gateway });
    const id = await started(app);
    app.actions.setNotes(id, "kept");
    expect(await app.actions.end()).toEqual({ ok: true });
    expect(app.state.meeting(id)).toMatchObject({ phase: "failed", needsNotice: true, outcome: { kind: "refused", retry: true } });
    expect(app.state.unsaved().map((each) => each.id)).toEqual([id]);
    app.actions.dismissNotice(id);
    expect(app.state.unsaved()).toEqual([]);
    expect(app.state.meeting(id)?.outcome?.retry).toBe(true);
    gateway.finalize = finalize;
    expect(await app.actions.retry(id)).toEqual({ ok: true });
    expect(app.state.meeting(id)?.phase).toBe("saved");
    expect(await app.actions.retry(id)).toEqual({ ok: false, why: "not-now" });
  });

  test("a recording that caught nothing is empty, and offers nothing to retry", async () => {
    const app = await opened();
    const id = await started(app);
    await app.actions.end();
    expect(app.state.meeting(id)).toMatchObject({ phase: "empty", outcome: { kind: "empty", retry: false }, needsNotice: false });
  });

  test("sound still on the device holds a meeting at its words, not at its note", async () => {
    const app = await opened();
    const id = await started(app);
    app.controller.setOffline(true);
    app.controller.set({ ...app.controller.snapshot, audio: { [id]: { kept: 2, waiting: 1 } } });
    app.controller.refreshAudio = () => {};
    await app.actions.end();
    expect(app.state.meeting(id)).toMatchObject({ phase: "transcribing", notePath: null });
    const before = [app.state.sound(id), app.state.meetings()];
    expect(before[0]).toEqual({ kept: 2, waiting: 1 });
    app.controller.set({ ...app.controller.snapshot, audio: { [id]: { ...app.controller.snapshot.audio[id]! } } });
    expect(app.state.sound(id)).toBe(before[0]);
    app.controller.set({ ...app.controller.snapshot, audio: { [id]: { ...app.controller.snapshot.audio[id]!, kept: 3, waiting: 2 } } });
    expect(app.state.sound(id)).toEqual({ kept: 3, waiting: 2 });
    expect(app.state.meetings()).toBe(before[1]);
  });

  test("a refused microphone is a started meeting that says why", async () => {
    const recorder = fakeRecorder();
    recorder.refuseStart("Microphone access was refused.");
    const app = await opened({ recorder });
    const id = await started(app);
    expect(app.state.live()?.id).toBe(id);
    expect(app.state.notices()).toMatchObject({ notesOnly: true, captureError: "Microphone access was refused." });
  });

  test("a meeting being discarded is neither failed nor in the notice", async () => {
    const store = { ...memoryStore(), durable: true };
    const app = await opened({ store });
    const id = await started(app);
    app.actions.setNotes(id, "private");
    const stop = app.recorder.holdStop();
    const going = app.actions.discard(id);
    expect(app.state.meeting(id)).toMatchObject({ phase: "discarding", outcome: null, needsNotice: false });
    expect(app.state.notes(id)).toBe("");
    expect(app.state.unsaved()).toEqual([]);
    expect(app.actions.setNotes(id, "back")).toBe(false);
    stop();
    expect(await going).toEqual({ ok: true });
    expect(app.state.meeting(id)).toBeNull();
  });

  test("a line sent twice does not redraw the transcript, and a new one does", async () => {
    const app = await opened();
    const id = await started(app);
    app.recorder.emit(fakeSegment("s1", 0, "hello"));
    const before = app.state.transcript(id);
    app.recorder.emit(fakeSegment("s1", 0, "hello"));
    expect(app.state.transcript(id)).toBe(before);
    app.recorder.emit(fakeSegment("s2", 5_000, "again"));
    expect(app.state.transcript(id).map(({ text }) => text)).toEqual(["hello", "again"]);
  });

  test("a refusal from before anybody spoke does not call a meeting with words empty", async () => {
    const app = await opened();
    const id = await started(app);
    app.recorder.emit(fakeSegment("s1", 0, "hello"));
    const record = app.controller.snapshot.records[0]!;
    const refused = (transcript: typeof record.session.transcript) => ({
      ...record, session: { ...record.session, state: "finalizing" as const, transcript },
      rejection: { kind: "rejected" as const, code: "NOTHING_CAPTURED", message: "Nothing was captured.", noticedAt: 0 },
    });
    app.controller.set({ ...app.controller.snapshot, live: null, records: [refused(record.session.transcript)] });
    expect(app.state.meeting(id)?.phase).toBe("failed");
    app.controller.set({ ...app.controller.snapshot, records: [refused([])] });
    expect(app.state.meeting(id)?.phase).toBe("empty");
  });
});

describe("what a press answers", () => {
  test("trying again says so when words left out of a finished note are still only here", async () => {
    const app = await opened();
    const id = await started(app);
    app.recorder.emit(fakeSegment("s1", 0, "hello"));
    const record = app.controller.snapshot.records[0]!;
    const finished = { ...record, leftOver: ["s1"], acked: { ...record.acked, segmentIds: ["s1"], finalized: true }, session: { ...record.session, state: "complete" as const, notePath: "meetings/a.md" } };
    app.controller.set({ ...app.controller.snapshot, live: null, records: [finished] });
    expect(app.state.meeting(id)).toMatchObject({
      phase: "saved", notePath: "meetings/a.md", looseEnds: [], needsNotice: false,
      outcome: { kind: "refused", title: "Some words are only on this device", retry: true },
    });
    expect(await app.actions.retry(id)).toEqual({ ok: false, why: "failed" });
    app.controller.set({ ...app.controller.snapshot, records: [{ ...finished, leftOver: [] }] });
    expect(app.state.meeting(id)?.outcome).toMatchObject({ title: "This device has a different copy", retry: false });
    expect(await app.actions.retry(id)).toEqual({ ok: false, why: "not-now" });
  });

  test("nothing here throws before the meetings are read", async () => {
    const { controller } = await harness();
    controller.reset();
    const { state, actions } = meetingsAppOver(controller);
    expect(state.device().status).toBe("loading");
    expect(await actions.start()).toEqual({ ok: false, why: "not-ready" });
    for (const press of [actions.pause, actions.resume, actions.end, actions.shareCallAudio]) expect(await press()).toEqual({ ok: false, why: "no-meeting" });
    for (const press of [actions.discard, actions.retry]) expect(await press("mtg_none")).toEqual({ ok: false, why: "no-meeting" });
    expect(actions.setNotes("mtg_none", "x")).toBe(false);
    expect(actions.setTitle("mtg_none", "x")).toBe(false);
    expect(state.canResume({ id: "mtg_none" })).toBe(false);
  });

  test("a second press shows the meeting already recording, and never opens another", async () => {
    const app = await opened();
    const [first, second] = await Promise.all([app.actions.start(), app.actions.start()]);
    expect(first.ok && second.id).toBe(first.id);
    expect(await app.actions.start()).toEqual({ ok: false, why: "already-recording", id: first.id });
    expect(app.recorder.calls.filter((call) => call === "start")).toHaveLength(1);
  });

  test("two presses while another tab is asked about give one meeting", async () => {
    const app = await opened();
    app.controller.set({ ...app.controller.snapshot, foreignIds: ["mtg_other"] });
    const answers = await Promise.all([app.actions.start(), app.actions.start()]);
    expect(answers[1]).toBe(answers[0]);
    expect(app.state.meetings().length).toBeLessThanOrEqual(1);
  });

  test("another tab's recording is a refusal, not an error", async () => {
    const app = await opened();
    app.controller.start = async () => { throw Error("A meeting is recording in another tab."); };
    expect(await app.actions.start()).toEqual({ ok: false, why: "recording-elsewhere" });
  });

  test("a recorder that will not pause leaves the meeting recording and says it failed", async () => {
    const app = await opened();
    const id = await started(app);
    app.recorder.pause = async () => { throw Error("busy"); };
    expect(await app.actions.pause()).toEqual({ ok: false, why: "failed" });
    expect(app.state.meeting(id)?.phase).toBe("recording");
    expect(await app.actions.resume()).toEqual({ ok: false, why: "not-now" });
  });

  test("a calendar meeting starts with its guests and its call", async () => {
    const app = await opened();
    const id = await started(app, {
      title: "Weekly", people: [{ name: "Attendee One", email: "one@example.test" }],
      event: { id: "event-1", callUrl: "https://meet.google.com/abc-defg-hij" }, callAudio: false,
      destination: { workspace: "@example", folder: "calls", label: "Calls" },
    });
    expect(app.state.meeting(id)).toMatchObject({
      source: "meet", callUrl: "https://meet.google.com/abc-defg-hij",
      people: [{ name: "Attendee One", email: "one@example.test", self: false }],
      destination: { workspace: "example", folder: "calls" },
    });
    expect(app.recorder.startedWith?.systemAudio).toBe(false);
  });

  test("Resume adds a part under the note's own title, by the meeting or by its open note", async () => {
    const notes = bucket();
    const app = await opened({ gateway: writerOver(notes) });
    const first = await started(app, { title: "Interview" });
    app.recorder.emit(fakeSegment("s1", 0, "opening"));
    app.clock.advance(60_000);
    await app.actions.end();
    const { notePath } = app.state.meeting(first)!;
    const note = { workspace: "@example", path: notePath!, markdown: notes.notes.get(notePath!)!.text };
    expect(app.state.canResume({ id: first })).toBe(true);
    expect(app.state.recent(app.clock.now())).toBe(app.state.meeting(first));
    expect(app.state.recent(app.clock.now() + 3 * 60 * 60_000)).toBeNull();
    const kept = app.controller.snapshot;
    app.controller.set({ ...kept, records: kept.records.map((each) => ({ ...each, discarding: true as const })) });
    expect(app.state.recent(app.clock.now())).toBeNull();
    app.controller.set(kept);
    expect(app.state.canResume({ note })).toBe(true);
    expect(app.state.canResume({ note: { ...note, markdown: "# Not a meeting" } })).toBe(false);

    const part = await app.actions.resumeMeeting({ note });
    if (!part.ok) throw Error(part.why);
    expect(app.state.meeting(part.id)).toMatchObject({ continuing: notePath, notePath: null, meetingId: first, offsetMs: 60_000, title: "Interview" });
    expect(app.actions.setTitle(part.id, "Renamed")).toBe(false);
    expect(app.actions.setProject(part.id, "SUPA-12")).toBe(false);
    expect(app.state.canResume({ id: first })).toBe(false);
    expect(await app.actions.resumeMeeting({ id: first })).toEqual({ ok: false, why: "already-recording", id: part.id });
    app.recorder.emit(fakeSegment("s2", 0, "closing"));
    app.clock.advance(30_000);
    expect(app.state.elapsedMs(part.id, app.clock.now())).toBe(90_000);
    await app.actions.end();
    await settle();
    expect(notes.notes.size).toBe(1);
    expect(app.state.canResume({ id: part.id })).toBe(true);
    expect((await app.actions.resumeMeeting({ id: first })).ok).toBe(true);
  });

  test("a meeting nobody could file again is not resumed", async () => {
    const app = await opened();
    const id = await started(app);
    await app.actions.end();
    expect(app.state.canResume({ id })).toBe(false);
    expect(await app.actions.resumeMeeting({ id })).toEqual({ ok: false, why: "not-now" });
  });

  /** A recorder whose permission prompt stays open until the test answers it. */
  function prompted(recorder: ReturnType<typeof fakeRecorder>) {
    const begin = recorder.start.bind(recorder);
    const waiting: (() => void)[] = [];
    recorder.start = async (options) => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return begin(options);
    };
    return () => waiting.splice(0).forEach((answer) => answer());
  }

  test("a meeting ended while its microphone was still being asked for does not answer the next press", async () => {
    for (const leave of ["end", "discard"] as const) {
      const app = await opened();
      const answer = prompted(app.recorder);
      const first = app.actions.start({ title: "one" });
      const { id } = app.state.live()!;
      await (leave === "end" ? app.actions.end() : app.actions.discard(id));
      expect(app.state.live()).toBeNull();
      const second = app.actions.start({ title: "two" });
      await settle();
      answer();
      const next = await second;
      expect(next.ok && app.state.meeting(next.id)?.title).toBe("two");
      expect(app.state.live()?.title).toBe("two");
      expect(await first).toEqual(leave === "end" ? { ok: true, id } : { ok: false, why: "not-now" });
    }
  });

  test("a meeting still being thrown away when its microphone answers is not a started one", async () => {
    const app = await opened();
    const answer = prompted(app.recorder);
    const first = app.actions.start();
    const stop = app.recorder.holdStop();
    const going = app.actions.discard(app.state.live()!.id);
    answer();
    expect(await first).toEqual({ ok: false, why: "not-now" });
    stop();
    expect(await going).toEqual({ ok: true });
  });

  test("signing out while the microphone was being asked for is not a started meeting", async () => {
    const app = await opened();
    const answer = prompted(app.recorder);
    const first = app.actions.start();
    app.controller.reset();
    answer();
    expect(await first).toEqual({ ok: false, why: "not-ready" });
  });

  test("a second Discard while the first is letting go is not a failure", async () => {
    const app = await opened();
    const id = await started(app);
    const stop = app.recorder.holdStop();
    const first = app.actions.discard(id);
    expect(await app.actions.discard(id)).toEqual({ ok: false, why: "not-now" });
    stop();
    expect(await first).toEqual({ ok: true });
  });
});
