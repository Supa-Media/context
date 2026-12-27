/**
 * @jest-environment jsdom
 */

/**
 * A meeting where a note would be: `?meeting=<id>` and `?meeting=all`
 * (`console/meetingPage/MeetingRouteContext.tsx`).
 *
 * SABOTAGE, each applied, run and reverted: dropping the `cold` guard fails
 * "opened cold"; never closing on a changed note fails "choosing a note";
 * returning `asked` on a phone fails "a phone"; `tabCloser` closing the note
 * every time fails "a tab's ×"; `showNote` always selecting fails "already open".
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { meetingWorkspaces, routeMeeting, showNote, tabCloser, useConsoleMeetingRoute, type MeetingRoute } from "../features/console/meetingPage/MeetingRouteContext";
import type { ConsoleRouter } from "../features/console/layout/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const undo: (() => void)[] = [];
afterEach(() => undo.splice(0).forEach((each) => each()));

type Given = { asked: string | null; addressed?: boolean; phone?: boolean; selectedPath?: string | null };

function route(first: Given) {
  const params: Record<string, unknown>[] = [];
  const replaced: string[] = [];
  const router = { setParams: (next: Record<string, unknown>) => void params.push(next), replace: (href: string) => void replaced.push(href) } as unknown as ConsoleRouter;
  let now!: Pick<MeetingRoute, "at" | "openMeeting" | "openAll" | "closeMeeting">;
  const Host = ({ asked, addressed = true, phone = false, selectedPath = null }: Given) => {
    now = useConsoleMeetingRoute(router, asked, { addressed, phone, selectedPath });
    return null;
  };
  const root = createRoot(document.createElement("div"));
  undo.push(() => act(() => root.unmount()));
  const render = (given: Given) => act(() => root.render(createElement(Host, given)));
  render(first);
  return { params, replaced, render, now: () => now };
}

test("opening a meeting closes whatever else was where a note goes", () => {
  const params: Record<string, unknown>[] = [];
  routeMeeting({ setParams: (next) => void params.push(next as Record<string, unknown>) }, null).openMeeting("m1");
  expect(params[0]).toEqual({ meeting: "m1", map: undefined, trash: undefined, settings: undefined, vault: undefined, mail: undefined, org: undefined });
  expect(Object.keys(params[0]!)).toContain("map");
});

test("a tab's × closes the meeting it is named for, and any other tab's closes its note", () => {
  const closed: string[] = [];
  const closeMeeting = () => void closed.push("the meeting");
  const closeTab = (path: string) => void closed.push(path);
  const over = tabCloser({ at: "m1", closeMeeting }, "a.md", closeTab);
  over("a.md");
  over("b.md");
  tabCloser({ at: null, closeMeeting }, "a.md", closeTab)("a.md");
  expect(closed).toEqual(["the meeting", "b.md", "a.md"]);
});

test("a note already open is not read again over what was just typed in it", () => {
  const read: string[] = [];
  const files = { selectedPath: "a.md", select: (path: string) => void read.push(path) };
  showNote(files, "a.md");
  showNote(files, "b.md");
  expect(read).toEqual(["b.md"]);
});

describe("on a computer", () => {
  test("choosing a note leaves the meeting", () => {
    const at = route({ asked: "m1", selectedPath: "a.md" });
    expect(at.now().at).toBe("m1");
    expect(at.params).toEqual([]);
    at.render({ asked: "m1", selectedPath: "b.md" });
    expect(at.params).toEqual([{ meeting: undefined }]);
  });

  test("a link opened cold stays on the meeting when the note behind it arrives", () => {
    const at = route({ asked: "m1", selectedPath: null });
    at.render({ asked: "m1", selectedPath: "index.md" });
    expect(at.params).toEqual([]);
    at.render({ asked: "m1", selectedPath: "b.md" });
    expect(at.params).toEqual([{ meeting: undefined }]);
  });
});

test("a phone goes to its own page for either address, and draws none here", () => {
  const one = route({ asked: "m1", phone: true });
  expect([one.now().at, one.replaced]).toEqual([null, ["/meetings/m1"]]);
  expect(route({ asked: "all", phone: true }).replaced).toEqual(["/meetings"]);
});

test("the homepage's visitor has no address, so theirs is kept in place", () => {
  const at = route({ asked: null, addressed: false });
  act(() => at.now().openMeeting("m1"));
  expect(at.now().at).toBe("m1");
  act(() => at.now().closeMeeting());
  expect([at.now().at, at.params]).toEqual([null, []]);
});

test("the table lists the person's own workspace and the one they are in, once each", () => {
  const own = { id: "w1", slug: "@nora", kind: "personal", role: "owner" };
  const shared = { id: "w2", slug: "@acme", kind: "shared", role: "editor" };
  const from = (selectedContextId: string, demo = false) => meetingWorkspaces({ demo, contexts: [shared, own], selectedContextId } as never);
  expect(from("w2")).toEqual([{ id: "w1", slug: "@nora" }, { id: "w2", slug: "@acme" }]);
  expect(from("w1")).toEqual([{ id: "w1", slug: "@nora" }]);
  expect(from("w1", true)).toBeNull();
});
