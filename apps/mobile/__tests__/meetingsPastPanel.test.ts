/**
 * @jest-environment jsdom
 */
/**
 * The Meetings panel's Today and Past lists (owner, 2026-11-19: "meetings side
 * panel looks ugly ... less text, also it should show past meetings with a
 * button to open up where the note lives").
 *
 *  - Past lists meeting notes from the server, wherever they were filed, not
 *    only this device's recordings, and each opens its own note.
 *  - A recording whose note the server lists is one row, not two.
 *  - Today's rows say Join, not a sentence, and the panel has no paragraph
 *    over its lists.
 *  - Where the panel lies over the page, opening a row takes it away
 *    (`uncover` doing nothing fails "gives way").
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";

let mockRecords: unknown[] = [];
let mockPast: unknown[] | null = null;

jest.mock("../features/meetings/useMeetings", () => ({
  useMeetingsSnapshot: () => ({
    live: null,
    records: mockRecords,
    canContinue: false,
    ending: null,
    audio: {},
    offline: false,
  }),
  useTick: () => 0,
}));

jest.mock("../features/meetings/usePastMeetings", () => ({
  usePastMeetings: () => mockPast,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { FrameContext, useFrame, type FrameApi } from "../features/app/appFrame/context";
import { MeetingsTab } from "../features/console/aside/MeetingsTab";
import { AsidePanel } from "../features/console/aside/AsidePanel";
import { forgetAsideChoice } from "../features/console/aside/asideChoice";
import { NO_MEETING } from "../features/console/aside/tabs";
import { clearScheduledMeetings, setScheduledMeetings } from "../features/meetings/scheduled";
import { meetingsFromNotes, newestMeetings, pastWhenLabel } from "../features/meetings/pastMeetings";
import { rebuiltMeetings } from "../features/meetings/rebuilt";

// Today's pages, which this file is about until they are deleted (SUPA-543); the rebuilt ones have their own tests.
rebuiltMeetings.forced = false;

const NORA = { id: "ws_nora", slug: "nora" };

const roots: (() => void)[] = [];
afterEach(() => {
  forgetAsideChoice();
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  mockRecords = [];
  mockPast = null;
  clearScheduledMeetings();
});

function mount(onOpenNote: (href: string, path: string) => void, onJoin: ((m: unknown) => void) | null = null, resume: { path: string; slug: string | null; onResume: () => void } | null = null) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() =>
    root.render(
      createElement(AsidePanel, {
        started: null,
        onOpenNote,
        onJoin: onJoin as never,
        pastFrom: [NORA],
        resume,
      }),
    ),
  );
  const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return {
    find,
    text: () => container.textContent ?? "",
    press(id: string) {
      const node = find(id);
      if (node === null) throw new Error(`no ${id}`);
      act(() => {
        node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    },
  };
}

const NOTE_PATH = "areas/ministry/harbor-choir/2026-10-12-ivy-nora-380xy9bq.md";

function pastNote() {
  return meetingsFromNotes(
    [
      {
        path: NOTE_PATH,
        properties: { type: "meeting", started: "2026-10-12T19:59:55.927Z", duration: "59m" },
        heading: "Ivy / Nora",
        lede: null,
      },
    ],
    NORA,
  );
}

describe("recognising a meeting note", () => {
  test("by its front matter, in any folder, with its title, length and folder", () => {
    const [meeting] = pastNote();
    expect(meeting).toMatchObject({
      path: NOTE_PATH,
      title: "Ivy / Nora",
      duration: "59m",
      folder: "harbor-choir",
      slug: "nora",
    });
  });

  test("with the meeting it is of, where the note says", () => {
    const of = (properties: object) => meetingsFromNotes([{ path: "meetings/a.md", properties: { type: "meeting", ...properties }, heading: "A", lede: null }], NORA)[0]!;
    expect(of({ "meeting-id": "mtg_1" }).meetingId).toBe("mtg_1");
    expect(of({})).not.toHaveProperty("meetingId");
  });

  test("by a dated name in a meetings folder, and never by a date alone", () => {
    const found = meetingsFromNotes(
      [
        { path: "areas/life/meetings/2026-09-25-lk-nora.md", properties: {}, heading: "LK / Nora", lede: null },
        { path: "projects/plan/2026-09-25-roadmap.md", properties: {}, heading: "Roadmap", lede: null },
        { path: "projects/plan/notes.md", properties: { type: "project" }, heading: "Notes", lede: null },
      ],
      NORA,
    );
    expect(found.map((m) => m.title)).toEqual(["LK / Nora"]);
  });

  test("newest first, and never one that has not started", () => {
    const at = (when: string, path: string) => ({ ...pastNote()[0], when, path });
    const now = Date.parse("2026-11-19T12:00:00Z");
    const list = newestMeetings(
      [at("2026-10-01T10:00:00Z", "a.md"), at("2026-11-30T10:00:00Z", "future.md"), at("2026-11-18", "b.md")],
      now,
      10,
    );
    expect(list.map((m) => m.path)).toEqual(["b.md", "a.md"]);
  });

  test("the when-column says Yesterday, a weekday, then a date", () => {
    const now = new Date(2026, 10, 19, 9, 0).getTime();
    expect(pastWhenLabel("2026-11-18", now)).toBe("Yesterday");
    expect(pastWhenLabel(new Date(2026, 10, 16, 15, 0).toISOString(), now)).toBe("Mon");
    expect(pastWhenLabel("2026-10-12", now)).toBe("Oct 12");
  });
});

describe("the panel", () => {
  test("lists past meeting notes from the server, and each opens its note", () => {
    mockPast = pastNote();
    const opened: [string, string][] = [];
    const panel = mount((href, path) => opened.push([href, path]));
    expect(panel.find("aside-past")).not.toBeNull();
    expect(panel.text()).toContain("Ivy / Nora");
    // One line: what the second line used to say is in the row's name.
    expect(panel.text()).not.toContain("harbor-choir");
    expect(panel.find(`aside-past-note-${NOTE_PATH}`)?.getAttribute("aria-label")).toContain("59m · harbor-choir");
    // The open-note mark waits for hover; the row itself opens the note.
    expect(panel.find(`aside-past-open-${NOTE_PATH}`)).toBeNull();
    panel.press(`aside-past-note-${NOTE_PATH}`);
    expect(opened).toEqual([[`/console/@nora?note=${encodeURIComponent(NOTE_PATH)}`, NOTE_PATH]]);
    // No paragraph over the lists.
    expect(panel.find("aside-no-meeting")).toBeNull();
  });

  // SABOTAGE: putting the key on the newest row, whichever that is, fails this.
  test("Resume is on the row of the meeting it carries on, and only there", () => {
    const newer = { ...pastNote()[0]!, path: "meetings/newer.md", title: "Newer", when: "2026-10-14T10:00:00Z" };
    mockPast = [newer, pastNote()[0]!];
    let resumed = 0;
    const onResume = () => void (resumed += 1);
    const panel = mount(() => {}, null, { path: NOTE_PATH, slug: "@nora", onResume });
    expect(panel.find("meetings-resume")!.getAttribute("aria-label")).toBe("Resume Ivy / Nora");
    panel.press("meetings-resume");
    expect(resumed).toBe(1);
    expect(mount(() => {}, null, { path: NOTE_PATH, slug: "acme", onResume }).find("meetings-resume")).toBeNull();
    expect(mount(() => {}).find("meetings-resume")).toBeNull();
  });

  test("a recording whose note the server lists is one row, not two", () => {
    mockPast = pastNote();
    mockRecords = [
      {
        session: {
          id: "m0",
          title: "Ivy / Nora",
          state: "complete",
          startedAt: "2026-10-12T19:59:55.927Z",
          recordedMs: 3_540_000,
          attendees: [],
          source: { kind: "in-person" },
          notes: "",
          transcript: [],
          notePath: NOTE_PATH,
          enhanced: null,
          log: [],
        },
        runningSince: null,
        destination: { kind: "personalInbox", contextSlug: "nora", folder: "0-inbox/meetings" },
      },
    ];
    const panel = mount(() => {});
    expect(panel.text().split("Ivy / Nora").length - 1).toBe(1);
    expect(panel.find("aside-meeting-row-m0")).not.toBeNull();
  });

  test("the meeting next up has the one button, and it joins", () => {
    const start = Date.now() + 30 * 60_000;
    setScheduledMeetings({
      status: "ready",
      reconnect: [],
      meetings: [
        {
          id: "e1",
          title: "1:1 with Michael",
          startsAt: new Date(start).toISOString(),
          endsAt: new Date(start + 30 * 60_000).toISOString(),
          attendees: [{ name: "a" }, { name: "b" }],
          conferenceUrl: "https://meet.google.com/abc-defg-hij",
        } as never,
      ],
    });
    mockPast = [];
    const joined: unknown[] = [];
    const panel = mount(() => {}, (m) => joined.push(m));
    expect(panel.find("scheduled-join-e1")?.textContent).toBe("Join and take notes");
    panel.press("scheduled-join-e1");
    expect(joined).toHaveLength(1);
  });

  test("the first three of today's, and the rest behind one press", () => {
    const at = (i: number) => new Date(Date.now() + (i + 1) * 600_000).toISOString();
    setScheduledMeetings({ status: "ready", reconnect: [], meetings: [0, 1, 2, 3, 4].map((i) => ({ id: `e${i}`, title: `Call ${i}`, startsAt: at(i), endsAt: at(i + 1), attendees: [] }) as never) });
    mockPast = [];
    const panel = mount(() => {}, () => {});
    expect([panel.find("scheduled-e2") !== null, panel.find("scheduled-e3")]).toEqual([true, null]);
    expect(panel.find("aside-today-more")!.textContent).toBe("2 more today");
    panel.press("aside-today-more");
    expect([panel.find("scheduled-e4") !== null, panel.find("aside-today-more")]).toEqual([true, null]);
  });

  test("with nothing at all it says so in one short line", () => {
    mockPast = [];
    const panel = mount(() => {});
    expect(panel.find("aside-no-meeting")?.textContent).toBe(NO_MEETING);
  });
});

test("a panel lying over the page gives way to what is opened from it, and one beside it stays", () => {
  mockPast = pastNote();
  for (const [aside, times] of [["overlay", 1], ["column", 0]] as const) {
    let closed = 0;
    const opened: string[] = [];
    const Framed = () => {
      const frame = useFrame();
      const value = { ...frame, regions: { ...frame.regions, aside }, closeOverlays: () => (closed++, true) } as FrameApi;
      return createElement(FrameContext.Provider, { value }, createElement(MeetingsTab, { onOpenNote: (_href, path) => void opened.push(path), pastFrom: [NORA], onNewMeeting: () => void opened.push("new") }));
    };
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    roots.push(() => act(() => root.unmount()));
    act(() => root.render(createElement(Framed)));
    act(() => container.querySelector<HTMLElement>(`[data-testid="aside-past-note-${NOTE_PATH}"]`)!.click());
    act(() => container.querySelector<HTMLElement>('[data-testid="meetings-new"]')!.click());
    expect([opened, closed]).toEqual([[NOTE_PATH, "new"], times * 2]);
  }
});
