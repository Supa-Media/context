/** @jest-environment jsdom */
/** Profile goes away with the page it was over, so the last workspace's page is not seen again on the way to the next. */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { endSession } from "../../features/offline/epoch";
import { forgetPages } from "../../features/sdk/forgetPages";
import { PhoneShellForced, usePhoneShellState, type PhoneShellState } from "../../features/console/phoneShell/usePhoneShellState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let shell!: PhoneShellState;
let root: Root;
function Probe({ page }: { page: string }) {
  shell = usePhoneShellState({ phone: true, signedIn: true, page });
  return null;
}
const draw = (page: string) => act(() => root.render(createElement(PhoneShellForced.Provider, { value: true }, createElement(Probe, { page }))));
beforeEach(() => {
  jest.useFakeTimers();
  root = createRoot(document.createElement("div"));
  draw("a");
  act(() => shell.setOver("you"));
});
afterEach(() => {
  act(() => root.unmount());
  jest.useRealTimers();
});

// SABOTAGE: `awayWithPage` puts it away at once.
test("it stays until the page under it has changed", () => {
  act(() => shell.awayWithPage());
  expect(shell.over).toBe("you");
  draw("b");
  expect(shell.over).toBeNull();
});

// SABOTAGE: `whenDrawn` calls at once.
test("it stays while the page under it has nothing of its own to draw yet", () => {
  const drawn = shell.pages.waits();
  act(() => shell.awayWithPage());
  draw("b");
  expect(shell.over).toBe("you");
  act(drawn);
  expect(shell.over).toBeNull();
});

// SABOTAGE: `keep` after the session, or no `forgetPages`.
test("what the pages were drawn from goes with the session, and is not kept after it", () => {
  const page = { values: {}, open: [], without: [] };
  shell.pages.keep("home", page);
  expect(shell.pages.read("home")).toBe(page);
  endSession();
  forgetPages();
  expect(shell.pages.read("home")).toBeNull();
  shell.pages.keep("home", page);
  expect(shell.pages.read("home")).toBeNull();
});

// SABOTAGE: no timer.
test("a page that never changes does not keep it up", () => {
  act(() => shell.awayWithPage());
  act(() => void jest.advanceTimersByTime(1_200));
  expect(shell.over).toBeNull();
});

// SABOTAGE: `setOver` leaves the wait running.
test("opened again, it is not taken away by the last press", () => {
  act(() => shell.awayWithPage());
  act(() => shell.setOver(null));
  act(() => shell.setOver("you"));
  act(() => void jest.advanceTimersByTime(1_000));
  draw("b");
  expect(shell.over).toBe("you");
});
