/**
 * @jest-environment jsdom
 */

/**
 * THE RIGHT PANEL'S CONTENTS, ON THE GLASS.
 *
 * `asideTabs.test.ts` proves the rules; `appFrameRender.test.ts` proves the
 * frame puts a panel where the density says. This is the part in between —
 * that the panel is wired to those rules rather than having its own opinion —
 * and the one claim that is only true of a rendered tree:
 *
 * **a meeting starting does not take the tab, and marks it instead.** The
 * whole trade rests on that mark, so it is asserted in both directions and in
 * the accessible name as well as on the glass. A dot a screen reader cannot
 * see is a dot that only exists for people who can look at the screen, and
 * missing a recording is the failure this is guarding against.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. `AsidePanel` computing its tab as `live ? "meetings" : showing` — the
 *     seize `tabs.ts` refuses, written as somebody helpful would write it.
 *     → **1 fails**: `a meeting does not move the tab out from under a
 *     question`.
 *
 *     I predicted the dot test would go too, and it does not: the dot reads
 *     `showing`, which the seize does not touch, so the mark stays correct
 *     while the *body* swaps underneath it. Worth recording, because it means
 *     the two are genuinely independent — the dot cannot stand in for the tab
 *     rule, and a version of this file with only the dot asserted would have
 *     shipped the seize.
 *  2. The dot's `accessibilityLabel` branch dropped, so the tab is named
 *     "Meetings" whether or not one is running.
 *     → **1 fails**: `the mark is in the name as well as beside it`.
 *  3. The list drawing nothing when there are no meetings.
 *     → **1 fails**: `an empty tab says what would put something in it`.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";


/*
  The Tex chat, as a spy. It polls a gateway and draws a conversation, and
  neither is what these tests are about. What they check is the props the
  panel hands it: that it is the one that now carries the approvals view.
*/
const mockTexProps: { workspaceId: string; endpoint: string; approvals?: unknown }[] = [];
jest.mock("../features/tex/chat/TexChatTab", () => ({
  TexChatTab: (props: { workspaceId: string; endpoint: string; approvals?: unknown }) => {
    mockTexProps.push(props);
    return null;
  },
}));

/** Focus is a navigator's to give; here a mounted page has it. */
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => (require("react") as typeof import("react")).useEffect(effect, [effect]),
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
}));

let mockFlags: string[] = [];
jest.mock("../features/flags/useFlag", () => {
  const on = (flag: string) => mockFlags.includes(flag);
  return { useFlagWhereConnected: on, useFlagOrDefaultWhereConnected: on, useFlagOnceKnown: on };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AsidePanel } from "../features/console/aside/AsidePanel";
import { forgetAsideChoice } from "../features/console/aside/asideChoice";
import { MeetingRouteProvider, type MeetingRoute } from "../features/console/meetingPage/MeetingRouteContext";
import { meetings } from "../features/meetings/controller";
import type { MeetingRecord } from "../features/meetings/record";
import { useShowsMeeting } from "../features/meetings/shownMeeting";
import type { ComputersTarget } from "../features/console/computers/ComputersTab";
import { NO_MEETING } from "../features/console/aside/tabs";
import { device, filed as saved, over, record } from "./apps/meetings/madeUp";
import { APPROVALS } from "./approvalsFixture";
import type { ApprovalsView } from "../features/approvals/useApprovals";

/** The Tex chat's place in the panel: the owner's personal workspace, and its MCP endpoint. */
const TEX = { workspaceId: "ws1", endpoint: "https://gateway.example.test/mcp" };

let live: MeetingRecord | null = null;
let records: MeetingRecord[] = [];
/** What this device holds now, as the real controller says it. */
const hold = () => act(() => meetings.set(device([...(live === null ? [] : [live]), ...records])));
/** Each control reaches the one controller call that owns that change, and never a second store of its own. */
const calls: string[] = [];
const { end, pause, resume } = meetings;
const spied = (name: string) => async () => void calls.push(name);

const FILED = "0-inbox/meetings/2026-09-18-leads-call.md";
/** A running meeting. */
const recording = (state: "recording" | "paused" = "recording", more: Partial<MeetingRecord> = {}) => record({ id: "m1", title: "Pricing sync", state }, more);
/** A meeting that has already been filed. */
const filed = () => saved({ id: "m0", title: "Leads call", notePath: FILED });
/**
 * A meeting that ended and never reached the bucket. The owner's own, from the bug report: *"This meeting randomly
 * stopped working, Trying to open it it says it hasnt been written to context, how do I get it???"*
 */
const stranded = (more: Partial<MeetingRecord> = {}, session: Partial<MeetingRecord["session"]> = {}) => over("failed", { id: "m0", title: "Dev2 / Nora", failureReason: "the upload timed out.", ...session }, more);

const roots: (() => void)[] = [];

afterEach(() => {
  forgetAsideChoice();
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  live = null;
  records = [];
  calls.length = 0;
  Object.assign(meetings, { end, pause, resume });
  mockTexProps.length = 0;
  mockFlags = [];
});

function mount(
  options: {
    onOpenNote?: ((href: string) => void) | null;
    started?: number | null;
    approvals?: ApprovalsView;
    tex?: typeof TEX | null;
    computers?: ComputersTarget | null;
    onNewMeeting?: (() => void) | null;
    resume?: { path: string; slug: string | null; onResume: () => void } | null;
    route?: Partial<MeetingRoute>;
  } = {},
) {
  hold();
  Object.assign(meetings, { end: spied("end"), pause: spied("pause"), resume: spied("resume") });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const render = () =>
    root.render(
      createElement(MeetingRouteProvider, { value: options.route as MeetingRoute | undefined }, createElement(AsidePanel, {
        started: options.started ?? null,
        approvals: options.approvals,
        tex: options.tex ?? null,
        computers: options.computers ?? null,
        onOpenNote: options.onOpenNote === undefined ? () => {} : options.onOpenNote,
        onNewMeeting: options.onNewMeeting ?? null,
        resume: options.resume ?? null,
      })),
    );
  act(render);
  const find = (testId: string) =>
    container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  return {
    container,
    find,
    text: () => container.textContent ?? "",
    /** Render again, after what the device holds has changed under the panel. */
    rerender: () => (hold(), act(render)),
    press: (testId: string) => {
      const node = find(testId);
      // Meetings alone draws no tab strip (2026-11-19): it is already showing.
      if (node === null && testId === "aside-tab-meetings" && find("aside-meetings") !== null) return;
      if (node === null) throw new Error(`no element with testID ${testId}`);
      act(() => {
        node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    },
  };
}

describe("the tabs", () => {
  /** Chat was removed from the panel entirely (2026-10-10); Meetings is where it opens. */
  test("a panel opens on Meetings, and there is no Chat tab", () => {
    const panel = mount({ approvals: APPROVALS, tex: TEX });
    expect(panel.find("aside-meetings")).not.toBeNull();
    expect(panel.find("aside-tab-chat")).toBeNull();
    expect(panel.find("aside-chat")).toBeNull();
    expect(panel.text()).not.toContain("Chat");
  });

  test("Computers is on the rail for everyone with a workspace of their own", () => {
    const computers = { ...TEX, handle: "nora", open: () => {} };
    expect(mount({ tex: TEX, computers }).find("aside-tab-computers")).not.toBeNull();
    // Nothing to list for someone with no workspace of their own.
    expect(mount({ tex: TEX }).find("aside-tab-computers")).toBeNull();
  });

  // That Approvals is no longer a tab, and that the Tex chat carries it: `asidePanelTexApprovals.test.ts`.

  test("a console that cannot answer approvals shows Meetings alone, its one icon on the rail", () => {
    const panel = mount();
    expect(panel.find("aside-meetings")).not.toBeNull();
    expect([panel.find("aside-tab-meetings") !== null, panel.find("aside-tab-tex"), panel.find("aside-tab-approvals")]).toEqual([true, null, null]);
    expect(panel.find("aside-fold")).not.toBeNull(); // The rail is always there (Dev2, 2026-11-20).
  });

  test("an empty tab says what would put something in it", () => {
    const panel = mount();
    expect(panel.find("aside-no-meeting")).not.toBeNull();
    expect(panel.text()).toContain(NO_MEETING.slice(0, 24));
  });
});

describe("a meeting, while you are looking elsewhere", () => {
  /**
   * The decision this panel rests on. A meeting can start while somebody is
   * halfway through a question to Tex, and a panel that swapped tabs
   * under them would be a panel they stop trusting.
   */
  test("a meeting does not move the tab out from under somebody", () => {
    const panel = mount({ approvals: APPROVALS, tex: TEX });
    panel.press("aside-tab-tex");
    live = recording();
    panel.rerender();
    expect(panel.find("aside-tex")).not.toBeNull();
    expect(panel.find("aside-meetings")).toBeNull();
  });

  test("the dot is what says a meeting is running", () => {
    live = recording();
    const panel = mount({ approvals: APPROVALS, tex: TEX });
    panel.press("aside-tab-tex");
    expect(panel.find("aside-tab-meetings-dot")).not.toBeNull();

    // ...and it goes once you are reading that tab, because a mark on the
    // thing you are looking at means nothing.
    panel.press("aside-tab-meetings");
    expect(panel.find("aside-tab-meetings-dot")).toBeNull();
  });

  test("and there is no dot with no meeting behind it", () => {
    const panel = mount({ approvals: APPROVALS, tex: TEX });
    panel.press("aside-tab-tex");
    expect(panel.find("aside-tab-meetings-dot")).toBeNull();
  });

  test("the mark is in the name as well as beside it", () => {
    live = recording();
    const panel = mount({ approvals: APPROVALS, tex: TEX });
    panel.press("aside-tab-tex");
    const tab = panel.find("aside-tab-meetings");
    expect(tab?.getAttribute("aria-label")).toBe("Meetings, recording");

    live = null;
    const quiet = mount({ approvals: APPROVALS, tex: TEX });
    quiet.press("aside-tab-tex");
    expect(quiet.find("aside-tab-meetings")?.getAttribute("aria-label")).toBe("Meetings");
  });
});

describe("what a running meeting shows", () => {
  test("its name, its clock and its controls, and none of what its page is for", () => {
    live = recording();
    const panel = mount();

    expect(panel.find("aside-live-meeting")!.textContent).toContain("Pricing sync");
    expect(panel.find("aside-live-clock")!.textContent).toMatch(/^\d+:\d\d$/);
    expect(panel.find("aside-no-meeting")).toBeNull();
    // Naming it and writing in it are the page's, which is the note (Dev, 2026-12-27).
    expect(panel.container.querySelectorAll("input, textarea")).toHaveLength(0);
  });

  test("its name is the way back to its page", () => {
    live = recording();
    const opened: string[] = [];
    const panel = mount({ route: { openMeeting: (id) => opened.push(id) } });
    panel.press("aside-live-open");
    expect(opened).toEqual(["m1"]);
  });

  test("one that carries on a note goes back to that note", () => {
    const path = "0-inbox/meetings/2026-09-18-leads-call.md";
    live = recording("recording", { continues: { path, meetingId: "m0", offsetMs: 0, previousEndedAt: null, part: 2 } });
    const opened: string[] = [];
    const panel = mount({ onOpenNote: (href) => opened.push(href), route: { openMeeting: () => opened.push("the page") } });
    panel.press("aside-live-open");
    expect(opened).toHaveLength(1);
    expect(opened[0]).toContain("2026-09-18-leads-call.md");
  });

  test("on the meeting's own page the card stands down, and the list stays", () => {
    live = recording();
    records = [filed()];
    const Page = ({ shows }: { shows: boolean }) => (useShowsMeeting(shows), null);
    const page = createRoot(document.createElement("div"));
    act(() => page.render(createElement(Page, { shows: true })));
    const panel = mount();
    expect(panel.find("aside-live-meeting")).toBeNull();
    expect(panel.text()).toContain("Leads call");
    act(() => page.unmount());
    expect(panel.find("aside-live-meeting")).not.toBeNull();
  });

  test("ending is one press, and it is the controller's own end", () => {
    live = recording();
    const panel = mount();
    panel.press("aside-meeting-stop");
    expect(calls).toContain("end");
  });

  test("Pause pauses, and a paused meeting offers Resume and says it is paused", () => {
    live = recording();
    const running = mount();
    running.press("aside-meeting-pause");
    expect(calls).toContain("pause");

    live = recording("paused");
    const panel = mount();
    expect(panel.find("aside-live-meeting")!.textContent).toContain("Paused");
    expect(panel.find("aside-meeting-pause")?.getAttribute("aria-label")).toBe("Resume recording");
    panel.press("aside-meeting-pause");
    expect(calls).toContain("resume");
  });
});

describe("asking for a meeting is what takes the tab", () => {
  /**
   * `tabs.ts` refuses a *starting* meeting the tab, because a panel that swaps
   * out from under somebody is a panel they stop trusting. Pressing New
   * meeting is that person asking, in the menu's own words.
   */
  test("the + menu's New meeting opens the panel on Meetings", () => {
    // `mount` reads its options at each render, so changing one and rendering again is the press.
    const options: Parameters<typeof mount>[0] = { approvals: APPROVALS, tex: TEX, started: null };
    const panel = mount(options);
    panel.press("aside-tab-tex");
    live = recording();
    options.started = 1;
    panel.rerender();
    expect(panel.find("aside-meetings")).not.toBeNull();
    expect(panel.find("aside-tex")).toBeNull();
  });

  test("and a meeting that merely starts still only marks the tab", () => {
    const panel = mount({ approvals: APPROVALS, tex: TEX });
    panel.press("aside-tab-tex");
    live = recording();
    panel.rerender();
    expect(panel.find("aside-tex")).not.toBeNull();
    expect(panel.find("aside-tab-meetings-dot")).not.toBeNull();
  });
});

describe("meetings that have already been recorded", () => {
  test("they are listed, and one opens its note", () => {
    records = [filed()];
    const opened: string[] = [];
    const panel = mount({ onOpenNote: (href) => opened.push(href), route: { openMeeting: () => opened.push("the page") } });
    panel.press("aside-meeting-row-m0");
    expect(opened).toHaveLength(1);
    expect(opened[0]).toContain("2026-09-18-leads-call.md");
  });

  /**
   * The owner recorded 31 minutes, opened the meeting here, and read that it
   * had not been written yet with nothing beside it. A meeting with no note
   * opens its page, where Try again and Copy text are
   * (`meetingsScreens/savedClaims.test.ts`).
   */
  test("one that never reached the bucket opens its page instead", () => {
    records = [stranded()];
    const opened: string[] = [];
    const panel = mount({ onOpenNote: () => opened.push("a note"), route: { openMeeting: (id) => opened.push(id) } });
    expect(panel.find("aside-meeting-row-m0")!.getAttribute("aria-label")).toContain("Not saved yet");
    panel.press("aside-meeting-row-m0");
    expect(opened).toEqual(["m0"]);
  });

  test("and so does one whose note this device cannot address", () => {
    // `noteEditorHref` refuses to guess a context for a record from before `destination` existed.
    records = [stranded({ destination: null }, { state: "complete", notePath: "0-inbox/meetings/a.md" })];
    const opened: string[] = [];
    const panel = mount({ onOpenNote: () => opened.push("a note"), route: { openMeeting: (id) => opened.push(id) } });
    panel.press("aside-meeting-row-m0");
    expect(opened).toEqual(["m0"]);
  });
});

describe("the Meetings panel's own starts", () => {
  /**
   * New meeting and Resume sit at the top of this list. The corner's `+` starts
   * a meeting too; Resume is only here and on the meeting's own note.
   */
  test("New meeting is at the top of the list, and starts one", () => {
    let asked = 0;
    const panel = mount({ onNewMeeting: () => void (asked += 1) });
    expect(panel.find("aside-meetings")).not.toBeNull();
    expect(panel.find("meetings-new")).not.toBeNull();
    expect(panel.find("meetings-new")!.textContent).toContain("New meeting");
    panel.press("meetings-new");
    expect(asked).toBe(1);
  });

  test("neither shows while a meeting is live, because the panel is about that meeting", () => {
    live = recording();
    const panel = mount({
      onNewMeeting: () => {},
      resume: { path: "meetings/design-review.md", slug: null, onResume: () => {} },
    });
    expect(panel.find("aside-live-meeting")).not.toBeNull();
    expect(panel.find("meetings-new")).toBeNull();
    expect(panel.find("meetings-resume")).toBeNull();
  });

  test("and New meeting is absent where there is no recorder to start with", () => {
    const panel = mount({ onNewMeeting: null });
    expect(panel.find("meetings-new")).toBeNull();
  });
});

