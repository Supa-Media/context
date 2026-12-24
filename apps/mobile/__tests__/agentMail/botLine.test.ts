/**
 * @jest-environment jsdom
 */

/** The chat header's model and its one word (approved mock, 2026-12-24, section 7): drawn once, never cut, and the reason said on hover and by name. */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../features/console/agentMail/MailApp";
import { fakeMail } from "../../features/console/agentMail/fake/api";
import { fakeBots, learnFakeBots } from "../../features/console/agentMail/fake/bots";
import { fakePorts } from "../../features/console/agentMail/fake/ports";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
async function show(width: number, bot: string) {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  act(() => void window.dispatchEvent(new Event("resize")));
  await act(async () => {
    root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(fakeMail(), { Tex: () => null }), onBack: () => {} })));
    await new Promise((done) => setTimeout(done, 15));
    learnFakeBots(fakeBots({ every: true }));
  });
  const row = [...host.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-chat-"]')].find((each) => each.textContent!.includes(bot))!;
  await act(async () => {
    row.click();
    await new Promise((done) => setTimeout(done, 15));
  });
  return row;
}
const head = () => host.querySelector<HTMLElement>('[data-testid="agent-mail-thread-who"], [data-testid="agent-mail-who"]')!;
const line = () => host.querySelector<HTMLElement>('[data-testid="agent-mail-bot-line"]')!;

test.each([1400, 390])("at %i wide a paused bot's header says so before its model, with no dot on the face there", async (width) => {
  const row = await show(width, "Tansy");
  expect(line().textContent).toBe(width === 390 ? "Paused· Opus 5.6" : "PausedOpus 5.6");
  expect(getComputedStyle(line()).flexShrink).toBe("0");
  expect(head().getAttribute("aria-label")).toBe("Tansy, Paused, out of budget until midnight, details");
  expect(head().querySelector('[data-testid^="agent-mail-dot-"]')).toBeNull();
  if (width === 1400) {
    // The list says nothing in words: the dot shows, and the reason is on hover and in the row's name.
    expect(row.textContent).not.toContain("Paused");
    expect(row.querySelector('[data-testid="agent-mail-dot-paused"]')).not.toBeNull();
    expect(row.getAttribute("aria-label")).toContain("Paused, out of budget until midnight");
    expect(row.closest("[title]")!.getAttribute("title")).toContain("Paused, out of budget until midnight");
    expect(head().querySelector("[title]")!.getAttribute("title")).toBe("Paused, out of budget until midnight");
  }
});

test("a bot that is well shows only its model", async () => {
  const row = await show(1400, "Quill");
  expect(line().textContent).toBe("· Luna 6");
  expect(row.querySelector('[data-testid^="agent-mail-dot-"]')).toBeNull();
  expect(head().getAttribute("aria-label")).toBe("Quill, details");
});

// It was 11:10 PM today whatever the time, so the test above failed every night from 11:10 PM to midnight, and main with it.
test("the made-up bot on its backup is still on it at any time of day", () => {
  for (const [hour, minute] of [[0, 0], [9, 30], [23, 9], [23, 10], [23, 59]] as const) {
    const now = new Date(2026, 11, 24, hour, minute).getTime();
    const { retryAt } = fakeBots({ now }).quill!;
    expect(retryAt).toBeGreaterThan(now);
    expect([new Date(retryAt!).getHours(), new Date(retryAt!).getMinutes()]).toEqual([23, 10]);
  }
});
