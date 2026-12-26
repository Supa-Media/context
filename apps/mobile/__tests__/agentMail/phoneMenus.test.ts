/**
 * @jest-environment jsdom
 */

/**
 * On a phone's tabs: a chat held has the menu a computer's three dots have, and an open topic's ••• is in its head.
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `onLongPress` not given to `PhoneRow` → "a chat held";
 *  2. `foot` not drawn by `PhoneMailList` → "a chat held";
 *  3. `more` not drawn by `PhoneChatHead` → "an open topic" and "an open chat";
 *  4. the ask rows not held → "a chat that waits on the reader";
 *  5. no OK on a line with no Undo → "what didn't happen".
 *  6. `chatMuted` not read by `ThreadPane` → "a muted chat that opens straight on its one topic";
 *  7. no `hush` when the chat changes → "what didn't happen".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../features/console/agentMail/MailApp";
import type { FakeMail } from "../../features/console/agentMail/fake/api";
import { chatOf, ME } from "../../features/console/agentMail/fake/people";
import { peopleMail } from "../../features/console/agentMail/fake/pinned";
import { NOT_MUTED } from "../../features/console/agentMail/data/quiet";
import { fakePorts } from "../../features/console/agentMail/fake/ports";
import { LONG_PRESS_MS } from "../../features/console/files/rowInteractionContract";
import { PhoneShellProvider, type PhoneShellApi } from "../../features/console/phoneShell/PhoneShellContext";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
let mail: FakeMail;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const REGATTA = [ME, "marlow", "quill"].join("--");
const settle = (ms = 30) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const press = async (id: string) => {
  // The whole press: a row that was held forgets that as the next press starts.
  await act(async () => {
    for (const type of ["mousedown", "mouseup"]) find(id)!.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
    find(id)!.click();
  });
  await settle();
};
const row = (who: string) => `agent-mail-chat-${chatOf(who, ME)}`;
const hold = async (id: string) => {
  const at = { bubbles: true, cancelable: true, button: 0, buttons: 1 };
  await act(async () => void find(id)!.dispatchEvent(new MouseEvent("mousedown", at)));
  await settle(LONG_PRESS_MS + 80);
  await act(async () => void find(id)!.dispatchEvent(new MouseEvent("mouseup", { ...at, buttons: 0 })));
  await settle();
};

beforeEach(async () => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  mail = peopleMail(0);
  for (const [key, value] of [["clientWidth", 390], ["clientHeight", 844]] as const) Object.defineProperty(document.documentElement, key, { configurable: true, value });
  const shell = { setMailList: () => {}, texTab: true, openTex: () => {} } as unknown as PhoneShellApi;
  await act(async () => {
    window.dispatchEvent(new Event("resize"));
    const page = createElement(MailApp, { ports: fakePorts(mail, { Tex: () => null }), onBack: () => {} });
    root.render(createElement(SafeAreaInsetsContext.Provider, { value: { top: 0, bottom: 0, left: 0, right: 0 } }, createElement(ThemeProvider, null, createElement(PhoneShellProvider, { value: shell }, page))));
  });
  await settle(60);
});
afterEach(() => {
  localStorage.clear();
  act(() => root.unmount());
  host.remove();
});

test("a chat held is pinned, moved or muted from its menu, and the list says so with Undo", async () => {
  await hold(row("isla"));
  expect([find("agent-mail-pin"), find("agent-mail-section"), find("agent-mail-chat-mute")].every((each) => each !== null)).toBe(true);
  await press("agent-mail-chat-mute");
  await settle();
  expect(mail.asked).toContain(`mute:${chatOf("isla", ME)}`);
  expect(find(row("isla"))!.getAttribute("aria-label")).toMatch(/Muted/);
  expect(find("agent-mail-pin-said")!.textContent).toBe("Isla is muted.Undo");
  await press("agent-mail-pin-undo");
  await settle();
  expect(find(row("isla"))!.getAttribute("aria-label")).not.toMatch(/Muted/);
});

test("a chat that waits on the reader has the same menu from its row", async () => {
  const ask = document.querySelector<HTMLElement>('[data-testid^="phone-mail-ask-"]')!.dataset.testid!;
  await hold(ask);
  await press("agent-mail-pin");
  expect(find("agent-mail-pin-said")!.textContent).toBe("Pinned.Undo");
  expect(mail.asked.some((each) => each.startsWith("pin:"))).toBe(true);
  await hold(ask);
  await press("agent-mail-chat-mute");
  await settle();
  expect(find(ask)!.getAttribute("aria-label")).toMatch(/, Muted$/);
});

test("what didn't happen is said until it is put away", async () => {
  mail.api.mute = async () => NOT_MUTED;
  await hold(row("isla"));
  await press("agent-mail-chat-mute");
  expect(find("agent-mail-pin-said")!.textContent).toBe(`${NOT_MUTED}OK`);
  await press("agent-mail-pin-undo");
  expect(find("agent-mail-pin-said")).toBeNull();
  // Said in one open chat, it does not wait in the next.
  await press(`agent-mail-chat-${REGATTA}`);
  await press("agent-mail-chat-more");
  await press("agent-mail-chat-mute");
  expect(find("agent-mail-pin-said")!.textContent).toBe(`${NOT_MUTED}OK`);
  await press("agent-mail-to-list");
  await press(row("isla"));
  expect(find("agent-mail-pin-said")).toBeNull();
});

test("a muted chat that opens straight on its one topic has the bell in that head", async () => {
  await hold(row("isla"));
  await press("agent-mail-chat-mute");
  await settle();
  await press(row("isla"));
  expect(find("agent-mail-to-topics")).not.toBeNull();
  expect(find("agent-mail-head-muted")).not.toBeNull();
});

test("an open chat has the menu in its head, with no holding, and its name still opens who they are", async () => {
  await press(`agent-mail-chat-${REGATTA}`);
  expect(find("agent-mail-chat-more")!.getAttribute("aria-haspopup")).toBe("menu");
  await press("agent-mail-chat-more");
  await press("agent-mail-section");
  await press("agent-mail-section-new");
  const box = document.querySelector<HTMLInputElement>('[data-testid^="agent-mail-section-name"]');
  expect(box).not.toBeNull();
  await act(async () => void box!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await settle();
  await press("agent-mail-who");
  expect(find("agent-mail-details")).not.toBeNull();
  // From a chat that opens straight on its one topic, this is the way to the same menu.
  await press("agent-mail-chat-more");
  await press("agent-mail-chat-mute");
  await settle();
  expect(mail.asked).toContain(`mute:${REGATTA}`);
  expect(find("agent-mail-pin-said")!.textContent).toBe("Regatta week is muted.Undo");
  await press("agent-mail-details-close");
  expect(find("agent-mail-head-muted")).not.toBeNull();
});

test("an open topic's ••• is in its head beside Mark done, and mutes it there", async () => {
  await press(document.querySelector<HTMLElement>('[data-testid^="phone-mail-ask-"]')!.dataset.testid!);
  expect(find("agent-mail-close")).not.toBeNull();
  await press("agent-mail-topic-more");
  expect(find("agent-mail-topic-hand")).not.toBeNull();
  await press("agent-mail-topic-mute");
  await settle();
  expect(mail.asked.some((each) => each.startsWith("mute:"))).toBe(true);
  expect(find("agent-mail-ask-said")!.textContent).toContain("Muted.");
  expect(find("agent-mail-head-muted")).not.toBeNull();
});
