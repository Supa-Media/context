/** @jest-environment jsdom */
/**
 * When a person last caught up with each workspace, and when each last had news (`useActivitySeen`): the dot in the
 * switcher and the unread line. Nothing may read as new before the marks are known, or when they never come.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Id } from "@context/convex/_generated/dataModel";
import type { ActivityView } from "../features/console/activity/activity";
import { AccessRefusal } from "../features/access/objectAccess";
import { useActivity } from "../features/console/activity/useActivity";
import { useActivitySeen } from "../features/console/activity/useActivitySeen";
import { consoleContextsFrom } from "../features/console/liveConsole/derive";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = Date.parse("2027-01-02T08:00:00.000Z");
const LINES = [{ at: new Date(AT).toISOString(), kind: "added", paths: ["1-projects/a.md"], n: 1, by: "@ann", via: null, note: null }];
let mockNews: unknown;
let mockPending = false;
let mockMine = "mine";
const mockRun = jest.fn(async (_op: string, _args?: unknown): Promise<unknown> => ({ seenAt: AT }));
const mockList = jest.fn(async (): Promise<unknown[]> => LINES);
jest.mock("convex/react", () => ({
  ...jest.requireActual<typeof import("convex/react")>("convex/react"),
  useAction: () => mockList,
}));
jest.mock("../features/access/useObjectAccess", () => ({
  useObjectAccess: () => ({ rows: mockNews, pending: mockPending, run: mockRun }),
}));

let view: ActivityView;
let dots: boolean[];
function Probe({ tick }: { tick: number }) {
  const marks = useActivitySeen(mockMine);
  view = useActivity("ws_a" as Id<"workspaces">, "@me", marks);
  const rows = ["ws_a", "ws_b"].map((workspaceId) => ({ workspaceId, slug: workspaceId, displayName: workspaceId, kind: "shared", role: "member" }));
  dots = consoleContextsFrom(rows as never, {}, marks).map((context) => context.hasNewActivity === true);
  return createElement("i", null, tick);
}
let root: Root;
let ticks = 0;
const draw = async () => await act(async () => root.render(createElement(Probe, { tick: ++ticks })));

beforeEach(() => {
  jest.clearAllMocks();
  mockNews = undefined;
  mockPending = false;
  mockMine = "mine";
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

/** What each workspace says: its newest line, and when this person caught up there. */
const news = (a: [number | null, number | null], b: [number | null, number | null] = [null, AT - 50]) => [
  { workspaceId: "ws_a", at: a[0], seenAt: a[1] },
  { workspaceId: "ws_b", at: b[0], seenAt: b[1] },
];

test("a line newer than the mark is new, and the other workspace has its own mark", async () => {
  mockNews = news([AT, AT - 10], [AT - 60, AT - 50]);
  await draw();
  expect(view).toMatchObject({ unseen: 1, seenAt: AT - 10, loaded: true });
  expect(dots).toEqual([true, false]);
  expect(mockRun).not.toHaveBeenCalled();
});

test("a workspace that gives no mark, or does not answer, has no dot", async () => {
  mockNews = [{ workspaceId: "ws_a", at: AT, seenAt: null }];
  await draw();
  expect(dots).toEqual([false, false]);
  expect(view.unseen).toBe(0);
});

test("nothing is new before the marks are known, and nothing is when they never come", async () => {
  mockPending = true;
  await draw();
  expect(view).toMatchObject({ unseen: 0, loaded: false });
  expect(view.unseenPaths.size).toBe(0);
  expect(dots).toEqual([false, false]);
  mockPending = false;
  await draw();
  expect(view).toMatchObject({ unseen: 0, loaded: true });
  expect(mockRun).not.toHaveBeenCalled();
  // They come late after all: what is new says so.
  mockNews = news([AT, AT - 50]);
  await draw();
  expect(view.unseen).toBe(1);
});

test("catching up names only the workspace and how long ago, and its dot goes out once the workspace has it", async () => {
  mockNews = news([AT, AT - 50], [AT, AT - 50]);
  await draw();
  expect(dots).toEqual([true, true]);
  await act(async () => view.markSeen());
  expect(mockRun).toHaveBeenCalledWith("mark_activity_seen", { workspaceId: "ws_a", agoMs: 0 });
  expect(view).toMatchObject({ unseen: 0, seenAt: AT });
  expect(dots).toEqual([false, true]);
  // News asked before the press landed does not light it again; a later line does.
  mockNews = news([AT, AT - 50], [AT, AT - 50]);
  await draw();
  expect(dots).toEqual([false, true]);
  mockNews = news([AT + 1, AT]);
  await draw();
  expect(dots).toEqual([true, false]);
});

test("a press lost between connections is sent when the news comes back, once, and a refusal is not", async () => {
  mockNews = news([AT, AT - 50]);
  await draw();
  const clock = jest.spyOn(Date, "now").mockReturnValue(AT);
  mockRun.mockRejectedValueOnce(new AccessRefusal("timeout"));
  await act(async () => view.markSeen());
  expect(mockRun).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(AT + 60_000);
  mockNews = news([AT, AT - 50]);
  await draw();
  expect(mockRun).toHaveBeenCalledTimes(2);
  expect(mockRun).toHaveBeenLastCalledWith("mark_activity_seen", { workspaceId: "ws_a", agoMs: 60_000 });
  clock.mockRestore();
  mockNews = news([AT + 9, AT]);
  await draw();
  mockRun.mockRejectedValueOnce(new AccessRefusal("forbidden"));
  await act(async () => view.markSeen());
  const calls = mockRun.mock.calls.length;
  mockNews = news([AT + 9, AT]);
  await draw();
  expect(mockRun).toHaveBeenCalledTimes(calls);
});

test("your own line dated ahead of the clock is caught up with once, not for ever", async () => {
  mockList.mockResolvedValueOnce([{ ...LINES[0], at: "2099-01-01T00:00:00.000Z", by: "@me" }]);
  mockNews = news([null, AT - 50]);
  let taken = AT;
  mockRun.mockImplementation(async () => ({ seenAt: (taken += 1) }));
  await draw();
  await draw();
  expect(mockRun).toHaveBeenCalledTimes(1);
});

test("an older press that fails late does not replace a newer one", async () => {
  mockNews = news([AT, AT - 50]);
  await draw();
  const clock = jest.spyOn(Date, "now").mockReturnValue(AT);
  let failFirst = () => {};
  mockRun.mockImplementationOnce(() => new Promise((_resolve, reject) => { failFirst = () => reject(new AccessRefusal("timeout")); }));
  await act(async () => view.markSeen());
  clock.mockReturnValue(AT + 10_000);
  mockRun.mockRejectedValueOnce(new AccessRefusal("not_served"));
  await act(async () => view.markSeen());
  await act(async () => failFirst());
  clock.mockReturnValue(AT + 20_000);
  mockNews = news([AT, AT - 50]);
  await draw();
  expect(mockRun).toHaveBeenLastCalledWith("mark_activity_seen", { workspaceId: "ws_a", agoMs: 10_000 });
  clock.mockRestore();
});

test("another device's later mark wins over this one's press", async () => {
  mockNews = news([AT + 5, AT - 50]);
  await draw();
  await act(async () => view.markSeen());
  expect(dots[0]).toBe(true);
  mockNews = news([AT + 5, AT + 6]);
  await draw();
  expect(dots[0]).toBe(false);
});

test("the next account starts with none of the last one's presses, answered or on their way", async () => {
  mockNews = news([AT, AT - 50], [AT, AT - 50]);
  await draw();
  await act(async () => view.markSeen());
  let answer = () => {};
  mockRun.mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve({ seenAt: AT }); }));
  await act(async () => view.markSeen());
  mockMine = "theirs";
  await draw();
  expect(dots).toEqual([true, true]);
  await act(async () => answer());
  expect(dots).toEqual([true, true]);
});
