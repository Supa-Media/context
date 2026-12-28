/**
 * @jest-environment jsdom
 */

/**
 * The meeting's row at the foot of the note it became
 * (`meetings/page/MeetingNoteFrame.tsx`): "where is the resume state" (Dev,
 * 2026-12-27).
 *
 * SABOTAGE, each applied, run and reverted: remounting the children when the
 * row arrives fails "the editor is never mounted again"; ignoring `canEdit`
 * fails "somebody who may only read"; matching the live meeting on its path
 * alone fails "the same path in another workspace"; dropping `useHoldsPlace`, or
 * calling it before `useKeysKeepPlace`, fails "the keyboard's place".
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { seedSession } from "../features/meetings/session";
import { emptyAck } from "../features/meetings/record";
import { renderMeetingNote } from "@context/meetings/note";

let mockSnapshot: Record<string, unknown> = {};
let mockAnswer: string | null = "m2";
const mockCalls: { name: string; args: unknown[] }[] = [];
jest.mock("../features/meetings/useMeetings", () => ({ useMeetingsSnapshot: () => mockSnapshot, useTick: () => 0 }));
jest.mock("../features/meetings/controller", () => ({
  ...(jest.requireActual("../features/meetings/controller") as object),
  meetings: new Proxy({}, { get: (_t, name: string) => (...args: unknown[]) => (mockCalls.push({ name, args }), Promise.resolve(mockAnswer)) }),
}));
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => (require("react") as typeof import("react")).useEffect(effect, [effect]),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MeetingNoteFrame, type FramedNote } from "../features/meetings/page/MeetingNoteFrame";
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
    act(() => root.render(createElement("div", null, createElement(Watch), createElement(MeetingNoteFrame, { note: next, wide: true, summary: summary as never, children: createElement(Editor) }))));
  render();
  const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return { find, render, press: (id: string) => act(async () => find(id)!.click()) };
}

describe("under an ended meeting's note", () => {
  test("how long it ran, and Resume, which records into the same note", async () => {
    const at = frame();
    expect(at.find("meeting-ended-clock")!.textContent).toContain("32:00");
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

  test("while its summary is written, the row says that", () => {
    const at = frame();
    at.render(NOTE, { isMeeting: true, pending: true, redo: () => {} });
    expect(at.find("meeting-ended-foot")!.textContent).toContain("Writing the summary");
  });
});

describe("picked back up", () => {
  test("the row is the recording's, the pill stands down, and the editor is never mounted again", () => {
    const at = frame();
    expect(shown).toBe(false);
    mockSnapshot = { ...mockSnapshot, live: live() };
    at.render();
    expect(at.find("meeting-foot")).not.toBeNull();
    expect(at.find("meeting-clock")!.textContent).toContain("32:00");
    expect(at.find("meeting-ended-foot")).toBeNull();
    expect(shown).toBe(true);
    mockSnapshot = { ...mockSnapshot, live: null };
    at.render();
    expect(shown).toBe(false);
    expect(editorMounts).toBe(1);
  });

  test("the same path in another workspace is another note", () => {
    mockSnapshot = { ...mockSnapshot, live: live("acme") };
    const at = frame();
    expect([at.find("meeting-foot"), at.find("meeting-ended-foot"), shown]).toEqual([null, null, false]);
  });
});

test("nothing under any other note, or for somebody who may only read", () => {
  const at = frame({ ...NOTE, markdown: "# Groceries\n" });
  expect(at.find("meeting-ended-foot")).toBeNull();
  at.render({ ...NOTE, canEdit: false });
  expect(at.find("meeting-ended-foot")).toBeNull();
  at.render(null);
  expect(at.find("meeting-ended-foot")).toBeNull();
  at.render(NOTE);
  expect([at.find("meeting-ended-foot") !== null, editorMounts]).toEqual([true, 1]);
});

test("the keyboard's place when it starts recording: on Pause from its own Resume, on the note from anybody else's", () => {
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
  start();
  expect(document.activeElement).toBe(at.find("meeting-pause"));
});
