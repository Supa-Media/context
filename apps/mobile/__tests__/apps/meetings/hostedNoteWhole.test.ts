/**
 * @jest-environment jsdom
 */

/**
 * A meeting's note, whole: the line of facts with Resume on it, the recorder over its foot, and what the rest of the
 * console is told while it is up (SUPA-543). `meetingNoteFrame.test.ts` has the keyboard's place and the editor's.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

let mockRoom = 0;
jest.mock("expo-router", () => ({ useFocusEffect: (effect: () => void | (() => void)) => (require("react") as typeof import("react")).useEffect(effect, [effect]), useRouter: () => ({ push: () => {} }), useLocalSearchParams: () => ({}), useGlobalSearchParams: () => ({}), usePathname: () => "/" }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
jest.mock("../../../features/design/keyboardRoom", () => ({ ...jest.requireActual<object>("../../../features/design/keyboardRoom"), useKeyboardRoom: () => mockRoom }));

import { act, createElement as h, Fragment, useContext, useState, type ReactElement } from "react";
import { PropertyChips } from "../../../features/console/files/noteEditor/chips/PropertyChips";
import { KeyboardRoomMade } from "../../../features/design/keyboardRoom";
import { meetings } from "../../../features/meetings/controller";
import { MeetingNoteFrame } from "../../../features/meetings/host/MeetingNoteFrame";
import { RedoSummary } from "../../../features/meetings/host/RedoSummary";
import { renderMeetingNote } from "../../../features/meetings/note";
import { NoteRecording } from "../../../features/meetings/page/noteRecording";
import { useNoteSummary } from "../../../features/meetings/page/noteSummary";
import { useMeetingShown } from "../../../features/meetings/shownMeeting";
import type { MeetingSummary } from "../../../features/meetings/useMeetingSummary";
import { close, draw } from "./draw";
import { device, filed, ID, NOTE, NOW, over, record } from "./madeUp";
import { SCREENS } from "./states";

const markdown = renderMeetingNote(filed().session);
const note = { path: NOTE, markdown, contextSlug: "harbor", canEdit: true };
const part = record({ state: "recording", id: "mtg_2222222222222222222", recordedMs: 0 }, { continues: { path: NOTE, meetingId: ID, offsetMs: 1_080_000, previousEndedAt: null, part: 2 }, destination: { kind: "currentPage", contextSlug: "@harbor", folder: "meetings", label: "" } } as never);
const summary = (more: Partial<MeetingSummary> = {}): MeetingSummary => ({ isMeeting: true, pending: false, message: null, redo: () => {}, ...more });

/** What the rest of the console is told while the note is up. */
function Told() {
  const said = useNoteSummary(NOTE);
  return h("i", null, JSON.stringify([useContext(NoteRecording), useContext(KeyboardRoomMade), useMeetingShown(), said !== null, said?.pending]));
}
const page = (wide: boolean, of: typeof note | null, asks?: MeetingSummary): ReactElement =>
  h(MeetingNoteFrame, { note: of, wide, ...(asks === undefined ? {} : { summary: asks }), children: h(Fragment, null,
    h(PropertyChips, { path: of?.path ?? "a.md", text: of?.markdown ?? "", now: NOW, touch: !wide, revealed: true, offers: true, rows: [], addAsked: 0, source: undefined, edit: undefined } as never), h(Told)) });
beforeEach(() => {
  mockRoom = 0;
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  jest.useRealTimers();
});

/** Recording into this note, room made for the keyboard, the meeting on the screen, a summary to redo, and whether it is being written. */
type Tells = [recording: boolean, room: boolean, shown: boolean, redo: boolean, writing?: boolean];
describe.each(["phone", "computer"] as const)("on a %s", (width) => {
  const phone = width === "phone";
  test.each<[string, typeof note | null, ReturnType<typeof device>, { asks?: MeetingSummary; room?: number }, "Resume" | "Writing the summary…" | "recorder" | null, Tells]>([
    ["one to carry on", note, device(), { asks: summary() }, "Resume", [false, false, false, true, false]],
    ["its summary being written", note, device(), { asks: summary({ pending: true }) }, "Writing the summary…", [false, false, false, true, true]],
    ["its next part on its way", note, device([over("finalizing", { id: ID })]), {}, "Writing the summary…", [false, false, false, false]],
    ["its next part not saved", note, device([over("failed", { id: ID })]), {}, null, [false, false, false, false]],
    ["recording into it", note, device([part]), { asks: summary() }, "recorder", [true, phone, true, true, false]],
    ["recording into it, while typing", note, device([part]), { asks: summary(), room: 300 }, "recorder", [true, phone, true, true, false]],
    ["another meeting recording", note, device([record({ state: "recording", id: "mtg_4444444444444444444" })]), {}, null, [false, false, false, false]],
    ["one they may only read", { ...note, canEdit: false }, device(), { asks: summary() }, null, [false, false, false, false]],
    ["the same path in another workspace", { ...note, contextSlug: "yard" }, device([part]), {}, null, [false, false, false, false]],
    ["any other note", { ...note, markdown: "# Paint" }, device(), { asks: summary({ isMeeting: false }) }, null, [false, false, false, false]],
    ["no note", null, device(), {}, null, [false, false, false, false]],
  ])("%s", async (_name, of, on, { asks, room = 0 }, shows, tells) => {
    mockRoom = room;
    const { box } = await draw({ ...SCREENS[0]!, draw: (wide) => page(wide, of, asks) }, { name: "", device: on, says: [] }, width);
    const has = (id: string) => box.querySelector(`[data-testid="${id}"]`) !== null;
    expect([has("meeting-resume"), has("meeting-writing"), has("meeting-foot")]).toEqual(["Resume", "Writing the summary…", "recorder"].map((each) => each === shows));
    expect(JSON.parse(box.querySelector("i")!.textContent!)).toEqual(tells.length === 5 ? tells : [...tells, null]);
  });
});

/** A note with Resume pressed and refused; `reopen` draws it again, on another note or with its properties opened. */
async function refusedOn(answer: () => Promise<string | null>) {
  let show: (of: typeof note, facts: boolean) => void = () => {};
  const Host = () => {
    const [[of, facts], set] = useState<[typeof note, boolean]>([note, true]);
    show = (next, line) => act(() => set([next, line]));
    return h(MeetingNoteFrame, { note: of, wide: true, children: h(PropertyChips, { key: String(facts), path: of.path, text: of.markdown, now: NOW, touch: false, revealed: true, offers: true, rows: [], addAsked: 0, source: undefined, edit: undefined } as never) });
  };
  const { box } = await draw({ ...SCREENS[0]!, draw: () => h(Host) }, { name: "", device: device(), press: [], says: [] }, "computer");
  // After the drawing, which puts its own answers in.
  const asked = jest.fn(answer);
  Object.assign(meetings, { continueMeeting: asked });
  await act(async () => box.querySelector<HTMLElement>('[data-testid="meeting-resume"]')!.click());
  expect(asked).toHaveBeenCalledTimes(1);
  return { said: () => box.querySelector('[data-testid="meeting-resume-failed"]')?.textContent ?? null, show: (of: typeof note, facts = true) => show(of, facts) };
}

test("a refusal is said of its own note, and still said when the line is drawn again", async () => {
  const at = await refusedOn(() => Promise.reject(new Error("no microphone")));
  expect(at.said()).toContain("Couldn't start recording.");
  at.show(note, false);
  expect(at.said()).toContain("Couldn't start recording.");
  at.show({ ...note, path: "meetings/Another.md" });
  expect(at.said()).toBeNull();
});

test("one discarded as it opened says nothing", async () => {
  expect((await refusedOn(() => Promise.resolve(null))).said()).toBeNull();
});

test("a refusal is not said of the note at the same path in another workspace", async () => {
  const at = await refusedOn(() => Promise.reject(new Error("no microphone")));
  at.show({ ...note, contextSlug: "yard" });
  expect(at.said()).toBeNull();
});

test("the refusal goes once it records", async () => {
  const at = await refusedOn(() => Promise.reject(new Error("no microphone")));
  expect(at.said()).not.toBeNull();
  act(() => void meetings.set(device([part])));
  expect(at.said()).toBeNull();
});

test("Redo summary asks the gateway for what was typed, and says how it went", async () => {
  const redo = jest.fn();
  const { box } = await draw({ ...SCREENS[0]!, draw: () => h(RedoSummary, { summary: summary({ message: "Couldn't write it.", redo }) }) }, { name: "", device: device(), says: [] }, "computer");
  expect(box.textContent).toBe("Redo summaryCouldn't write it.");
  await act(async () => {
    box.querySelector<HTMLElement>('[data-testid="browse-redo"]')!.click();
    jest.advanceTimersByTime(1);
  });
  await act(async () => document.body.querySelector<HTMLElement>('[data-testid="browse-redo-go"]')!.click());
  expect(redo.mock.calls).toEqual([[""]]);
});
