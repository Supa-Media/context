/**
 * @jest-environment jsdom
 */

/**
 * Search in a chat's Done tab, as the approved drawing has it: the server finds the topic, by its subject or its words.
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `turn === asked.current` answering true → "an answer that comes late";
 *  2. the effect on `chat` not putting it away → "another chat";
 *  3. `find.more` not asked for more → "a page at a time";
 *  4. `takeFocus` always answering yes → "coming back";
 *  5. a failed page not said → "a next page that fails";
 *  6. `find.rows` not read by `TopicRows` → "by its words".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { useDoneFind, type DoneFind } from "../../../../packages/mail/screens/app/data/useDoneFind";
import type { MailApi, ThreadRow, ThreadsPage } from "../../../../packages/mail/screens/app/data/types";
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
const row = (who: string) => `agent-mail-chat-${chat(who)}`;
const type = async (words: string) => {
  const box = find("agent-mail-done-q") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle(200);
};
/** The subjects drawn, top to bottom. */
const drawn = () => [...document.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-topic-"]')].map((each) => each.getAttribute("aria-label")!.split(". ")[0]);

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

test("a done topic is found by its words, and the whole list is back when the search goes", async () => {
  await show();
  await press(row("marlow"));
  expect(find("agent-mail-done-find")).toBeNull();
  await press("agent-mail-topics-tab-done");
  const whole = drawn();
  expect(whole.length).toBeGreaterThan(1);
  await press("agent-mail-done-find");
  expect(document.activeElement).toBe(find("agent-mail-done-q"));
  await type("r");
  expect(drawn()).toEqual(whole);
  // Words of the message, which its subject does not hold.
  await type("lands friday");
  expect(drawn()).toEqual(["Rope order"]);
  expect(find("agent-mail-done-status")!.textContent).toBe("1 found");
  expect(mail.asked).toContain(`threads:${chat("marlow")}:closed:lands friday`);
  await type("giraffe");
  expect(drawn()).toEqual([]);
  expect(find("agent-mail-done-status")!.textContent).toBe("Nothing holds “giraffe”");
  await act(async () => void find("agent-mail-done-q")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await settle();
  expect(find("agent-mail-done-q")).toBeNull();
  expect(document.activeElement).toBe(find("agent-mail-done-find"));
  expect(drawn()).toEqual(whole);
});

test("a search that didn't answer says so, and goes again", async () => {
  await show();
  await press(row("marlow"));
  await press("agent-mail-topics-tab-done");
  await press("agent-mail-done-find");
  const { threads } = mail.api;
  mail.api.threads = async () => Promise.reject(new Error("offline"));
  await type("rope");
  expect(drawn()).toEqual([]);
  expect(document.body.textContent).toContain("That search didn’t load.");
  let land = () => {};
  mail.api.threads = async (...args) => (await new Promise<void>((done) => (land = done)), threads(...args));
  await act(async () => void [...document.querySelectorAll<HTMLElement>("*")].reverse().find((each) => each.textContent === "Try again")!.click());
  await settle(200);
  // Not the whole of Done while it is asked again, and not "Nothing holds" either.
  expect([drawn(), find("agent-mail-done-status")!.textContent]).toEqual([[], ""]);
  await act(async () => land());
  await settle();
  expect(drawn()).toEqual(["Rope order"]);
});

test("coming back from a topic it found keeps the search, and leaves the keyboard where it is", async () => {
  await show();
  await press(row("marlow"));
  await press("agent-mail-topics-tab-done");
  await press("agent-mail-done-find");
  await type("friday");
  await press(document.querySelector<HTMLElement>('[data-testid^="agent-mail-topic-"]')!.dataset.testid!);
  expect(find("agent-mail-done-q")).toBeNull();
  await press("agent-mail-to-topics");
  expect((find("agent-mail-done-q") as HTMLInputElement).value).toBe("friday");
  expect(document.activeElement).not.toBe(find("agent-mail-done-q"));
  expect(drawn()).toEqual(["Rope order"]);
});

/** The hook alone, over answers that come when the test says. */
function alone() {
  const calls: { q?: string; next?: string | null; land: (page: ThreadsPage) => void; fail: () => void }[] = [];
  const api: Pick<MailApi, "threads"> = { threads: (_, options = {}) => new Promise((land, fail) => calls.push({ q: options.q, next: options.next, land, fail: () => fail(new Error("offline")) })) };
  const now: { find: DoneFind } = { find: null as never };
  const Probe = ({ chat }: { chat: string | null }) => ((now.find = useDoneFind(api, chat)), null);
  const draw = (chat: string | null) => act(async () => root.render(createElement(Probe, { chat })));
  return { calls, now, draw };
}
const page = (topics: string[], next: string | null = null) => ({ threads: topics.map((thread) => ({ thread }) as ThreadRow), next, closed_count: 9, people: {} }) as ThreadsPage;
const said = (find: DoneFind) => find.rows?.map((each) => each.thread) ?? null;

test("an answer that comes late never replaces a newer one, and another chat starts with no search", async () => {
  const { calls, now, draw } = alone();
  await draw("a");
  await act(async () => now.find.toggle());
  await act(async () => now.find.type("rope"));
  await settle(200);
  await act(async () => now.find.type("ropes"));
  await settle(200);
  await act(async () => calls[1]!.land(page(["new"])));
  await act(async () => calls[0]!.land(page(["old"])));
  expect(said(now.find)).toEqual(["new"]);
  await draw("b");
  await draw("a");
  expect([now.find.on, now.find.q, now.find.rows]).toEqual([false, "", null]);
});

test("what it finds comes a page at a time", async () => {
  const { calls, now, draw } = alone();
  await draw("a");
  await act(async () => now.find.toggle());
  await act(async () => now.find.type("rope"));
  await settle(200);
  await act(async () => calls[0]!.land(page(["1", "2"], "c1")));
  await act(async () => now.find.more());
  await act(async () => now.find.more());
  expect(calls).toHaveLength(2);
  expect([calls[1]!.q, calls[1]!.next]).toEqual(["rope", "c1"]);
  await act(async () => calls[1]!.land(page(["2", "3"])));
  expect([said(now.find), now.find.whole]).toEqual([["1", "2", "3"], true]);
  await act(async () => now.find.more());
  expect(calls).toHaveLength(2);
});

test("a next page that fails says so, keeps what was found, and is asked again only by Try again", async () => {
  const { calls, now, draw } = alone();
  await draw("a");
  await act(async () => now.find.toggle());
  await act(async () => now.find.type("rope"));
  await settle(200);
  await act(async () => calls[0]!.land(page(["1"], "c1")));
  await act(async () => now.find.more());
  await act(async () => calls[1]!.fail());
  expect([said(now.find), now.find.stuck, now.find.loading]).toEqual([["1"], true, false]);
  await act(async () => now.find.more());
  expect(calls).toHaveLength(2);
  await act(async () => now.find.retry());
  await act(async () => calls[2]!.land(page(["2"])));
  expect([said(now.find), now.find.stuck]).toEqual([["1", "2"], false]);
});
