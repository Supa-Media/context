/**
 * @jest-environment jsdom
 */

/**
 * Mute, and Mark as unread for a whole chat, from the menus the approved drawings have them in (boards 11 and 13).
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. the lists not read again in `quietActs` → "a chat muted";
 *  2. `onUnread` offered on an unread chat → "already unread";
 *  3. `mayQuiet` answering true → "no mail in it yet";
 *  4. the thread left out of what `OpenTopicMenu` mutes → "one topic".
 *  5. the open topic not left in `quietActs` → "the topic on screen";
 *  6. `acts.did` not called → "one topic".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { mayQuiet } from "../../../../packages/mail/screens/app/data/quiet";
import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import type { FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { chatOf, ME } from "../../../../packages/mail/screens/app/fake/people";
import { peopleMail } from "../../../../packages/mail/screens/app/fake/pinned";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
let mail: FakeMail;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = (ms = 30) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const press = async (id: string) => {
  await act(async () => void find(id)!.click());
  await settle();
};

const chat = (who: string) => chatOf(who, ME);
const row = (who: string) => find(`agent-mail-chat-${chat(who)}`)!;
const more = (who: string) => press(`agent-mail-more-${chat(who)}`);
const bold = (who: string) => row(who).getAttribute("aria-label")!;

async function show() {
  mail = peopleMail(0);
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1400 });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  await act(async () => {
    window.dispatchEvent(new Event("resize"));
    root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail, { Tex: () => null }), onBack: () => {} })));
  });
  await settle();
}

beforeEach(() => {
  // A mouse, which the three dots are for.
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }) });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  delete (window as { matchMedia?: unknown }).matchMedia;
  localStorage.clear();
  act(() => root.unmount());
  host.remove();
});

test("a chat muted is no longer new, says so, and Undo ends it", async () => {
  await show();
  expect(bold("isla")).toContain("unread");
  await more("isla");
  expect(find("agent-mail-chat-mute")!.textContent).toContain("Mute");
  await press("agent-mail-chat-mute");
  await settle();
  expect(mail.asked).toContain(`mute:${chat("isla")}`);
  expect(bold("isla")).toMatch(/Muted$/);
  expect(bold("isla")).not.toContain("unread");
  expect(find("agent-mail-pin-said")!.textContent).toContain("Isla is muted.");
  await press("agent-mail-pin-undo");
  await settle();
  expect(bold("isla")).toContain("unread");
  expect(bold("isla")).not.toContain("Muted");
});

test("one that would not mute says so, and is as it was", async () => {
  await show();
  mail.api.mute = async () => "That conversation isn't here any more, or you can't open it.";
  await more("isla");
  await press("agent-mail-chat-mute");
  expect(find("agent-mail-pin-said")!.textContent).toContain("isn't here any more");
  expect(bold("isla")).not.toContain("Muted");
});

test("a read chat is marked unread by its newest open topic, and one already unread is not offered it", async () => {
  await show();
  await more("isla");
  expect(find("agent-mail-chat-unread")).toBeNull();
  await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await show();
  expect(bold("marlow")).not.toContain("unread");
  await more("marlow");
  await press("agent-mail-chat-unread");
  await settle();
  expect(mail.asked.some((each) => each.startsWith("unread:"))).toBe(true);
  expect(bold("marlow")).toContain("unread");
});

test("a chat marked unread by the topic on screen leaves that topic, which would be read again", async () => {
  await show();
  await press(`agent-mail-chat-${chat("marlow")}`);
  await press(document.querySelector<HTMLElement>('[data-testid^="agent-mail-topic-"]')!.dataset.testid!);
  expect(find("agent-mail-thread")).not.toBeNull();
  await more("marlow");
  await press("agent-mail-chat-unread");
  await settle();
  expect(find("agent-mail-thread")).toBeNull();
  expect(bold("marlow")).toContain("unread");
});

test("a chat with no mail in it yet has nothing to mute", () => {
  const base = { chat: "c", with: [], title: null, section: "others" as const, waiting_on_you: false, unread: false };
  expect([mayQuiet({ ...base, last_at: "" }), mayQuiet({ ...base, last_at: "2026-06-16T10:00:00Z" })]).toEqual([false, true]);
});

test("one topic muted from its own menu: that one alone, and the menu then unmutes it", async () => {
  await show();
  await press(`agent-mail-chat-${chat("marlow")}`);
  await press(document.querySelector<HTMLElement>('[data-testid^="agent-mail-topic-"]')!.dataset.testid!);
  await press("agent-mail-topic-more");
  await press("agent-mail-topic-mute");
  await settle();
  const [asked] = mail.asked.filter((each) => each.startsWith("mute:"));
  expect(mail.threads.some((each) => `mute:${each.thread}` === asked)).toBe(true);
  expect(find("agent-mail-ask-said")!.textContent).toContain("Muted. What waits on you still shows.");
  expect(find("agent-mail-thread")!.querySelector('[aria-label="Muted"]')).not.toBeNull();
  await press("agent-mail-topic-more");
  expect(find("agent-mail-topic-mute")!.textContent).toContain("Unmute");
  await press("agent-mail-ask-undo");
  await settle();
  expect(find("agent-mail-thread")!.querySelector('[aria-label="Muted"]')).toBeNull();
});
