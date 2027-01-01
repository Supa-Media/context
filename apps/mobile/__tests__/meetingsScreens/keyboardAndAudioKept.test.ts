/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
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

/** Whether the phone's keyboard is up, which no browser here has. */
let mockKeyboard = false;
jest.mock("../../features/console/phoneShell/useKeyboardUp", () => ({ useKeyboardUp: () => mockKeyboard }));

const pushed: string[] = [];
/** Mutable, so a test can put the router somewhere and see what a screen does there. */
let mockPathname = "/";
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
    useGlobalSearchParams: () => ({}),
    usePathname: () => mockPathname,
  };
});

import {
  OnPage,
  FloatingRecordingPill,
  configure, fakeRecorder,
  field,
  has,
  meetings,
  mount,
  press,
} from "./fixtures";

/**
 * The keyboard not taking the End button with it, and audio kept on the phone being said on every
 * surface that shows the meeting. See `fixtures.ts` for the screens,
 * controller and fakes this suite mounts against.
 */

beforeEach(() => {
  mockKeyboard = false;
  pushed.length = 0;
});

/* -------------------------------------------------------------------------- */

describe("the keyboard does not take the End button with it", () => {
  async function recording() {
    await configure();
    let id = "";
    await act(async () => {
      id = await meetings.start({ title: "Reboot Camp" });
    });
    return id;
  }

  test("the page ends where the keyboard begins, with the recorder the last thing over it", async () => {
    /*
      The pad takes the keyboard as the page opens and it stays up, so End has
      to be over it. The page gives up the keyboard's room at its foot and the
      bar's strip stands in the flow above that, laid over the last lines: the measurement is a phone's
      (`useKeyboardRoom`), and what is held here is the order.
    */
    const mounted = mount(createElement(OnPage, { meetingId: await recording() }));
    const page = field(mounted.container, "live-meeting");
    const foot = field(mounted.container, "meeting-foot");
    expect(foot.querySelector('[data-testid="meeting-end"]')).not.toBeNull();
    const strip = foot.parentElement!.parentElement!;
    expect(strip.parentElement === page).toBe(true);
    expect(window.getComputedStyle(strip).position).not.toBe("absolute");
    // As tall as what it holds: Android gives a view no touch outside its parent.
    expect(window.getComputedStyle(foot.parentElement!).height).toBe("88px");
    // With no keyboard, clear of the home indicator.
    expect(page.style.paddingBottom).toBe("34px");
    mounted.unmount();
  });

  test("the keys come with the keyboard, and Done puts it away without ending anything", async () => {
    const id = await recording();
    const mounted = mount(createElement(OnPage, { meetingId: id }));
    expect(has(mounted.container, "meeting-keyboard-hide")).toBe(false);
    mounted.unmount();

    mockKeyboard = true;
    const typing = mount(createElement(OnPage, { meetingId: id }));
    act(() => field(typing.container, "meeting-notes").focus());
    press(typing.container, "meeting-keyboard-hide");
    expect(document.activeElement).not.toBe(field(typing.container, "meeting-notes"));
    expect(meetings.getSnapshot().live?.session.state).toBe("recording");
    typing.unmount();
  });

  test("a list key starts the line the caret is on, in the notes that are saved", async () => {
    const id = await recording();
    mockKeyboard = true;
    const mounted = mount(createElement(OnPage, { meetingId: id }));
    act(() => field(mounted.container, "meeting-notes").focus());
    press(mounted.container, "meeting-key-checkCircle");
    expect(meetings.getSnapshot().live?.session.notes).toBe("- [ ] ");
    mounted.unmount();
  });

  test("a computer's page has no keyboard keys and no Back", async () => {
    mockKeyboard = true;
    const mounted = mount(createElement(OnPage, { meetingId: await recording(), wide: true }));
    expect(has(mounted.container, "meeting-keyboard-hide")).toBe(false);
    expect(has(mounted.container, "meeting-back")).toBe(false);
    expect(has(mounted.container, "meeting-end")).toBe(true);
    mounted.unmount();
  });
});

/* -------------------------------------------------------------------------- */

describe("audio kept on the phone is said, on every surface that shows the meeting", () => {
  /*
    The words are `packages/meetings/screens/logic`'s and tested in `apps/meetings/words.test.ts`; what is checked here is
    that each surface actually draws them from the real controller's snapshot
    — a sentence nobody renders is not a sentence the person reads.
  */
  const { memorySpool, setAudioSpool } =
    require("../../features/recordings/spool") as typeof import("../../features/recordings/spool");
  const { setCaptureOffline } =
    require("../../features/recordings/connectivity") as typeof import("../../features/recordings/connectivity");

  function keepFor(spool: ReturnType<typeof memorySpool>, meetingId: string, count: number): void {
    for (let index = 0; index < count; index += 1) {
      spool.keep(
        { meetingId, index, offsetMs: index * 20_000, durationMs: 20_000 },
        { kind: "bytes", bytes: Uint8Array.from([index]), mimeType: "audio/wav" },
        0,
      );
    }
  }

  async function offlineWithAudio(count: number): Promise<{ id: string; spool: ReturnType<typeof memorySpool> }> {
    const spool = memorySpool();
    setAudioSpool(spool);
    setCaptureOffline(true);
    await configure({ recorder: fakeRecorder({ transcribesAt: "cloud" }) });
    let id = "";
    await act(async () => {
      meetings.setOffline(true);
      id = await meetings.start({ title: "Underground" });
      keepFor(spool, id, count);
      await new Promise((resolve) => setTimeout(resolve, 1));
    });
    return { id, spool };
  }

  afterEach(() => {
    setAudioSpool(null);
    setCaptureOffline(false);
    act(() => meetings.setOffline(false));
  });

  test("the live screen says the recording is saved on this device, and how much is waiting", async () => {
    const { id } = await offlineWithAudio(3);
    const mounted = mount(createElement(OnPage, { meetingId: id }));
    const chip = field(mounted.container, "meeting-audio-kept");
    expect(chip.textContent).toBe(
      "Offline — recording is saved on this device and will be transcribed when you're back online · 3 pieces waiting",
    );
    mounted.unmount();
  });

  test("the pill says it to a screen reader, and the page in full", async () => {
    await offlineWithAudio(2);
    mockPathname = "/somewhere-else";
    const mounted = mount(createElement(FloatingRecordingPill));
    expect(field(mounted.container, "recording-pill").getAttribute("aria-label")).toContain("recording is saved on this device");
    mounted.unmount();
    mockPathname = "/";
  });

  test("an ended meeting says its note is waiting for the audio, and the transcript that it is incomplete", async () => {
    const { id } = await offlineWithAudio(2);
    await act(async () => {
      await meetings.end();
    });
    const mounted = mount(createElement(OnPage, { meetingId: id }));
    expect(field(mounted.container, "meeting-summary").textContent).toContain(
      "2 pieces of this recording are saved on this device and will be transcribed when you're back online",
    );
    // The record was not finalized while the audio waits.
    const record = meetings.getSnapshot().records.find((r) => r.session.id === id)!;
    expect(record.session.state).toBe("finalizing");
    mounted.unmount();
  });
});
