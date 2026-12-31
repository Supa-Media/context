/**
 * @jest-environment jsdom
 */

/**
 * Starting a meeting through Context's part of it (`features/meetings/host/useMeetingFlow.tsx`): every test of today's way
 * in is run on it as well (`hostedJoin.test.ts` has the calendar's), then what only it can get wrong (SUPA-543).
 */
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("../../../features/meetings/useMeetingFlow", () => ({
  ...jest.requireActual<object>("../../../features/meetings/useMeetingFlow"),
  // Said in the words the rest of the product uses for it (`redrawn.ts`).
  NO_WORKSPACE_REFUSAL: "A meeting is kept in your personal workspace, and you do not have one yet.",
  useMeetingFlow: (input: never) => (require("../../../features/meetings/host/useMeetingFlow") as { useMeetingFlow: (input: never) => unknown }).useMeetingFlow(input),
}));
const mockApproving = { up: 0, line: null as string | null };
jest.mock("../../../features/meetings/components/ThisMachineCard", () => ({
  ...jest.requireActual<object>("../../../features/meetings/components/ThisMachineCard"),
  useMachineApproval: () => {
    (require("react") as typeof import("react")).useEffect(() => {
      mockApproving.up += 1;
      return () => void (mockApproving.up -= 1);
    }, []);
    return mockApproving.line;
  },
}));

// First, for what it stands in for the router.
import "../../meetingsFlow.test";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION } from "@context/shared";
import { act, createElement as h } from "react";
import { meetings } from "../../../features/meetings/controller";
import { useMeetingFlow } from "../../../features/meetings/host/useMeetingFlow";
import { setTranscriptionConsent } from "../../../features/recordings/transcriber";
import { close, draw } from "./draw";
import { CLOUD, device } from "./madeUp";
import { SCREENS } from "./states";

/** What the app gives its recorder, which `hostedDestination.test.ts` holds. */
(globalThis as { destinationOfRecorder?: unknown }).destinationOfRecorder = () => ({ kind: "personalInbox", contextSlug: "testagent1", folder: "meetings" });

const OWN = { slug: "harbor", kind: "personal", role: "owner" };
const said = () => document.body.textContent ?? "";
const press = (id: string) => act(async () => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());

describe("the computer this runs on", () => {
  let flow: ReturnType<typeof useMeetingFlow>;
  async function open(visitor = false, get?: () => Promise<never>) {
    setTranscriptionConsent(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
    const shell = fakeDesktopBridge({ capabilities: { mic: true } });
    (globalThis as { desktop?: unknown }).desktop = get === undefined ? shell.bridge : Object.freeze({ ...shell.bridge, connection: Object.freeze({ ...shell.bridge.connection, get }) });
    const Page = () => (flow = useMeetingFlow({ contexts: [OWN], onStarted: () => {}, visitor })).sheet;
    await draw({ ...SCREENS[0]!, draw: () => h(Page) }, { name: "", device: device([], { capture: CLOUD }), says: [] }, "computer");
    return shell;
  }
  const view = (more: object) => ({ state: "disconnected", gateway: null, encrypted: true, connecting: false, error: null, ...more }) as never;
  afterEach(() => {
    close();
    setTranscriptionConsent(null);
    mockApproving.line = null;
    delete (globalThis as { desktop?: unknown }).desktop;
  });

  test("it is approved only once Connect is pressed, says how that is going, and stops when the question is closed", async () => {
    const shell = await open();
    await act(async () => flow.startMeetingFlow());
    expect(said()).toContain("Connect this computer to record audio.");
    expect(mockApproving.up).toBe(0);
    mockApproving.line = "Approving this computer…";
    await press("meeting-connect");
    expect([shell.calls.includes("connection.connect"), mockApproving.up]).toEqual([true, 1]);
    expect(said()).toContain("Approving this computer…");
    act(() => shell.emitConnection(view({ error: "The approval ran out of time." })));
    expect(said()).toContain("The approval ran out of time.");
    act(() => shell.emitConnection(view({})));
    await press("dialog-close");
    expect(mockApproving.up).toBe(0);
    await act(async () => flow.startMeetingFlow());
    // Asked afresh, so what the last try said is gone.
    expect(said()).toContain("Connect this computer to record audio.");
  });

  test("a visitor's page records by itself, and is never asked to connect a computer", async () => {
    const shell = await open(true);
    const begun = jest.spyOn(meetings, "start").mockRejectedValue(new Error("no device"));
    await act(async () => flow.startMeetingFlow());
    expect(begun).toHaveBeenCalledTimes(1);
    expect(shell.calls).not.toContain("connection.get");
    begun.mockRestore();
  });

  test("a press left behind by a change of workspace starts nothing", async () => {
    let answer!: (now: never) => void;
    await open(false, () => new Promise((done) => (answer = done)));
    const begun = jest.spyOn(meetings, "start");
    await act(async () => flow.startMeetingFlow());
    act(() => void meetings.set({ ...device([], { capture: CLOUD }), workspaceId: "another" } as never));
    await act(async () => answer(view({ state: "connected" })));
    expect(begun).not.toHaveBeenCalled();
    expect(said()).toBe("");
    begun.mockRestore();
  });

  test("sound that would go to the cloud is asked about first, and the press goes on once that is answered", async () => {
    await open(true);
    setTranscriptionConsent(null);
    const begun = jest.spyOn(meetings, "start").mockRejectedValue(new Error("no device"));
    await act(async () => flow.startMeetingFlow());
    expect(begun).not.toHaveBeenCalled();
    const notNow = () => [...document.body.querySelectorAll<HTMLElement>('[role="button"], button')].find((each) => each.textContent === "Not now")!;
    await act(async () => notNow().click());
    expect(begun).toHaveBeenCalledTimes(1);
    await act(async () => flow.startMeetingFlow());
    act(() => void meetings.set({ ...device([], { capture: CLOUD }), workspaceId: "another" } as never));
    await act(async () => notNow().click());
    // Answered after a change of workspace: it was not asked for there.
    expect(begun).toHaveBeenCalledTimes(1);
    begun.mockRestore();
  });
});
