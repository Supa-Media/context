/**
 * @jest-environment jsdom
 *
 * The first run holds back every other message from the moment its route opens, not from when its own chunk has
 * arrived: a message that got on screen first would stay there, over the first run.
 */
import { afterEach, expect, it, jest } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const mockSlot = jest.fn();
jest.mock("../features/messages/useInAppMessage", () => ({ useMessageSlot: (slot: unknown) => mockSlot(slot) }));
jest.mock("../features/onboarding/WelcomeEntry", () => {
  const { lazyView } = jest.requireActual<typeof import("../features/app/lazyView")>("../features/app/lazyView");
  return { WelcomeScreen: lazyView(() => new Promise<never>(() => {})) };
});

import WelcomeRoute from "../app/(app)/welcome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => act(() => root?.unmount()));

it("claims the message slot while the first run's chunk is still on its way", async () => {
  const host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root!.render(createElement(WelcomeRoute)));
  expect(host.querySelector('[data-testid="lazy-view-placeholder"]')).not.toBeNull();
  expect(mockSlot).toHaveBeenCalledWith({ id: "first-run", eligible: true, seen: false });
});
