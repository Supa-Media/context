/**
 * @jest-environment jsdom
 */

/**
 * What a meeting adds to its own note, asked for by name: when Resume is offered, what pressing it does and says, where
 * the keyboard is left, and what Redo summary sends (SUPA-543).
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

jest.mock("expo-router", () => ({ useFocusEffect: () => {}, useRouter: () => ({ push: () => {} }), useLocalSearchParams: () => ({}), useGlobalSearchParams: () => ({}), usePathname: () => "/" }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { act, createElement as h, Fragment, useState, type ReactElement } from "react";
import { RecorderOnNote, RedoSummary, ResumeOnNote } from "@context/meetings/screens";
import { meetings } from "../../../features/meetings/controller";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { renderMeetingNote } from "../../../features/meetings/note";
import { hearSound } from "../../../features/meetings/screensHost";
import { NoteBarExtra } from "../../../features/console/panes/browsePane/NoteBarExtra";
import { close, draw } from "./draw";
import { device, filed, ID, NOTE, NOW, over, record } from "./madeUp";

const nothing = () => {};
const PART = "mtg_2222222222222222222";
const note = { workspace: "harbor", path: NOTE, markdown: renderMeetingNote(filed().session) };
const part = (workspace = "harbor") =>
  record({ state: "recording", id: PART, recordedMs: 0 }, { continues: { path: NOTE, meetingId: ID, offsetMs: 1_080_000, previousEndedAt: null, part: 2 }, destination: { kind: "currentPage", contextSlug: workspace, folder: "meetings", label: "" } } as never);

const open = (element: ReactElement, on = device(), press: string[] = []) =>
  draw({ screen: "", widths: [], draw: () => element, states: [] }, { name: "", device: on, press, says: [] }, "computer");
const resume = (more: object = {}) => h(ResumeOnNote, { app: meetingsApp, note, writing: false, onResume: nothing, onProblem: nothing, ...more });
const named = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);

test.each([
  ["a meeting's note", true, true, true],
  ["a meeting's note they may only read", true, false, false],
  ["any other note", false, true, false],
])("Redo summary is above %s: %s, %s", async (_name, isMeeting, canEdit, there) => {
  const files = { canEdit, editor: { draft: "" } } as never;
  await open(h(NoteBarExtra, { files, path: NOTE, summary: { isMeeting, pending: false, message: null, redo: nothing } as never }));
  expect(document.body.textContent!.includes("Redo summary")).toBe(there);
});

const answers = (resumeMeeting: unknown) => ({ state: meetingsApp.state, actions: { ...meetingsApp.actions, resumeMeeting } }) as typeof meetingsApp;

beforeEach(() => void jest.useFakeTimers({ now: NOW }));
afterEach(() => {
  close();
  jest.useRealTimers();
});

test.each([
  ["a meeting's note", {}, device(), "Resume"],
  ["any other note", { note: { ...note, markdown: "# Paint" } }, device(), ""],
  ["one whose summary is being written", { writing: true }, device(), "Writing the summary…"],
  ["any other note, whatever is being written", { note: { ...note, markdown: "# Paint" }, writing: true }, device(), ""],
  ["one whose next part is on its way", {}, device([over("finalizing", { id: ID })]), "Writing the summary…"],
  ["one whose next part would not save", {}, device([over("failed", { id: ID })]), ""],
  ["one whose next part was refused", {}, device([over("finalizing", { id: ID }, { rejection: { code: "meeting_forbidden", message: "no", noticedAt: 0 } } as never)]), ""],
  ["one while something else records", {}, device([record({ state: "recording", id: PART })]), ""],
])("%s says what can be done with it", async (_name, more, on, says) => {
  expect((await open(resume(more), on)).box.textContent).toBe(says);
});

test("Resume records into this note, and a second press while it starts is not another", async () => {
  const asked: unknown[] = [];
  const did: string[] = [];
  const app = answers((what: unknown) => (asked.push(what), new Promise(nothing)));
  await open(resume({ app, onResume: () => void did.push("resume") }), device(), ["meeting-resume", "meeting-resume"]);
  expect(asked).toEqual([{ note }]);
  expect(did).toEqual(["resume"]);
});

test("one that would not start says so, and stops saying it when pressed again", async () => {
  const said: (string | null)[] = [];
  const app = answers(async () => ({ ok: false, why: "failed" }));
  await open(resume({ app, onProblem: (words: string | null) => void said.push(words) }), device(), ["meeting-resume"]);
  expect(said).toEqual([null, expect.stringContaining("Couldn't start recording.")]);
  await act(async () => named("meeting-resume")!.click());
  expect(said.slice(2)).toEqual([null, expect.stringContaining("Couldn't start recording.")]);
});

test("a refusal that comes after another note was opened is said of the one it was pressed on", async () => {
  const said: [string, string | null][] = [];
  let refuse: () => void = nothing;
  let go: (path: string) => void = nothing;
  const app = answers(() => new Promise((done) => (refuse = () => done({ ok: false, why: "failed" }))));
  const Host = () => {
    const [path, setPath] = useState(NOTE);
    go = setPath;
    return resume({ app, note: { ...note, path }, onProblem: (words: string | null) => void said.push([path, words]) });
  };
  await open(h(Host), device(), ["meeting-resume"]);
  act(() => go("meetings/Another.md"));
  await act(async () => refuse());
  expect(said).toEqual([[NOTE, null], [NOTE, expect.stringContaining("Couldn't start recording.")]]);
});

test.each(["not-now", "not-ready"])("one discarded or left as it opened says nothing of the microphone (%s)", async (why) => {
  const said: (string | null)[] = [];
  await open(resume({ app: answers(async () => ({ ok: false, why })), onProblem: (words: string | null) => void said.push(words) }), device(), ["meeting-resume"]);
  expect(said).toEqual([null]);
});

const recorder = (takesPlace: () => boolean) => h(Fragment, null, resume(), h(RecorderOnNote, { app: meetingsApp, note, wide: true, hear: hearSound, takesPlace }));

test("the recorder is over its own note and no other's", async () => {
  const other = h(RecorderOnNote, { app: meetingsApp, note: { workspace: "yard", path: NOTE }, wide: true, hear: hearSound, takesPlace: () => false });
  await open(recorder(() => false), device([part("@harbor")]));
  expect(named("meeting-foot")).not.toBeNull();
  expect(named("meeting-resume")).toBeNull();
  await open(other, device([part()]));
  expect(named("meeting-foot")).toBeNull();
});

test.each([[true, "meeting-pause"], [false, undefined]])("the keyboard that pressed Resume is left on Pause, and nobody else's is moved (%s)", async (pressed, where) => {
  await open(recorder(() => pressed));
  act(() => void meetings.set(device([part()])));
  expect((document.activeElement as HTMLElement).dataset.testid).toBe(where);
});

test("Redo summary opens under its button, and sends what was asked for, once", async () => {
  const asked: string[] = [];
  const redo = (more: object = {}) => h(RedoSummary, { writing: false, message: null, onRedo: (words: string) => void asked.push(words), ...more });
  const at = jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 700, top: 40, x: 700, y: 40, width: 120, height: 30, right: 820, bottom: 70 } as DOMRect);
  const press = async (id: string) => {
    act(() => named(id)!.click());
    // The button is measured a moment after it is asked about.
    await act(async () => void jest.advanceTimersByTime(1));
  };
  await open(redo());
  await press("browse-redo");
  expect(named("browse-redo-panel")!.style).toMatchObject({ left: "520px", width: "300px" });
  expect(Number.parseInt(named("browse-redo-panel")!.style.top, 10)).toBeGreaterThanOrEqual(70);
  act(() => [...document.body.querySelectorAll<HTMLElement>('[role="button"], button')].find((each) => each.textContent === "Shorter")!.click());
  expect((named("browse-redo-instruction") as HTMLInputElement).value).toBe("Make it shorter.");
  await press("browse-redo-go");
  expect(asked).toEqual(["Make it shorter."]);
  expect(named("browse-redo-panel")).toBeNull();
  await press("browse-redo");
  await press("browse-redo-cancel");
  expect([asked.length, named("browse-redo-panel")]).toEqual([1, null]);
  await open(redo({ writing: true, message: "Couldn't write it." }));
  await press("browse-redo");
  expect(named("browse-redo-panel")).toBeNull();
  expect(document.body.textContent).toContain("Writing summary…Couldn't write it.");
  at.mockRestore();
});
