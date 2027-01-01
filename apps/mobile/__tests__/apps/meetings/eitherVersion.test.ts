/**
 * @jest-environment jsdom
 */

/**
 * Every place Meetings is drawn has today's version without the switch and the rebuilt one with it, never both, and a
 * change of version never takes the note's editor from somebody writing in it (SUPA-543).
 *
 * Sabotage: answer `now` always from `useHeldWhileWriting` and the "keeps" tests fail; return both sheets from `useEitherMeetingFlow`
 * and "starting a meeting" fails.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FLAG = "meetings.rebuilt-pages";
let mockFlags: readonly string[] | undefined = [];
const mockTell = new Set<() => void>();
jest.mock("convex/react", () => ({
  ...(jest.requireActual("convex/react") as object),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useConvex: () => mockClient,
}));
const mockClient = { watchQuery: () => ({ localQueryResult: () => mockFlags, onUpdate: (tell: () => void) => (mockTell.add(tell), () => void mockTell.delete(tell)) }) };

// Declared, so it is there for the mocks, which run before anything here.
function mockStub(version: string, name: string) {
  return { [name]: ({ children }: { children?: unknown }) => (require("react") as typeof import("react")).createElement("b", { "data-version": version }, version, children as never) };
}
jest.mock("../../../features/meetings/page/MeetingPage", () => mockStub("today", "MeetingPage"));
jest.mock("../../../features/meetings/table/MeetingsTable", () => mockStub("today", "MeetingsTable"));
jest.mock("../../../features/meetings/MeetingsListScreen", () => mockStub("today", "MeetingsListScreen"));
jest.mock("../../../features/console/aside/MeetingsTab", () => mockStub("today", "MeetingsTab"));
jest.mock("../../../features/meetings/page/MeetingNoteFrame", () => mockStub("today", "MeetingNoteFrame"));
jest.mock("../../../features/console/panes/browsePane/RedoSummary", () => mockStub("today", "RedoSummary"));
jest.mock("../../../features/meetings/components/NextUpCard", () => ({ ...mockStub("today", "NextUpCard"), useNextUpCard: () => ({ id: "a" }) }));
jest.mock("../../../features/meetings/host/MeetingPage", () => mockStub("rebuilt", "MeetingPage"));
jest.mock("../../../features/meetings/host/MeetingsTable", () => mockStub("rebuilt", "MeetingsTable"));
jest.mock("../../../features/meetings/host/MeetingsListScreen", () => mockStub("rebuilt", "MeetingsListScreen"));
jest.mock("../../../features/meetings/host/MeetingsTab", () => mockStub("rebuilt", "MeetingsTab"));
jest.mock("../../../features/meetings/host/MeetingNoteFrame", () => mockStub("rebuilt", "MeetingNoteFrame"));
jest.mock("../../../features/meetings/host/RedoSummary", () => mockStub("rebuilt", "RedoSummary"));
jest.mock("../../../features/meetings/host/MeetingsPanel", () => mockStub("rebuilt", "MeetingsPanel"));
jest.mock("../../../features/meetings/host/NextUp", () => mockStub("rebuilt", "NextUp"));
const mockPressed: string[] = [];
/** Whether today's has a question up. */
let mockAsking = false;
function mockFlow(version: string) { return {
  startMeetingFlow: () => void mockPressed.push(`${version} start`),
  joinMeetingFlow: ({ id }: { id: string }) => void mockPressed.push(`${version} join ${id}`),
  sheet: version === "today" && !mockAsking ? null : (require("react") as typeof import("react")).createElement("b", { "data-version": version }),
}; }
jest.mock("../../../features/meetings/useMeetingFlow", () => ({ useMeetingFlow: () => mockFlow("today") }));
jest.mock("../../../features/meetings/host/useMeetingFlow", () => ({ useMeetingFlow: () => mockFlow("rebuilt") }));
let mockViews: { meetingViews: object } | null = null;
let mockLoad: () => Promise<void> = async () => {};
jest.mock("../../../features/console/files/workspaceViewsNow", () => ({ workspaceViewsNow: () => mockViews }));
jest.mock("../../../features/console/files/prefetchWorkspaceViews", () => ({ loadWorkspaceViews: () => mockLoad() }));

import { FLAGS } from "@context/shared/src/flags.cjs";
import { act, createElement as h, type ComponentType, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { AsideStrip } from "../../../features/console/aside/AsideStrip";
import { MeetingsTab } from "../../../features/console/aside/MeetingsTabEntry";
import { NoteBarExtra } from "../../../features/console/panes/browsePane/NoteBarExtra";
import { MeetingNoteFrame } from "../../../features/meetings/EitherNoteFrame";
import { MeetingPage, MeetingsListScreen, MeetingsTable } from "../../../features/meetings/MeetingViewsEntry";
import { useEitherMeetingFlow } from "../../../features/meetings/rebuiltViews";
import type { MeetingFlow } from "../../../features/meetings/useMeetingFlow";

let gone = () => {};
function draw(page: ReactElement) {
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  act(() => root.render(page));
  gone = () => (act(() => root.unmount()), box.remove());
  return {
    box,
    versions: () => [...box.querySelectorAll("[data-version]")].map((each) => each.getAttribute("data-version")),
    again: (next: ReactElement) => act(() => root.render(next)),
  };
}
const answer = (flags: readonly string[]) => act(() => {
  mockFlags = flags;
  for (const tell of mockTell) tell();
});

afterEach(() => {
  gone();
  gone = () => {};
  mockFlags = [];
  mockPressed.length = 0;
  mockAsking = false;
  mockViews = null;
  mockLoad = async () => {};
  delete process.env.EXPO_PUBLIC_CODE_SPLIT;
});

const frame = (path: string | null, child: ReactElement = h("i")) => h(MeetingNoteFrame, { note: path === null ? null : { path, contextSlug: "harbor", markdown: "", canEdit: true }, wide: true, children: child });
const PLACES: Record<string, () => ReactElement> = {
  "a meeting": () => h(MeetingPage as ComponentType),
  "every meeting": () => h(MeetingsTable as ComponentType),
  "the phone's page": () => h(MeetingsListScreen as ComponentType),
  "the side panel": () => h(MeetingsTab as ComponentType),
  "a meeting's note": () => frame("a.md"),
  "Redo summary": () => h(NoteBarExtra, { path: "a.md", files: { canEdit: true, editor: { draft: "" } } as never, summary: { isMeeting: true, pending: false, message: null, redo: () => {} } }),
  "the next meeting's card": () => h(AsideStrip, { tabs: ["meetings"], showing: "meetings", recording: false, onUnfold: () => {}, onJoin: () => {} }),
};

test.each(Object.entries(PLACES))("%s: today's without the switch, the rebuilt one with it", (_name, page) => {
  expect(draw(page()).versions()).toEqual(["today"]);
  gone();
  mockFlags = [FLAG];
  expect(draw(page()).versions()).toEqual(["rebuilt"]);
});

test("on for everyone until today's pages go", () => {
  expect(FLAGS[FLAG]).toMatchObject({ defaultOn: true });
});

test("before the answer, signed out or offline: the rebuilt pages", () => {
  mockFlags = undefined;
  for (const page of Object.values(PLACES)) {
    expect(draw(page()).versions()).toEqual(["rebuilt"]);
    gone();
  }
});

describe("the note's frame, when the switch arrives late", () => {
  const field = h("textarea");
  test("keeps the editor somebody is writing in, even as the note takes its title's name", () => {
    const page = draw(frame("a.md", field));
    const typed = page.box.querySelector("textarea")!;
    typed.focus();
    answer([FLAG]);
    page.again(frame("a name.md", field));
    page.again(frame("a name.md", field));
    expect(page.box.querySelector("textarea")).toBe(typed);
    expect(page.versions()).toEqual(["today"]);
  });
  test.each<[string, (child: ReactElement) => ReactElement]>([
    ["what is open where a note would be, such as a mail", (child) => frame(null, child)],
    ["a running meeting's page", (child) => h(MeetingPage as unknown as ComponentType<{ children: ReactElement }>, null as never, child)],
  ])("keeps %s while somebody writes in it", (_name, page) => {
    const open = draw(page(field));
    const typed = open.box.querySelector("textarea")!;
    typed.focus();
    answer([FLAG]);
    open.again(page(field));
    expect(open.box.querySelector("textarea")).toBe(typed);
    typed.blur();
    open.again(page(field));
    expect(open.versions()).toEqual(["rebuilt"]);
  });
  test("leaves the phone's page as it opened, since a question it has up would go with it", () => {
    const list = () => h(MeetingsListScreen as ComponentType);
    const open = draw(list());
    answer([FLAG]);
    open.again(list());
    expect(open.versions()).toEqual(["today"]);
    gone();
    expect(draw(list()).versions()).toEqual(["rebuilt"]);
  });
  test("is the rebuilt one from the next note", () => {
    const page = draw(frame("a.md", field));
    answer([FLAG]);
    expect(page.versions()).toEqual(["today"]);
    page.again(frame("b.md", field));
    expect(page.versions()).toEqual(["rebuilt"]);
    const kept = page.box.querySelector("textarea");
    page.again(frame("c.md", field));
    expect(page.box.querySelector("textarea")).toBe(kept);
  });
});

describe("starting a meeting", () => {
  let flow: MeetingFlow;
  const Page = () => (flow = useEitherMeetingFlow({ contexts: [] })).sheet;
  const press = () => {
    flow.startMeetingFlow();
    flow.joinMeetingFlow({ id: "a" } as never);
    return mockPressed.splice(0);
  };
  test("a question that is up is answered before the version changes", () => {
    mockAsking = true;
    const page = draw(h(Page));
    answer([FLAG]);
    expect([press(), page.versions()]).toEqual([["today start", "today join a"], ["today"]]);
    mockAsking = false;
    page.again(h(Page));
    expect([press(), page.versions()]).toEqual([["rebuilt start", "rebuilt join a"], ["rebuilt"]]);
  });
  test("one version has the press and the question", () => {
    const page = draw(h(Page));
    const { startMeetingFlow } = flow;
    expect([press(), page.versions()]).toEqual([["today start", "today join a"], []]);
    answer([FLAG]);
    expect([press(), page.versions()]).toEqual([["rebuilt start", "rebuilt join a"], ["rebuilt"]]);
    // A press held from before the switch goes to the version that is up.
    startMeetingFlow();
    expect(mockPressed.splice(0)).toEqual(["rebuilt start"]);
    answer([]);
    expect(press()).toEqual(["today start", "today join a"]);
  });
  test("today's answers until the rebuilt one has been downloaded, and for good if it never is", async () => {
    process.env.EXPO_PUBLIC_CODE_SPLIT = "1";
    mockFlags = [FLAG];
    mockLoad = () => Promise.reject(new Error("offline"));
    const page = draw(h(Page));
    await act(async () => {});
    expect([press(), page.versions()]).toEqual([["today start", "today join a"], []]);
    gone();
    let arrive = () => {};
    mockLoad = () => new Promise((done) => (arrive = done));
    const next = draw(h(Page));
    expect(next.versions()).toEqual([]);
    mockViews = { meetingViews: jest.requireActual<object>("../../../features/meetings/eitherViews") };
    await act(async () => arrive());
    expect([press(), next.versions()]).toEqual([["rebuilt start", "rebuilt join a"], ["rebuilt"]]);
  });
});
