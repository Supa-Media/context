/**
 * @jest-environment jsdom
 */

/**
 * What the Mac's recorder card is told about the live meeting.
 *
 * SABOTAGE: leaving `title` out of the state in `useMeetingOverlay` fails it,
 * and the card would say "Live transcript" over every meeting.
 */

import { expect, jest, test } from "@jest/globals";

const mockTold: Record<string, unknown>[] = [];
const mockLive = { session: { id: "m1", title: "Pricing sync", state: "paused", transcript: [], attendees: [], recordedMs: 65_000 }, runningSince: null };
jest.mock("@context/desktop-bridge", () => ({ getDesktopBridge: () => ({ meetingPanel: (state: Record<string, unknown>) => (mockTold.push(state), Promise.resolve(null)) }) }));
jest.mock("../features/tex/chat/useAppChat", () => ({ useAppChat: () => ({ lines: [] }) }));
jest.mock("../features/meetings/capture", () => ({ useMeetingPreview: () => "" }));
jest.mock("../features/design/theme", () => ({ useTheme: () => ({ scheme: "dark" }) }));
jest.mock("../features/meetings/controller", () => ({ meetings: { getSnapshot: () => ({ live: mockLive }) }, recordElapsedMs: () => 65_000 }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useMeetingOverlay } from "../features/meetings/useMeetingOverlay";

test("the card is told which meeting it is, that it is paused, and its time", async () => {
  const Host = () => (useMeetingOverlay("w1", "", () => {}, () => {}, { status: "ready", live: mockLive } as never), null);
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Host)));
  act(() => root.unmount());
  expect(mockTold[0]).toMatchObject({ id: "m1", title: "Pricing sync", paused: true, time: "1:05", dark: true });
});
