/**
 * @jest-environment jsdom
 */

/**
 * A meeting's note as today's draws it and as Context's part of the new one does, whole: the frame, the line of facts with
 * Resume on it, the editor's place and the recorder (SUPA-543). `hostedNote.test.ts` runs today's own tests on the new one.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

let mockRoom = 0;
jest.mock("expo-router", () => ({ useFocusEffect: () => {}, useRouter: () => ({ push: () => {} }), useLocalSearchParams: () => ({}), useGlobalSearchParams: () => ({}), usePathname: () => "/" }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
jest.mock("../../../features/design/keyboardRoom", () => ({ ...jest.requireActual<object>("../../../features/design/keyboardRoom"), useKeyboardRoom: () => mockRoom }));

import { act, createElement as h, Fragment, useContext, useState, type ReactElement } from "react";
import { PropertyChips } from "../../../features/console/files/noteEditor/chips/PropertyChips";
import { RedoSummary as OldRedo } from "../../../features/console/panes/browsePane/RedoSummary";
import { KeyboardRoomMade } from "../../../features/design/keyboardRoom";
import { meetings } from "../../../features/meetings/controller";
import { MeetingNoteFrame } from "../../../features/meetings/host/MeetingNoteFrame";
import { RedoSummary } from "../../../features/meetings/host/RedoSummary";
import { renderMeetingNote } from "../../../features/meetings/note";
import { FOOT_ROOM } from "../../../features/meetings/page/MeetingFoot";
import { MeetingNoteFrame as Old } from "../../../features/meetings/page/MeetingNoteFrame";
import { NoteRecording } from "../../../features/meetings/page/noteRecording";
import { useNoteSummary } from "../../../features/meetings/page/noteSummary";
import { useMeetingShown } from "../../../features/meetings/shownMeeting";
import type { MeetingSummary } from "../../../features/meetings/useMeetingSummary";
import { close, draw } from "./draw";
import { lines } from "./lines";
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
const page = (frame: typeof Old, wide: boolean, of: typeof note | null, asks?: MeetingSummary): ReactElement =>
  h(frame, { note: of, wide, ...(asks === undefined ? {} : { summary: asks }), children: h(Fragment, null,
    h(PropertyChips, { path: of?.path ?? "a.md", text: of?.markdown ?? "", now: NOW, touch: !wide, revealed: true, offers: true, rows: [], addAsked: 0, source: undefined, edit: undefined } as never), h(Told)) });
/** The new recorder brings its own place, so the frame has a box round it that today's has not; and the bar's height is the package's to say, so that padding is on the box and not in a style sheet. */
function asToday(box: HTMLElement): void {
  const page = box.firstElementChild!.firstElementChild as HTMLElement;
  if (page.style.paddingBottom === `${FOOT_ROOM}px`) {
    page.removeAttribute("style");
    page.classList.add("r-paddingBottom-1sc18lr");
  }
  const keys = box.firstElementChild!.lastElementChild as HTMLElement;
  if (keys.childElementCount === 0) return;
  expect(keys.firstElementChild!.outerHTML.split(">")[0]).toBe('<div class="css-view-g5y9jx r-pointerEvents-12vffkv"');
  keys.firstElementChild!.replaceWith(...keys.firstElementChild!.childNodes);
}

beforeEach(() => {
  mockRoom = 0;
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  jest.useRealTimers();
});

describe.each(["phone", "computer"] as const)("on a %s", (width) => {
  test.each<[string, typeof note | null, ReturnType<typeof device>, { asks?: MeetingSummary; room?: number }]>([
    ["one to carry on", note, device(), { asks: summary() }],
    ["its summary being written", note, device(), { asks: summary({ pending: true }) }],
    ["its next part on its way", note, device([over("finalizing", { id: ID })]), {}],
    ["its next part not saved", note, device([over("failed", { id: ID })]), {}],
    ["recording into it", note, device([part]), { asks: summary() }],
    ["recording into it, while typing", note, device([part]), { asks: summary(), room: 300 }],
    ["another meeting recording", note, device([record({ state: "recording", id: "mtg_4444444444444444444" })]), {}],
    ["one they may only read", { ...note, canEdit: false }, device(), { asks: summary() }],
    ["the same path in another workspace", { ...note, contextSlug: "yard" }, device([part]), {}],
    ["any other note", { ...note, markdown: "# Paint" }, device(), { asks: summary({ isMeeting: false }) }],
    ["no note", null, device(), {}],
  ])("%s", async (_name, of, on, { asks, room = 0 }) => {
    mockRoom = room;
    const read = async (frame: typeof Old) => {
      const { box } = await draw({ ...SCREENS[0]!, draw: (wide) => page(frame, wide, of, asks) }, { name: "", device: on, says: [] }, width);
      if (frame !== Old) asToday(box);
      return lines([box]);
    };
    expect(await read(MeetingNoteFrame)).toEqual(await read(Old));
  });
});

/** A note with Resume pressed and refused; `reopen` draws it again, on another note or with its properties opened. */
async function refusedOn(frame: typeof Old, answer: () => Promise<string | null>) {
  let show: (of: typeof note, facts: boolean) => void = () => {};
  const Host = () => {
    const [[of, facts], set] = useState<[typeof note, boolean]>([note, true]);
    show = (next, line) => act(() => set([next, line]));
    return h(frame, { note: of, wide: true, children: h(PropertyChips, { key: String(facts), path: of.path, text: of.markdown, now: NOW, touch: false, revealed: true, offers: true, rows: [], addAsked: 0, source: undefined, edit: undefined } as never) });
  };
  const { box } = await draw({ ...SCREENS[0]!, draw: () => h(Host) }, { name: "", device: device(), press: [], says: [] }, "computer");
  // After the drawing, which puts its own answers in.
  const asked = jest.fn(answer);
  Object.assign(meetings, { continueMeeting: asked });
  await act(async () => box.querySelector<HTMLElement>('[data-testid="meeting-resume"]')!.click());
  expect(asked).toHaveBeenCalledTimes(1);
  return { said: () => box.querySelector('[data-testid="meeting-resume-failed"]')?.textContent ?? null, show: (of: typeof note, facts = true) => show(of, facts) };
}

test.each<[string, typeof Old]>([["today's", Old], ["the new", MeetingNoteFrame]])("%s says a refusal of its own note, and still says it when the line is drawn again", async (_name, frame) => {
  const at = await refusedOn(frame, () => Promise.reject(new Error("no microphone")));
  expect(at.said()).toContain("Couldn't start recording.");
  at.show(note, false);
  expect(at.said()).toContain("Couldn't start recording.");
  at.show({ ...note, path: "meetings/Another.md" });
  expect(at.said()).toBeNull();
});

test("one discarded as it opened: today's says the microphone, the new one nothing", async () => {
  expect((await refusedOn(Old, () => Promise.resolve(null))).said()).toContain("Couldn't start recording.");
  close();
  expect((await refusedOn(MeetingNoteFrame, () => Promise.resolve(null))).said()).toBeNull();
});

test("a refusal is not said of the note at the same path in another workspace", async () => {
  const at = await refusedOn(MeetingNoteFrame, () => Promise.reject(new Error("no microphone")));
  at.show({ ...note, contextSlug: "yard" });
  expect(at.said()).toBeNull();
});

test("the refusal goes once it records", async () => {
  const at = await refusedOn(MeetingNoteFrame, () => Promise.reject(new Error("no microphone")));
  expect(at.said()).not.toBeNull();
  act(() => void meetings.set(device([part])));
  expect(at.said()).toBeNull();
});

test("Redo summary asks the gateway for what was typed, and says how it went", async () => {
  const redo = jest.fn();
  for (const Redo of [OldRedo, RedoSummary]) {
    const { box } = await draw({ ...SCREENS[0]!, draw: () => h(Redo, { summary: summary({ message: "Couldn't write it.", redo }) }) }, { name: "", device: device(), says: [] }, "computer");
    expect(box.textContent).toBe("Redo summaryCouldn't write it.");
    await act(async () => {
      box.querySelector<HTMLElement>('[data-testid="browse-redo"]')!.click();
      jest.advanceTimersByTime(1);
    });
    await act(async () => document.body.querySelector<HTMLElement>('[data-testid="browse-redo-go"]')!.click());
  }
  expect(redo.mock.calls).toEqual([[""], [""]]);
});
