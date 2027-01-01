/**
 * @jest-environment jsdom
 */

/**
 * Every Meetings screen reaches every state in `states.ts` and says what it is.
 *
 * SABOTAGE, each applied, run and reverted: ignoring `canEdit` in `MeetingNoteFrame` fails "one they may only read"; the notice
 * not standing down for a recording fails "one stuck while another records"; other words for no match fail "none that match".
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

let mockServer: { notes?: unknown } = {};
jest.mock("../../../features/meetings/usePastMeetings", () => ({ usePastMeetings: () => mockServer.notes }));
jest.mock("../../../features/meetings/useMeetingWorkspaces", () => ({ useMeetingWorkspaces: () => ({ from: [], others: [], ownId: null, openId: null }) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => (require("react") as typeof import("react")).useEffect(effect, [effect]),
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {}, canGoBack: () => true }),
  useLocalSearchParams: () => ({}),
  useGlobalSearchParams: () => ({}),
  usePathname: () => "/",
}));

import { close, draw, server } from "./draw";
import { NOW } from "./madeUp";
import { SCREENS } from "./states";

beforeEach(() => {
  mockServer = server;
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  jest.useRealTimers();
});

for (const screen of SCREENS) {
  describe.each(screen.widths)(`${screen.screen} on a %s`, (width) => {
    test.each(screen.states.map((state) => [state.name, state] as const))("%s", async (_name, state) => {
      const words = (await draw(screen, state, width)).words();
      for (const expected of state.says) expect(words).toContain(expected);
      for (const missing of state.lacks ?? []) expect(words).not.toContain(missing);
    });
  });
}

test("no two states of a screen look the same, so none stands for another by mistake", async () => {
  for (const screen of SCREENS) {
    const seen = new Map<string, string>();
    // A state that draws nothing at all says so by an empty `says`, and may share that with another.
    for (const state of screen.states.filter((each) => each.says.length > 0)) {
      await draw(screen, state, screen.widths[0]!);
      const html = document.body.innerHTML;
      const twin = seen.get(html);
      if (twin !== undefined) expect([screen.screen, twin, state.name].join(" / ")).toBe("different");
      seen.set(html, state.name);
    }
  }
});
