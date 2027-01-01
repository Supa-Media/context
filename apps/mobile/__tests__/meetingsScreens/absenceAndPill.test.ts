/**
 * @jest-environment jsdom
 */

import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";

/* -------------------------------------------------------------------------- */
/*                                   mocks                                    */
/* -------------------------------------------------------------------------- */

/** Every workspace the person is in, already answered: none of these meetings is written in another one. */
jest.mock("../../features/meetings/useMeetingWorkspaces", () => ({ useMeetingWorkspaces: () => ({ from: [], others: [], ownId: null, openId: null }) }));
jest.mock("../../features/meetings/usePastMeetings", () => ({ usePastMeetings: () => [] }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

const pushed: string[] = [];
/** Mutable, so a test can put the router somewhere and see what a screen does there. */
let mockPathname = "/";
let mockSearch: Record<string, string> = {};
jest.mock("expo-router", () => {
  const { createElement: h, useEffect } = require("react") as typeof import("react");
  return {
    // One page is mounted at a time, so it is always the one in front.
    useFocusEffect: (effect: () => (() => void) | undefined) => useEffect(effect, [effect]),
    Stack: () => null,
    Slot: () => null,
    Link: ({ children }: { children?: unknown }) => h("div", null, children as never),
    useRouter: () => ({
      replace: () => {},
      canGoBack: () => true,
      push: (href: string) => pushed.push(href),
      back: () => {},
    }),
    useLocalSearchParams: () => ({}),
    useGlobalSearchParams: () => mockSearch,
    usePathname: () => mockPathname,
  };
});

import {
  OnPage,
  FloatingRecordingPill,
  configure,
  field,
  has,
  meetings,
  mount,
  press,
} from "./fixtures";
import { useOffersPillRoom, type PillRoom } from "../../features/meetings/components/pillRoom";

/**
 * Three different ways a meeting can be absent, and the recording pill. See
 * `fixtures.ts` for the screens, controller and fakes this suite mounts
 * against.
 */

beforeEach(() => {
  pushed.length = 0;
});

/* -------------------------------------------------------------------------- */

describe("three different ways a meeting can be absent", () => {
  test("a link that names no meeting is a dead end straight away", async () => {
    // No amount of reading the device turns a malformed id into a recording,
    // so this answer does not wait for anything.
    await act(async () => {
      meetings.reset();
    });
    const mounted = mount(createElement(OnPage, { meetingId: "" }));
    expect(has(mounted.container, "meeting-dead-link")).toBe(true);
    expect(has(mounted.container, "meeting-missing")).toBe(false);
    mounted.unmount();
  });

  test("a real id, before the store has answered, claims nothing", async () => {
    /*
      The bug this closes: "that meeting is not on this device" is a claim about
      the store, and until the store has been read nothing has checked it — so
      somebody opening a meeting they *do* have would be told they do not, for
      as long as the read takes.
    */
    await act(async () => {
      meetings.reset();
    });
    const mounted = mount(
      createElement(OnPage, { meetingId: "mtg_aaaaaaaaaaaaaaaaaaaa" }),
    );
    expect(has(mounted.container, "meeting-loading")).toBe(true);
    expect(has(mounted.container, "meeting-missing")).toBe(false);
    expect(has(mounted.container, "meeting-dead-link")).toBe(false);
    mounted.unmount();
  });

  test("a real id the store does not hold is the honest absence", async () => {
    await configure();
    const mounted = mount(
      createElement(OnPage, { meetingId: "mtg_aaaaaaaaaaaaaaaaaaaa" }),
    );
    // Other tabs of this browser are asked first.
    await act(async () => void (await new Promise((done) => setTimeout(done, 5))));
    expect(has(mounted.container, "meeting-missing")).toBe(true);
    mounted.unmount();
  });
});

describe("the recording pill", () => {
  test("nothing is live, so it draws nothing at all", async () => {
    await configure();
    const mounted = mount(createElement(FloatingRecordingPill));
    expect(mounted.container.textContent).toBe("");
    mounted.unmount();
  });

  test("a recording started elsewhere is visible from a screen that knows nothing about it", async () => {
    /*
      The state is an external store, so a screen mounted after the recording
      began, a different route or a cold remount, shows the meeting without
      anything having been passed to it.
    */
    await configure();
    await act(async () => {
      await meetings.start({ title: "Reboot Camp" });
    });
    const mounted = mount(createElement(FloatingRecordingPill));
    expect(field(mounted.container, "recording-pill").textContent).toMatch(/^0:0\dRecording$/);
    expect(field(mounted.container, "recording-pill").getAttribute("aria-label")).toMatch(/^Reboot Camp, recording, 0:0\d\. Open the meeting\.$/);
    await act(async () => {
      await meetings.pause();
    });
    expect(mounted.container.textContent).toMatch(/Paused$/);
    await act(async () => {
      await meetings.end();
    });
    expect(has(mounted.container, "recording-pill")).toBe(false);
    mounted.unmount();
  });

  test("it is the way back into the meeting from anywhere", async () => {
    await configure();
    let id = "";
    await act(async () => {
      id = await meetings.start({ title: "Reboot Camp" });
    });
    const mounted = mount(createElement(FloatingRecordingPill));
    press(mounted.container, "recording-pill");
    expect(pushed).toEqual([`/meetings/${id}`]);
    mounted.unmount();
  });

  test("not over the meeting's own page, and over Settings, which covers that page", async () => {
    await configure();
    let id = "";
    await act(async () => {
      id = await meetings.start({ title: "Reboot Camp" });
    });
    const page = mount(createElement(OnPage, { meetingId: id }));
    const pill = mount(createElement(FloatingRecordingPill));
    expect(has(pill.container, "recording-pill")).toBe(false);
    pill.unmount();

    mockSearch = { settings: "home" };
    const covered = mount(createElement(FloatingRecordingPill));
    expect(has(covered.container, "recording-pill")).toBe(true);
    covered.unmount();
    mockSearch = {};
    page.unmount();

    const after = mount(createElement(FloatingRecordingPill));
    expect(has(after.container, "recording-pill")).toBe(true);
    after.unmount();
  });

  test("not on the meeting's address, and beside a page's own top bar it says the time alone", async () => {
    await configure();
    let id = "";
    await act(async () => {
      id = await meetings.start({ title: "Reboot Camp" });
    });
    mockPathname = `/meetings/${id}`;
    const there = mount(createElement(FloatingRecordingPill));
    expect(has(there.container, "recording-pill")).toBe(false);
    there.unmount();
    mockPathname = "/";

    function Page({ room }: { room: PillRoom }) {
      useOffersPillRoom(room);
      return createElement(FloatingRecordingPill);
    }
    for (const room of ["time", "beside"] as const) {
      const mounted = mount(createElement(Page, { room }));
      expect(field(mounted.container, "recording-pill").textContent).toMatch(/^0:0\d$/);
      mounted.unmount();
    }
  });
});
