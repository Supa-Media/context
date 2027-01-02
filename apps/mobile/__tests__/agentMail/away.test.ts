/**
 * @jest-environment jsdom
 */

/**
 * Agent Mail in a tab nobody can see (`packages/mail/screens/app/data/store.ts` `away`, `useMailStore.ts`), over made-up mail.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - drop the `isAway` checks in `hear` and "reads nothing" fails;
 *  - drop the one in `refresh` and "a poll" fails;
 *  - drop the refresh in `away` and "read once" fails;
 *  - drop `missedAway` and "nothing arrived" fails;
 *  - drop the `isAway` check in `PacedReads` and "a list resting" fails.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LIVE_REST_MS } from "../../../../packages/mail/screens/app/data/pacedReads";
import { POLL_MS, type MailStore } from "../../../../packages/mail/screens/app/data/store";
import { useMailStore } from "../../../../packages/mail/screens/app/data/useMailStore";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_THREADS } from "../../../../packages/mail/screens/app/fake/mail";
import { chatOf, ME } from "../../../../packages/mail/screens/app/fake/people";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const THREAD = FAKE_THREADS[0]!.thread;
const NEWS = { t: "mail" as const, chat: chatOf("marlow", ME), thread: THREAD, what: "message" as const, at: new Date().toISOString() };

let root: Root;
let store: MailStore;
let mail: FakeMail;
let reads: string[];
const settle = () => act(async () => {
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
});
async function tab(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  await settle();
}
async function hear(frame: Parameters<FakeMail["push"]>[0]) {
  await act(async () => void mail.push(frame));
  await settle();
}

beforeEach(async () => {
  jest.useFakeTimers();
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  mail = fakeMail();
  reads = [];
  const { chats, asks, thread } = mail.api;
  mail.api.chats = (view, next) => (reads.push(view), chats(view, next));
  mail.api.asks = (next) => (reads.push("asks"), asks(next));
  mail.api.thread = (id, next) => (reads.push("thread"), thread(id, next));
  function Page() {
    store = useMailStore(mail.api, mail.live, null, ME).store;
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Page)));
  await settle();
  await act(async () => void jest.advanceTimersByTime(2_000));
  await settle();
  reads.length = 0;
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
});

test("behind another tab it reads nothing for what arrives, and in front again everything is read once", async () => {
  await tab("hidden");
  for (let i = 0; i < 5; i += 1) await hear(NEWS);
  await hear({ t: "asks", counts: { you: 9, directs: 0, team: 0 } });
  expect(reads).toEqual([]);
  expect(store.get().asks.counts?.you).toBe(9);
  await tab("visible");
  expect(reads.sort()).toEqual(["asks", "inbox"]);
  reads.length = 0;
  await hear(NEWS);
  expect(reads).toContain("inbox");
});

test("a poll and a socket that is back wait too", async () => {
  await tab("hidden");
  await hear({ t: "not_served" });
  await act(async () => void jest.advanceTimersByTime(POLL_MS * 3));
  await hear({ t: "back" });
  expect(reads).toEqual([]);
  await tab("visible");
  expect(reads.sort()).toEqual(["asks", "inbox"]);
});

test("a list resting as the tab goes behind another is not read there, and is read once in front again", async () => {
  await hear(NEWS);
  await hear(NEWS);
  reads.length = 0;
  await tab("hidden");
  await act(async () => void jest.advanceTimersByTime(LIVE_REST_MS * 2));
  await settle();
  expect(reads).toEqual([]);
  await tab("visible");
  expect(reads.sort()).toEqual(["asks", "inbox"]);
});

test("where nothing arrived, coming back reads nothing", async () => {
  await tab("hidden");
  await tab("visible");
  expect(reads).toEqual([]);
});
