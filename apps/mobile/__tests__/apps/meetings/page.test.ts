/**
 * @jest-environment jsdom
 */

/**
 * What a meeting's rebuilt page does when it is typed in and pressed. That it looks like the page it replaces is
 * `rebuilt.test.ts`'s.
 *
 * SABOTAGE, each applied, run and reverted: going to a note that still owes something, leaving before a discard is done,
 * and handing the pad its words again each fail their own.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement as h, useState, type ReactElement } from "react";
import { MeetingPage } from "@context/meetings/screens";
import { publishPreview } from "../../../features/recordings/preview";
import { meetings, type MeetingsSnapshot } from "../../../features/meetings/controller";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { hearSound, hearWords } from "../../../features/meetings/screensHost";
import { close, draw, type Drawn } from "./draw";
import { device, filed, ID, NOTE, NOW, over, record, said } from "./madeUp";

const nothing = () => {};
const did: string[] = [];
const does = (name: string) => async () => (did.push(name), { ok: true as const });
const actions = {
  ...meetingsApp.actions, pause: does("pause"), end: does("end"), retry: does("retry"), discard: does("discard"),
  setNotes: (_id: string, markdown: string) => (did.push(markdown), true),
  setTitle: (_id: string, title: string) => (did.push(title), true),
};
const app = { state: meetingsApp.state, actions };
const page = (more: object = {}): ReactElement =>
  h(MeetingPage, {
    app, id: ID, wide: false, leading: null, typing: false, onDoneTyping: () => void did.push("keyboard away"), hear: hearSound, hearWords, browser: null, onMacApp: nothing,
    onNote: ({ workspace, path }) => void did.push(`${workspace}/${path}`), onGone: () => void did.push("gone"), onRecordAgain: () => void did.push("again"), onCopy: async () => true, ...more,
  });
const open = (on: MeetingsSnapshot, press: string[] = [], more: object = {}): Promise<Drawn> =>
  draw({ screen: "", widths: [], draw: () => page(more), states: [] }, { name: "", device: on, press, says: [] }, "phone");
const field = (id: string) => document.querySelector<HTMLTextAreaElement>(`[data-testid="${id}"]`)!;
const type = (id: string, words: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(id), words);
    field(id).dispatchEvent(new Event("input", { bubbles: true }));
  });
const recording = (more = {}) => device([record({ state: "recording", ...more })]);

beforeEach(() => {
  did.length = 0;
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  jest.useRealTimers();
});

test("notes are drawn as a list and saved as Markdown, and Return goes on with it", async () => {
  await open(recording());
  expect(field("meeting-notes").value).toBe("• Ask about the paint price");
  type("meeting-notes", "• Ask about the paint price\n");
  expect(field("meeting-notes").value).toBe("• Ask about the paint price\n• ");
  expect(did).toEqual(["- Ask about the paint price\n- "]);
});

test("words arriving leave what is being typed alone", async () => {
  const { words } = await open(recording(), ["meeting-transcript-toggle"]);
  const [notes, title] = [field("meeting-notes"), field("meeting-title")];
  type("meeting-notes", "half a thought");
  type("meeting-title", "Yard");
  expect(did).toEqual(["half a thought", "Yard"]);
  // The controller gives back what it was told, and more of what was said.
  act(() => void meetings.set(recording({ notes: "something else", title: "Another", transcript: [said(1), said(2), said(3)] })));
  act(() => publishPreview(ID, "and a word not settled"));
  expect(words()).toContain("Line 3 of what was said.");
  expect(words()).toContain("and a word not settled");
  expect([field("meeting-notes"), field("meeting-title")]).toEqual([notes, title]);
  expect([notes.value, title.value]).toEqual(["half a thought", "Yard"]);
  act(() => publishPreview(ID, ""));
});

test("the keys over a phone's keyboard mark the line, and put the keyboard away", async () => {
  await open(recording(), ["meeting-key-checkCircle", "meeting-keyboard-hide"], { typing: true });
  expect(did).toEqual(["- [ ] Ask about the paint price", "keyboard away"]);
});

test("Pause, End, Try again and Record again do what they say", async () => {
  await open(recording(), ["meeting-pause", "meeting-end"]);
  await open(device([over("failed", { failureReason: "it timed out." })]), ["meeting-retry-finalize"]);
  await open(device([over("empty", { notes: "", transcript: [], emptyReason: null })]), ["meeting-record-again"]);
  expect(did).toEqual(["pause", "end", "retry", "again"]);
});

test.each([true, false])("typed notes are ended from the bar at the foot, on a computer (%s) as on a phone, with nothing to pause", async (wide) => {
  await open(device([record({ state: "recording", transcript: [] }, { typedOnly: true })], { typedOnly: true }), ["meeting-end"], { wide });
  expect(did).toEqual(["end"]);
  expect(field("meeting-foot").textContent).toContain("Typed notes");
  expect(field("meeting-pause")).toBeNull();
});

test.each([true, false])("the bar has the meter of the sound while it records, on a computer (%s) and a phone", async (wide) => {
  await open(recording(), [], { wide });
  expect(field("meeting-foot").querySelector('[data-testid="meeting-level"]')!.childElementCount).toBeGreaterThan(0);
});

test("a meeting that was refused does not say its summary is being written", async () => {
  const refused = { rejection: { code: "meeting_forbidden", message: "no", noticedAt: 0 } } as never;
  expect((await open(device([over("finalizing", {}, refused)]))).words()).toContain("The summary is written once the meeting is sent.");
  expect((await open(device([over("finalizing")]))).words()).toContain("Writing the summary…");
});

test("a device still being read says so, and doesn't say the meeting is gone", async () => {
  const { words } = await open(device([], { status: "loading" }));
  act(() => void jest.advanceTimersByTime(2_000));
  expect(field("meeting-opening").getAttribute("aria-label")).toBe("Opening the meeting");
  expect(words()).not.toContain("not on this device");
});

test("the page gives way to the note once, and not while the note can't say everything", async () => {
  await open(device([over("finalizing")]));
  expect(did).toEqual([]);
  act(() => void meetings.set(device([filed()])));
  act(() => void meetings.set(device([filed({ title: "Crew meeting, renamed" })])));
  expect(did).toEqual([`harbor/${NOTE}`]);
  await open(device([filed({}, { folderRejected: true })]));
  expect(did).toHaveLength(1);
});

test("Discard asks first, and leaves only when nothing of the meeting is left", async () => {
  await open(recording(), ["meeting-actions", "meeting-discard"]);
  expect(did).toEqual([]);
  await act(async () => field("meeting-discard-yes").click());
  // The device kept it: this page is where that is said.
  expect(did).toEqual(["discard"]);
  const discard = async () => (meetings.set(device()), { ok: true as const });
  await open(recording(), ["meeting-actions", "meeting-discard", "meeting-discard-yes"], { app: { ...app, actions: { ...actions, discard } } });
  expect(did).toEqual(["discard", "gone"]);
});

test("one the device could not discard says so, and is tried again in one press", async () => {
  const left = record({ state: "recording" }, { discarding: true });
  const discard = async () => (did.push("discard"), meetings.set(device()), { ok: true as const });
  const { words } = await open(device([left]), [], { app: { ...app, actions: { ...actions, discard } } });
  expect(words()).toContain("Not discarded yet");
  await act(async () => field("meeting-discard-again").click());
  expect(did).toEqual(["discard", "gone"]);
});

test("a discard on its way is not called stuck until it has had its time", async () => {
  const { words } = await open(recording());
  act(() => void meetings.set(device([record({ state: "recording", title: "Removal pending" }, { discarding: true })])));
  expect(words()).toContain("Discarding this meeting");
  expect(words()).not.toContain("Not discarded yet");
  act(() => void jest.advanceTimersByTime(3_000));
  expect(words()).toContain("Not discarded yet");
});

test("a discard that finishes after another meeting was opened leaves that one alone", async () => {
  let finish = nothing;
  const discard = () => new Promise<{ ok: true }>((done) => (finish = () => (meetings.set(device()), done({ ok: true }))));
  let show: (id: string) => void = nothing;
  const Host = () => {
    const [id, setId] = useState(ID);
    show = setId;
    return page({ id, app: { ...app, actions: { ...actions, discard } } });
  };
  await draw({ screen: "", widths: [], draw: () => h(Host), states: [] }, { name: "", device: recording(), press: ["meeting-actions", "meeting-discard", "meeting-discard-yes"], says: [] }, "phone");
  act(() => show("mtg_2222222222222222222"));
  await act(async () => finish());
  expect(did).toEqual([]);
});

test("a saved meeting whose words are not all in its note leads to the note, and tries again where that can help", async () => {
  const retry = does("retry");
  const outcome = { kind: "refused" as const, title: "Some words are only on this device", detail: "Retry adds them.", retry: true };
  const missing = { ...meetingsApp.state, meeting: () => shown };
  act(() => void meetings.set(device([filed({}, { folderRejected: true })])));
  const shown = { ...meetingsApp.state.meeting(ID)!, outcome };
  await open(device([filed({}, { folderRejected: true })]), ["meeting-retry-sync", "meeting-edit-note"], { app: { state: missing, actions: { ...actions, retry } } });
  expect(did.splice(0)).toEqual(["retry", `harbor/${NOTE}`]);
  const kept = { rejection: { code: "EDITED_COPY", message: "The note was changed elsewhere.", noticedAt: 0 } } as never;
  await open(device([filed({}, kept)]), ["meeting-edit-note"]);
  expect(did).toEqual([`harbor/${NOTE}`]);
});

test("one nothing was heard in yet keeps its pad while its sound is still becoming words", async () => {
  const refused = over("finalizing", { notes: "", transcript: [] }, { rejection: { code: "NOTHING_CAPTURED", message: "Nothing was captured.", noticedAt: 0 } } as never);
  const waits = await open(device([refused], { audio: { [ID]: { waiting: 3, kept: 3 } } as never }));
  expect(waits.words()).toContain("3 pieces of this recording are still being transcribed");
  expect(field("meeting-own-notes-pad")).not.toBeNull();
  const gaveUp = await open(device([refused], { audio: { [ID]: { waiting: 0, kept: 3 } } as never }));
  expect(gaveUp.words()).toContain("3 pieces of this recording could not be transcribed and are kept on this device.");
  expect((await open(device([refused]))).words()).not.toContain("Summary");
});

test.each([[true, "What is written so far is on your clipboard."], [false, "nothing was copied"]])("Copy says how it went: %s", async (ok, words) => {
  const page = await open(recording(), ["meeting-actions", "meeting-copy"], { onCopy: async () => ok });
  expect(page.words()).toContain(words);
  // It is not the whole of what the meeting became.
  act(() => void meetings.set(device([over("finalizing")])));
  expect(page.words()).not.toContain(words);
});
