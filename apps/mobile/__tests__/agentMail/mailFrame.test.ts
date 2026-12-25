/**
 * @jest-environment jsdom
 *
 * MAIL OPENED BEFORE ITS CODE IS HERE DRAWS MAIL'S OWN FRAME, NEVER AN EMPTY PAGE (SUPA-430).
 *
 *  1. A computer: the list's column, the way back and the shared Loading, with its # after a second.
 *  2. A phone: the page's name, and the bar of tabs stays under it.
 *  3. A phone opening straight on a chat: a way back, and no bar, as the page itself has.
 *  4. New message pressed meanwhile is kept for the page, and dropped if Mail is left before it comes.
 *  5. With `app.no-empty-frame` off, today's empty slot.
 *
 * SABOTAGE: pass `undefined` as `lazyView`'s placeholder in `AgentMailPage.tsx` and 1, 2, 3 and 4 fail.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AgentMailPage } from "../../features/console/agentMail/AgentMailPage";
import { keepNewPress, takeNewPress } from "../../features/console/agentMail/data/pressedNew";
import { MAIL_HOME } from "../../features/console/mailPage/mailAddress";
import type { MailRoute } from "../../features/console/mailPage/MailRouteContext";
import { PhoneShellProvider, type PhoneShellApi } from "../../features/console/phoneShell/PhoneShellContext";
import { motion } from "../../features/design/tokens";

let mockOn = true;
jest.mock("../../features/flags/useFlag", () => ({
  useFlagOnceKnown: (flag: string) => flag === "app.no-empty-frame" && mockOn,
  useFlagWhereConnected: () => false,
  useFlagOrDefaultWhereConnected: () => true,
}));
// The page's code, on its way until the test lands it.
const mockLands: (() => void)[] = [];
jest.mock("../../features/app/lazyChunk", () => ({
  loadChunk: (load: () => Promise<unknown>) => new Promise((done) => mockLands.push(() => void load().then(done))),
}));
jest.mock("../../features/console/agentMail/live/LiveAgentMail", () => ({ LiveAgentMail: () => "the page" }));

let host: HTMLElement;
let root: Root;
const onClose = jest.fn();
type SetMailList = PhoneShellApi["setMailList"];
const setMailList = jest.fn<SetMailList>();

beforeEach(() => {
  jest.useFakeTimers();
  mockOn = true;
  keepNewPress(null);
  onClose.mockClear();
  setMailList.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});

const wide = (width: number) => {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  act(() => void window.dispatchEvent(new Event("resize")));
};
function open(width: number, address = MAIL_HOME, workspaceId = "w1"): void {
  wide(width);
  const route = { open: true, workspaceId, address } as unknown as MailRoute;
  const page = createElement(AgentMailPage, { route, compact: width < 600, onOpen: () => {}, onClose });
  const shell = { setMailList } as unknown as PhoneShellApi;
  act(() => root.render(width < 600 ? createElement(PhoneShellProvider, { value: shell }, page) : page));
}
const part = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const listNow = () => setMailList.mock.calls.at(-1)?.[0] ?? null;

test("1: on a computer, mail's columns with a way back, then the # after a second", () => {
  open(1440);
  expect(part("agent-mail-frame")).not.toBeNull();
  expect(host.textContent).toContain("Needs you");
  expect(part("agent-mail-loading")!.getAttribute("aria-label")).toBe("Loading your mail");
  expect(part("agent-mail-loading-spinner")).toBeNull();
  act(() => void jest.advanceTimersByTime(motion.loadingQuietMs));
  expect(part("agent-mail-loading-spinner")).not.toBeNull();
  act(() => part("agent-mail-back")!.click());
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("2: on a phone, the page's name, and the bar of tabs stays", () => {
  open(390);
  expect(host.textContent).toContain("Mail");
  expect(part("agent-mail-loading")).not.toBeNull();
  expect(listNow()).not.toBeNull();
});

test("2: the bar is asked for before the frame is drawn, so it never blinks off", () => {
  wide(390);
  let asked = -1;
  // Beside the page, and after it: what had been said by the time the browser may draw.
  const Drawn = () => {
    useLayoutEffect(() => void (asked = setMailList.mock.calls.length), []);
    return null;
  };
  const route = { open: true, workspaceId: "w1", address: MAIL_HOME } as unknown as MailRoute;
  const page = createElement(AgentMailPage, { route, compact: true, onOpen: () => {}, onClose });
  act(() => root.render(createElement(PhoneShellProvider, { value: { setMailList } as unknown as PhoneShellApi }, page, createElement(Drawn))));
  expect(asked).toBe(1);
});

test("3: a phone opening straight on a chat has a way back and no bar", () => {
  open(390, { ...MAIL_HOME, note: "inbox/mail/direct/a.md" });
  expect(part("agent-mail-back")).not.toBeNull();
  expect(setMailList).not.toHaveBeenCalled();
});

// The last test lands the page for good, so every other one is before it.
test("4: a New press is dropped if another workspace's mail is opened instead", () => {
  open(390);
  listNow()!("message");
  open(390, MAIL_HOME, "w2");
  expect(takeNewPress()).toBeNull();
});

test("5: with the switch off, the slot is empty and the bar goes, as today", () => {
  mockOn = false;
  open(390);
  expect(part("lazy-view-placeholder")).not.toBeNull();
  expect(part("agent-mail-frame")).toBeNull();
  expect(setMailList).not.toHaveBeenCalled();
});

test("4: New message pressed meanwhile waits for the page, and is dropped if Mail is left", async () => {
  open(390);
  listNow()!("group");
  await act(async () => {
    mockLands.at(-1)!();
    for (let at = 0; at < 10; at += 1) await Promise.resolve();
  });
  expect(host.textContent).toBe("the page");
  expect(takeNewPress()).toBe("group");
  keepNewPress("message");
  act(() => void jest.advanceTimersByTime(1));
  expect(takeNewPress()).toBeNull();
});
