/**
 * @jest-environment jsdom
 */

/**
 * Carrying a meeting on from the note it became: Resume beside the facts under
 * its title, and the recorder over its foot (`meetings/host/MeetingNoteFrame.tsx`):
 * "where is the resume state" (Dev, 2026-12-27).
 *
 * SABOTAGE, each applied, run and reverted: remounting the children when the
 * recorder arrives fails "the editor is never mounted again"; ignoring `canEdit`
 * fails "somebody who may only read"; matching the live meeting on its path
 * alone fails "the same path in another workspace"; dropping `useHoldsPlace`, or
 * calling it before `useKeysKeepPlace`, fails "the keyboard's place"; dropping the
 * frame's own hand from Resume to Pause fails it too; dropping `carryOn` from the
 * opened properties, or from a note with no facts, fails "Resume stays"; dropping
 * the frame's `UNDER_BAR` fails "the editor is told".
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { seedSession } from "../features/meetings/session";
import { emptyAck } from "../features/meetings/record";
import { renderMeetingNote } from "@context/meetings/note";

let mockSnapshot: Record<string, unknown> = {};
let mockAnswer: string | null = "m2";
/** As the controller hands it out: one object until something changes, with the running meeting among the records. */
let mockSeen: { of: unknown; whole: unknown } | null = null;
const mockWhole = () => {
  const { live = null, records = [] } = mockSnapshot as { live?: unknown; records?: unknown[] };
  if (mockSeen?.of !== mockSnapshot) mockSeen = { of: mockSnapshot, whole: { status: "ready", audio: {}, callAudioNote: null, captureError: null, ...mockSnapshot, records: live === null || records.length > 0 ? records : [live] } };
  return mockSeen.whole;
};
const mockTold = new Set<() => void>();
const mockCalls: { name: string; args: unknown[] }[] = [];
jest.mock("../features/meetings/useMeetings", () => ({ useMeetingsSnapshot: () => mockSnapshot, useTick: () => 0 }));
jest.mock("../features/meetings/controller", () => ({
  ...(jest.requireActual("../features/meetings/controller") as object),
  meetings: new Proxy({}, {
    get: (_t, name: string) => {
      if (name === "getSnapshot") return mockWhole;
      if (name === "subscribe") return (told: () => void) => (mockTold.add(told), () => void mockTold.delete(told));
      if (name === "held") return 0;
      return (...args: unknown[]) => (mockCalls.push({ name, args }), mockAnswer === null ? Promise.reject(new Error("no")) : Promise.resolve(mockAnswer));
    },
  }),
}));
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => (require("react") as typeof import("react")).useEffect(effect, [effect]),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, Fragment, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { footRoom } from "../features/console/files/footRoom";
import { BAR_ROOM } from "../features/console/plugins/bundledEverywhere";
import { EditorView } from "@codemirror/view";
import { MeetingNoteFrame, type FramedNote } from "../features/meetings/host/MeetingNoteFrame";
import { PropertyChips } from "../features/console/files/noteEditor/chips/PropertyChips";
import { useMeetingShown } from "../features/meetings/shownMeeting";

const PATH = "meetings/pricing.md";
const session = {
  ...seedSession({ id: "mtg_0123456789abcdef", title: "Pricing sync", startedAt: "2026-12-27T15:02:00.000Z", source: { kind: "in-person" }, device: { platform: "web" } } as never),
  state: "complete" as const,
  endedAt: "2026-12-27T15:34:00.000Z",
  recordedMs: 1_920_000,
};
const NOTE: FramedNote = { path: PATH, markdown: renderMeetingNote(session as never), contextSlug: "@nora", canEdit: true };

const live = (slug = "nora") => ({
  session: { ...session, id: "m2", state: "recording", recordedMs: 0 },
  runningSince: null,
  acked: emptyAck(),
  destination: { kind: "personalInbox", contextSlug: slug, folder: "meetings" },
  continues: { path: PATH, meetingId: session.id, offsetMs: 1_920_000, part: 2 },
});

let editorMounts = 0;
let shown = false;
const Editor = () => (useEffect(() => void (editorMounts += 1), []), createElement("textarea"));
const Page = ({ note }: { note: FramedNote | null }) =>
  createElement(Fragment, null, createElement(PropertyChips, { path: note?.path ?? "a.md", text: note?.markdown ?? "", now: Date.parse("2026-12-27T18:00:00.000Z"), touch: false, revealed: true, offers: true, rows: [], addAsked: 0, source: undefined, edit: undefined } as never), createElement(Editor));
const Watch = () => ((shown = useMeetingShown()), null);

const undo: (() => void)[] = [];
beforeEach(() => {
  mockSnapshot = { live: null, records: [], canContinue: true, ending: null, capture: { audio: true } };
  mockAnswer = "m2";
  mockCalls.length = 0;
  editorMounts = 0;
});
afterEach(() => undo.splice(0).forEach((each) => each()));

function frame(note: FramedNote | null = NOTE) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  undo.push(() => (act(() => root.unmount()), container.remove()));
  const render = (next: FramedNote | null = note, summary?: unknown) =>
    act(() => {
      root.render(createElement("div", null, createElement(Watch), createElement(MeetingNoteFrame, { note: next, wide: true, summary: summary as never, children: createElement(Page, { note: next }) })));
      mockTold.forEach((told) => told());
    });
  render();
  const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return { find, render, press: (id: string) => act(async () => find(id)!.click()) };
}

describe("under an ended meeting's note", () => {
  test("how long it ran, and Resume, which records into the same note", async () => {
    const at = frame();
    expect(at.find("note-meeting-facts")!.textContent).toContain("32 min");
    await at.press("meeting-resume");
    expect(mockCalls).toHaveLength(1);
    expect(mockCalls[0]).toMatchObject({ name: "continueMeeting", args: [{ title: "Pricing sync", continues: { path: PATH, meetingId: session.id, offsetMs: 1_920_000, part: 2 } }] });
  });

  test("a recording that will not start says so", async () => {
    mockAnswer = null;
    const at = frame();
    await at.press("meeting-resume");
    expect(at.find("meeting-resume-failed")!.textContent).toContain("Couldn't start recording");
  });

  test("while its summary is written, that is said in its place", () => {
    const at = frame();
    at.render(NOTE, { isMeeting: true, pending: true, redo: () => {} });
    expect(at.find("meeting-writing")!.textContent).toBe("Writing the summary…");
    expect(at.find("meeting-resume")).toBeNull();
  });
});

test("a part just ended is said to be on its way in, and cannot be resumed yet", () => {
  const at = frame();
  const { session: running, ...rest } = live();
  mockSnapshot = { ...mockSnapshot, records: [{ ...rest, session: { ...running, state: "finalizing" } }] };
  at.render();
  expect([at.find("meeting-writing") !== null, at.find("meeting-resume"), at.find("meeting-foot")]).toEqual([true, null, null]);
});

describe("Resume stays", () => {
  test("while the note's properties are opened as rows", async () => {
    const at = frame();
    await at.press("note-properties");
    expect(at.find("note-properties")).toBeNull();
    expect(at.find("meeting-resume")).not.toBeNull();
  });

  test("on a note that never said when it started", () => {
    const at = frame({ ...NOTE, markdown: NOTE.markdown.replace(/^started:.*\n/m, "") });
    expect(at.find("note-meeting-facts")).toBeNull();
    expect(at.find("meeting-resume")).not.toBeNull();
  });
});

test("the editor is told how tall the bar over its foot is, and only while there is one", () => {
  const at = frame();
  const view = new EditorView({ parent: document.querySelector("textarea")!.parentElement!, extensions: footRoom() });
  undo.push(() => view.destroy());
  const margins = () => view.state.facet(EditorView.scrollMargins).map((said) => said(view)).find((said) => said !== null) ?? null;
  expect(margins()).toBeNull();
  mockSnapshot = { ...mockSnapshot, live: live() };
  at.render();
  expect(margins()).toEqual({ bottom: BAR_ROOM });
});

describe("picked back up", () => {
  test("the recorder is there, Resume goes, the pill stands down, and the editor is never mounted again", () => {
    const at = frame();
    expect(shown).toBe(false);
    mockSnapshot = { ...mockSnapshot, live: live() };
    at.render();
    expect(at.find("meeting-foot")).not.toBeNull();
    expect(at.find("meeting-clock")!.textContent).toContain("32:00");
    expect(at.find("meeting-resume")).toBeNull();
    expect(shown).toBe(true);
    mockSnapshot = { ...mockSnapshot, live: null };
    at.render();
    expect(shown).toBe(false);
    expect(editorMounts).toBe(1);
  });

  test("the same path in another workspace is another note", () => {
    mockSnapshot = { ...mockSnapshot, live: live("acme") };
    const at = frame();
    expect([at.find("meeting-foot"), at.find("meeting-resume"), shown]).toEqual([null, null, false]);
  });
});

test("nothing under any other note, or for somebody who may only read", () => {
  const at = frame({ ...NOTE, markdown: "# Groceries\n" });
  expect(at.find("meeting-resume")).toBeNull();
  at.render({ ...NOTE, canEdit: false });
  expect(at.find("meeting-resume")).toBeNull();
  at.render(null);
  expect(at.find("meeting-resume")).toBeNull();
  at.render(NOTE);
  expect([at.find("meeting-resume") !== null, editorMounts]).toEqual([true, 1]);
});

test("the keyboard's place when it starts recording: on Pause from its own Resume, on the note from anybody else's", async () => {
  const at = frame();
  const start = () => {
    const { session: running, ...rest } = live();
    mockSnapshot = { ...mockSnapshot, live: { session: running, ...rest }, records: [{ session: running, ...rest }] };
    at.render();
  };
  expect(document.activeElement).toBe(document.body);
  start();
  expect(document.activeElement!.contains(at.find("meeting-pause"))).toBe(true);
  expect(document.activeElement).not.toBe(document.body);
  mockSnapshot = { ...mockSnapshot, live: null, records: [] };
  at.render();
  at.find("meeting-resume")!.focus();
  await at.press("meeting-resume");
  start();
  expect(document.activeElement).toBe(at.find("meeting-pause"));
  // And End, whose own key goes with the recorder, leaves it on the note.
  at.find("meeting-end")!.focus();
  mockSnapshot = { ...mockSnapshot, live: null, records: [] };
  at.render();
  expect(document.activeElement).not.toBe(document.body);
});
