/**
 * @jest-environment jsdom
 */

/**
 * Agent Mail's budget (Seyi, 2026-12-22: "clicking through the app is not as fast as I'd like things to be"): what a
 * person presses shows within 0.2 seconds, though every read of the mail takes far longer. The clock here is a made-up
 * one that only the reads and the page's own waits move, so a surface goes over when it starts waiting for a read it
 * should have asked ahead or already held, and never because this machine is busy. Drawing and the real network are
 * timed on a preview (`packages/sandbox/src/mail-speed.mjs`).
 *
 * Sabotage, each confirmed to fail a case here:
 *  - drop `readAhead` from `open` and "a top chat", "Team" and "New message" go over;
 *  - drop `onExpect` from `MailList` and "a chat further down" goes over;
 *  - drop `hold` from `open`'s stop and "Agent Mail opened again" goes over;
 *  - drop `held` from `FindList` and "a search" goes over;
 *  - put back dropping a held thread when a frame names it and "a thread that has just changed" goes over.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_THREADS, manyThreads, type FakeThread } from "../../../../packages/mail/screens/app/fake/mail";
import { fakePorts, fakeSaved } from "../../../../packages/mail/screens/app/fake/ports";
import { ThemeProvider } from "../../features/design/theme";
import type { SavedPort } from "../../../../packages/mail/screens/app/data/types";

/** From the press to its words on screen. */
const BUDGET_MS = 200;
/** One read, as slow as a busy workspace's (production's 95th percentile that night was about 0.55 s in the object alone). */
const READ_MS = 700;
/** How long someone's pointer is on a row before they press it, looking for the one they want. */
const LOOKING_MS = 600;
const STEP_MS = 20;

let root: Root;
let host: HTMLElement;
const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid^="${id}"]`)];
const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

/** Press, then how long until `there` holds, on the made-up clock. */
async function took(press: () => void, there: () => boolean): Promise<number> {
  await act(async () => press());
  for (let ms = 0; ; ms += STEP_MS) {
    if (there()) return ms;
    if (ms > 5_000) throw new Error("it never showed");
    await pass(STEP_MS);
  }
}
const point = (node: HTMLElement) => act(async () => ["pointerenter", "mouseenter"].forEach((name) => node.dispatchEvent(new MouseEvent(name))));
const button = (id: string) => () => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click();
const log = () => host.querySelector('[data-testid="agent-mail-log"]') !== null;
const topics = () => log() || all("agent-mail-topic-").length > 0;

function setup(threads = manyThreads(60), saved: SavedPort = fakeSaved()) {
  const mail = fakeMail({ threads, wait: READ_MS });
  return { mail, draw: () => act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail, { saved }), onBack: () => {} })))) };
}
beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1400 });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});

/** Rest the pointer on a row for as long as someone looks at it, then press. */
async function lookAndPress(row: () => HTMLElement, there: () => boolean): Promise<number> {
  await point(row());
  await pass(LOOKING_MS);
  return took(() => row().click(), there);
}
const guest = (n: number) => () => all("agent-mail-chat-")[n]!;
/** The page as it is once someone has read its first screen. */
async function opened(threads?: Parameters<typeof setup>[0]) {
  const at = setup(threads);
  await at.draw();
  await pass(15_000);
  return at;
}

test("a page opened again after a reload shows the last list at once", async () => {
  const kept = fakeSaved(fakeMail().saved());
  const { draw } = setup(undefined, kept);
  await draw();
  expect(all("agent-mail-chat-").length).toBeGreaterThan(0);
});

test("a top chat, asked for before anyone points at it", async () => {
  await opened();
  expect(await took(() => guest(2)().click(), topics)).toBeLessThanOrEqual(BUDGET_MS);
});

test("a chat further down, asked for while the pointer rests on it", async () => {
  const { mail } = await opened();
  expect(mail.asked.filter((each) => each.startsWith("threads:")).length).toBeLessThanOrEqual(8);
  expect(await lookAndPress(guest(30), topics)).toBeLessThanOrEqual(BUDGET_MS);
});

test("an ask, Team and New message", async () => {
  await opened(FAKE_THREADS as FakeThread[]);
  expect(await took(() => all("agent-mail-ask-")[0]!.click(), log)).toBeLessThanOrEqual(BUDGET_MS);
  const inbox = host.querySelector('[data-testid="agent-mail-rows"]')!.textContent;
  expect(await took(button("agent-mail-view-team"), () => all("agent-mail-chat-").length > 0 && host.querySelector('[data-testid="agent-mail-rows"]')!.textContent !== inbox)).toBeLessThanOrEqual(BUDGET_MS);
  expect(await took(button("agent-mail-new"), () => all("agent-mail-to-").length > 0)).toBeLessThanOrEqual(BUDGET_MS);
});

test("a thread that has just changed opens on what was held, and the new message lands in it", async () => {
  const { mail } = await opened();
  const row = guest(1);
  const chat = row().dataset["testid"]!;
  const thread = mail.threads.find((each) => `agent-mail-chat-${each.chat}` === chat)!;
  await act(async () => mail.arrive(thread.thread, "One more thing."));
  const same = () => host.querySelector<HTMLElement>(`[data-testid="${chat}"]`)!;
  expect(await took(() => same().click(), topics)).toBeLessThanOrEqual(BUDGET_MS);
  // Its topic was read ahead with its chat, so it opens on what was held.
  expect(await took(() => all("agent-mail-topic-")[0]!.click(), log)).toBeLessThanOrEqual(BUDGET_MS);
  await pass(3 * READ_MS);
  expect(host.querySelector('[data-testid="agent-mail-log"]')!.textContent).toContain("One more thing.");
});

test("Agent Mail opened again in the same visit, and the chat that was read in it", async () => {
  const saved = fakeSaved();
  const { draw } = setup(undefined, saved);
  await draw();
  await pass(15_000);
  await act(async () => guest(2)().click());
  await act(async () => root.unmount());
  root = createRoot(host);
  await draw();
  expect(all("agent-mail-chat-").length).toBeGreaterThan(0);
  expect(await took(() => guest(2)().click(), topics)).toBeLessThanOrEqual(BUDGET_MS);
});

test("a search shows what the page holds, then the server's answer in its place", async () => {
  await opened();
  await act(async () => button("agent-mail-find")());
  const field = host.querySelector<HTMLInputElement>('[data-testid="agent-mail-q"]')!;
  const type = (words: string) => () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const hits = () => all("agent-mail-hit-").map((each) => each.dataset["testid"]);
  expect(await took(type("mooring"), () => hits().length > 0)).toBeLessThanOrEqual(BUDGET_MS);
  const early = hits();
  // The server is still looking: the wait is there, quiet for its first second (UI guide, section 7).
  const looking = () => host.querySelector('[role="status"][aria-label="Looking"]');
  expect(looking()).not.toBeNull();
  await pass(3 * READ_MS);
  expect(hits().length).toBeGreaterThan(early.length);
  expect(hits()).toEqual(expect.arrayContaining(early));
  expect(looking()).toBeNull();
  expect(host.textContent).not.toContain("Looking");
  // Words nothing holds say so only once the server has looked.
  await act(async () => type("zzzz")());
  await pass(STEP_MS);
  expect(host.textContent).not.toContain("Nothing holds");
  await pass(3 * READ_MS);
  expect(host.textContent).toContain("Nothing holds “zzzz”");
});
