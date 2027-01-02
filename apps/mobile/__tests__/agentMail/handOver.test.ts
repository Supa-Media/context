/**
 * @jest-environment jsdom
 */

/**
 * Handing the open topic to somebody else from its ••• (approved drawing, board 13), and the two other things in it.
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `inIt` dropped from `takers` → "who it can go to";
 *  2. the button enabled with nobody picked → "nobody picked";
 *  3. `kept` treated as null → "still open";
 *  4. `handedTo` answering null → "says who has it";
 *  5. `onGone` dropped after Mark as unread → "unread";
 *  6. the held-key and catching-up check dropped → "Return picks".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import type { FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import type { MailParty } from "../../../../packages/mail/screens/app/data/types";
import { handedTo } from "../../../../packages/mail/screens/app/data/words";
import { chatOf, ME } from "../../../../packages/mail/screens/app/fake/people";
import { peopleMail } from "../../../../packages/mail/screens/app/fake/pinned";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { takers } from "../../../../packages/mail/screens/app/parts/HandOver";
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
const options = () => [...document.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-hand-"][role="radio"]')];

async function openTopic(): Promise<{ thread: string; chat: string }> {
  mail = peopleMail(0);
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1400 });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  await act(async () => {
    window.dispatchEvent(new Event("resize"));
    root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail, { Tex: () => null }), onBack: () => {} })));
  });
  await settle();
  const each = mail.threads.find((one) => one.chat.split("--").includes(ME) && one.closed !== true && find(`agent-mail-chat-${one.chat}`) !== null)!;
  await press(`agent-mail-chat-${each.chat}`);
  await press(document.querySelector<HTMLElement>('[data-testid^="agent-mail-topic-"]')!.dataset.testid!);
  const thread = mail.asked.length > 0 ? mail.threads.find((one) => one.chat === each.chat && document.querySelector('[data-testid="agent-mail-thread"]')!.getAttribute("aria-label") === one.topic)! : each;
  return { thread: thread.thread, chat: thread.chat };
}
const openPicker = async () => {
  await press("agent-mail-topic-more");
  await press("agent-mail-topic-hand");
};

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  localStorage.clear();
  act(() => root.unmount());
  host.remove();
});

test("who it can go to: anybody a message can, but the reader and whoever is in it, the reader's own people first", () => {
  const party = (id: string, more: Partial<MailParty> = {}): MailParty => ({ id, name: id, seat: "Lead", kind: "bot", ...more });
  const found = [party("a"), party("me"), party("in"), party("b"), party("app", { kind: "app" as MailParty["kind"] }), party("mine")];
  expect(takers(found, { me: "me", inIt: [party("in")], yours: new Set(["mine"]) }).map((each) => each.id)).toEqual(["mine", "a", "b"]);
});

test("a close says who has it and where, and any other close is left alone", () => {
  expect(handedTo("Handed to Fern (answer: https://app.example/mail/ws/a.md?thread=t_1)")).toEqual({ name: "Fern", href: "https://app.example/mail/ws/a.md?thread=t_1" });
  expect(handedTo("Handed to Fern")).toEqual({ name: "Fern", href: null });
  expect(handedTo("Handed to Fern\nand then some")).toBeNull();
  expect(handedTo("Handed to Fern (answer: javascript:alert(1))")?.href ?? null).toBeNull();
  expect(handedTo("Done. Handed to Fern")).toBeNull();
});

test("nobody picked, nothing to press; picked, it says what that means, hands it over, stays, and says who has it", async () => {
  const { thread, chat } = await openTopic();
  await openPicker();
  expect(options().length).toBeGreaterThan(1);
  expect(options().some((each) => chat.split("--").some((id) => each.dataset.testid === `agent-mail-hand-${id}`))).toBe(false);
  expect(find("agent-mail-hand-do")!.getAttribute("aria-disabled")).toBe("true");
  const to = options()[0]!;
  await press(to.dataset.testid!);
  expect(to.getAttribute("aria-checked")).toBe("true");
  expect(find("agent-mail-hand")!.textContent).toMatch(/gets the whole topic and answers from here\. You can still read it\./);
  await press("agent-mail-hand-do");
  expect(find("agent-mail-hand")).toBeNull();
  expect(mail.threads.find((each) => each.thread === thread)!.closed).toBe(true);
  const made = mail.threads[mail.threads.length - 1]!;
  expect(made.chat).toBe(chatOf(ME, to.dataset.testid!.replace("agent-mail-hand-", "")));
  expect(find("agent-mail-handed")!.textContent).toMatch(/^You handed this to .+ at \d/);
  expect(find("agent-mail-topic-more")).toBeNull();
});

test("one that would not go says why, still open with who was picked", async () => {
  await openTopic();
  await openPicker();
  mail.api.hand = async () => ({ ok: false, problem: "This topic is private, so nobody else could open it." });
  await press(options()[0]!.dataset.testid!);
  await press("agent-mail-hand-do");
  expect(find("agent-mail-hand-problem")!.textContent).toBe("This topic is private, so nobody else could open it.");
  expect(options()[0]!.getAttribute("aria-checked")).toBe("true");
});

test("one that went but is still open here says so, and can't be handed over twice", async () => {
  await openTopic();
  await openPicker();
  mail.api.hand = async () => ({ ok: true, chat: "pos-x", open: true });
  await press(options()[0]!.dataset.testid!);
  await press("agent-mail-hand-do");
  expect(find("agent-mail-hand")!.textContent).toContain("still open here");
  expect(find("agent-mail-hand-do")).toBeNull();
  await press("agent-mail-hand-ok");
  expect(find("agent-mail-hand")).toBeNull();
});

test("closed before the answer, it still says what came of it", async () => {
  await openTopic();
  await openPicker();
  let answer: (said: { ok: false; problem: string }) => void = () => {};
  mail.api.hand = () => new Promise((done) => void (answer = done));
  await press(options()[0]!.dataset.testid!);
  await press("agent-mail-hand-do");
  await act(async () => void find("agent-mail-hand-q")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await settle();
  expect(find("agent-mail-hand")).toBeNull();
  answer({ ok: false, problem: "It may have been handed over." });
  await settle();
  await press("agent-mail-to-topics");
  expect(find("agent-mail-not-done")!.textContent).toContain("It may have been handed over.");
});

test("the arrows move the choice from the search", async () => {
  await openTopic();
  await openPicker();
  const field = find("agent-mail-hand-q")!;
  await act(async () => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })));
  expect(options()[0]!.getAttribute("aria-checked")).toBe("true");
});

test("Return picks the first, then hands it over, but never while the search is catching up or the key is held", async () => {
  await openTopic();
  await openPicker();
  const said: string[] = [];
  mail.api.hand = async ({ name }) => (said.push(name), { ok: false, problem: "No" });
  const field = find("agent-mail-hand-q")! as HTMLInputElement;
  const enter = async (repeat = false) => {
    await act(async () => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true })));
    await settle();
  };
  const type = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, words);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  await enter();
  expect(options()[0]!.getAttribute("aria-checked")).toBe("true");
  await enter(true);
  await type("zz");
  await enter();
  expect(said).toEqual([]);
  await type("");
  await settle();
  await enter();
  expect(said).toHaveLength(1);
});

test("Mark as unread goes back to the list, where the topic is unread", async () => {
  const { thread } = await openTopic();
  await press("agent-mail-topic-more");
  await press("agent-mail-topic-unread");
  expect(find("agent-mail-thread")).toBeNull();
  expect(mail.asked).toContain(`unread:${thread}`);
});
