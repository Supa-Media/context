/**
 * @jest-environment jsdom
 */

/**
 * Archive and Remind me later on every open topic, whoever it waits on (Dev2, 2026-12-30), for the reader alone
 * (`packages/mail/screens/app/data/aside.ts`, `asides.ts`).
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `onArchive` drawn only where the reader may end it → "every open topic";
 *  2. `going` left out of `over` in `asides.ts` → "a read that lands meanwhile";
 *  3. the draw back in `put` dropped → "would not archive";
 *  4. `asksAside` putting an archived topic's ask off → "keeps its ask";
 *  5. the `DOUBLE_MS` guard in `Topics.tsx` dropped → "a double press";
 *  6. `threads` left out of `firstBack` → "comes back by itself";
 *  7. `row.archived` left out of `quiet` in `Topics.tsx` → "in Done it is quiet";
 *  8. `tell` in `asides.ts` calling at once → "an undo is told";
 *  9. `going` kept until after the last read in `put` → "a message that lands";
 * 10. `backIn` left out of the deadline in `store.ts` → "a chat that was not opened";
 * 11. `kept` left out of `over` in `asides.ts` → "between an archive and its undo";
 * 12. `keepFocus` left out of `notNow` or `put` in `Topics.tsx`, or `shutWhen` in `TopicMenu.tsx`, or `escapes` in `LaterMenu.tsx`, or the `undoing` keep in `useAskActs.ts` → "never left nowhere".
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailStore } from "../../../../packages/mail/screens/app/data/store";
import { useAskActs, type AskActs } from "../../../../packages/mail/screens/app/parts/useAskActs";
import { firstBack } from "../../../../packages/mail/screens/app/data/later";
import { threadLine } from "../../../../packages/mail/screens/app/data/words";
import { Wire } from "../../../../packages/mail/screens/app/live/wire";
import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_NOW, FAKE_THREADS } from "../../../../packages/mail/screens/app/fake/mail";
import { ME, PEOPLE } from "../../../../packages/mail/screens/app/fake/people";
import { ANSWER_THREADS } from "../../../../packages/mail/screens/app/fake/answers";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { ThemeProvider } from "../../features/design/theme";

const CHAT = FAKE_THREADS.find((each) => each.topic.startsWith("Which timber"))!.chat;
const OPEN = FAKE_THREADS.filter((each) => each.chat === CHAT && each.closed !== true);
const MINE = OPEN.find((each) => each.waiting_on === ME)!;
const THEIRS = OPEN.find((each) => each.waiting_on !== ME)!;

let root: Root;
let host: HTMLElement;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
const pause = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
async function press(id: string) {
  const node = find(id);
  if (node === null) throw new Error(`nothing to press: ${id}`);
  await act(async () => void node.click());
  await settle();
}
async function show(width = 1400, mail: FakeMail = fakeMail()) {
  const pointer = width > 600;
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({ matches: pointer && query.includes("pointer: fine"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(mail), onBack: () => {} }))));
  await settle();
  await press(`agent-mail-chat-${CHAT}`);
  return mail;
}
const row = (thread: string) => find(`agent-mail-topic-${thread}`);
const said = () => find("agent-mail-ask-said")?.textContent ?? null;
const count = (tab: "open" | "done") => Number(/\d+/.exec(find(`agent-mail-topics-tab-${tab}`)!.textContent!)![0]);

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("on the page", () => {
  test("every open topic has Remind me later and then Archive as its last keys, whoever it waits on", async () => {
    await show();
    expect(OPEN.length).toBeGreaterThan(1);
    for (const { thread } of OPEN) {
      const keys = [...find(`agent-mail-pick-${thread}`)!.nextElementSibling!.children].map((each) => (each as HTMLElement).dataset.testid);
      expect(keys.slice(-2)).toEqual([`agent-mail-later-${thread}`, `agent-mail-archive-${thread}`]);
    }
    await press("agent-mail-topics-tab-done");
    const done = FAKE_THREADS.find((each) => each.chat === CHAT && each.closed === true)!;
    expect(row(done.thread)).not.toBeNull();
    expect(find(`agent-mail-back-${done.thread}`)).toBeNull();
    expect(find(`agent-mail-archive-${done.thread}`)).toBeNull();
  });
  test("one the reader answered, which only its asker can accept, has them too, and what still stands is said in Done", async () => {
    const waits = ANSWER_THREADS.find((each) => each.waiting_on === "marlow")!;
    await show(1400, fakeMail({ threads: ANSWER_THREADS }));
    // Nothing here is theirs to end (`ends` is null), which left the row with one key.
    expect(find(`agent-mail-done-${waits.thread}`)).toBeNull();
    expect(find(`agent-mail-later-${waits.thread}`)).not.toBeNull();
    await press(`agent-mail-archive-${waits.thread}`);
    await press("agent-mail-topics-tab-done");
    expect(row(waits.thread)!.textContent).toContain("Archived. Waiting for Marlow to accept");
  });
  test("archiving one takes it from Open with Undo, and in Done it is quiet, says what stands, and comes back from its key", async () => {
    const mail = await show();
    const [open, done] = [count("open"), count("done")];
    await press(`agent-mail-archive-${THEIRS.thread}`);
    expect(row(THEIRS.thread)).toBeNull();
    expect([count("open"), count("done")]).toEqual([open - 1, done + 1]);
    expect(said()).toBe("Archived.Undo");
    // Nothing was closed for anybody else.
    expect(mail.threads.find((each) => each.thread === THEIRS.thread)!.closed).not.toBe(true);
    expect(mail.asked.filter((each) => each === "close")).toEqual([]);
    await press("agent-mail-ask-undo");
    expect(row(THEIRS.thread)).not.toBeNull();
    expect(said()).toBe("Back in Open.");
    await pause(420);
    await press(`agent-mail-archive-${THEIRS.thread}`);
    await press("agent-mail-topics-tab-done");
    expect(row(THEIRS.thread)!.textContent).toContain("Archived");
    expect(find(`agent-mail-pick-${THEIRS.thread}`)).toBeNull();
    expect(find(`agent-mail-archive-${THEIRS.thread}`)).toBeNull();
    await press(`agent-mail-back-${THEIRS.thread}`);
    expect(row(THEIRS.thread)).toBeNull();
    expect([count("open"), count("done")]).toEqual([open, done]);
    expect(said()).toBe("Back in Open.Undo");
    await press("agent-mail-ask-undo");
    expect(row(THEIRS.thread)!.textContent).toContain("Archived");
    expect(said()).toBe("Archived.");
  });
  test("an archived ask of the reader's still waits in Needs you, and a message brings its topic back", async () => {
    const mail = await show();
    await press(`agent-mail-archive-${MINE.thread}`);
    expect(row(MINE.thread)).toBeNull();
    await press("agent-mail-asks");
    expect(find(`agent-mail-ask-ob-${MINE.thread}`)).not.toBeNull();
    await press(`agent-mail-chat-${CHAT}`);
    expect(row(MINE.thread)).toBeNull();
    await act(async () => mail.arrive(MINE.thread, "Any news on this?"));
    await settle();
    expect(row(MINE.thread)).not.toBeNull();
  });
  test("one that waits on somebody else is put off too, and stays in Open saying when it is back", async () => {
    await show();
    await press(`agent-mail-later-${THEIRS.thread}`);
    await press("menu-item-later:tomorrow");
    expect(row(THEIRS.thread)!.textContent).toContain("Comes back tomorrow at 9:00 AM.");
    await press(`agent-mail-later-${THEIRS.thread}`);
    await press("menu-item-later:back");
    expect(row(THEIRS.thread)!.textContent).not.toContain("Comes back");
    expect(said()).toBe("Reminder removed.Undo");
  });
  describe("the keyboard is never left nowhere", () => {
    const on = () => (document.activeElement as HTMLElement | null)?.dataset.testid ?? null;
    /** A key, then the press it makes, and time for what it closed to hand the focus on. */
    async function enter(id: string) {
      await act(async () => {
        find(id)!.focus();
        find(id)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      await press(id);
      await pause(120);
    }
    const escape = async () => {
      await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      await pause(120);
    };
    const theirs = [`agent-mail-later-${THEIRS.thread}`, `agent-mail-topic-${THEIRS.thread}`];
    test("a row's time box, closed or used, and an undone reminder leave it on the row", async () => {
      await show();
      await enter(`agent-mail-later-${THEIRS.thread}`);
      await enter("menu-item-custom");
      expect(find("agent-mail-ask-later")!.textContent).toBe("Set reminder");
      await act(async () => find("agent-mail-ask-when")!.focus());
      await escape();
      expect(find("agent-mail-ask-when")).toBeNull();
      expect(theirs).toContain(on());
      await enter(`agent-mail-later-${THEIRS.thread}`);
      await enter("menu-item-custom");
      await enter("agent-mail-ask-later");
      expect(row(THEIRS.thread)!.textContent).toContain("Comes back");
      expect(theirs).toContain(on());
      await enter("agent-mail-ask-undo");
      expect(theirs).toContain(on());
    });
    test("the bar's: Escape closes the box and keeps what is picked, and a time leaves it on a row", async () => {
      await show();
      for (const { thread } of [THEIRS, MINE]) await press(`agent-mail-pick-${thread}`);
      await enter("agent-mail-topics-later");
      await enter("menu-item-custom");
      await act(async () => find("agent-mail-ask-when")!.focus());
      await escape();
      expect(find("agent-mail-ask-when")).toBeNull();
      expect(on()).toBe("agent-mail-topics-later");
      await enter("agent-mail-topics-later");
      await enter("menu-item-later:tomorrow");
      expect(find("agent-mail-topics-later")).toBeNull();
      expect([THEIRS, MINE].flatMap(({ thread }) => [`agent-mail-later-${thread}`, `agent-mail-topic-${thread}`])).toContain(on());
    });
    test("Escape from the box's own button closes the box alone", async () => {
      await show();
      await press(`agent-mail-pick-${THEIRS.thread}`);
      await enter("agent-mail-topics-later");
      await enter("menu-item-custom");
      await act(async () => find("agent-mail-ask-later")!.focus());
      await escape();
      expect(find("agent-mail-ask-when")).toBeNull();
      expect(on()).toBe("agent-mail-topics-later");
    });
    test("Undo over the open topic leaves it there, and takes it from nowhere afterwards", async () => {
      await show();
      await press(`agent-mail-topic-${THEIRS.thread}`);
      await enter("agent-mail-topic-more");
      await enter("agent-mail-topic-later");
      await enter("menu-item-later:tomorrow");
      await enter("agent-mail-ask-undo");
      expect(on()).toBe("agent-mail-topic-more");
      const other = FAKE_THREADS.find((each) => each.chat !== CHAT && find(`agent-mail-chat-${each.chat}`) !== null)!.chat;
      await enter(`agent-mail-chat-${other}`);
      expect(on()).toBe(`agent-mail-chat-${other}`);
    });
    test("Undo from the other tab leaves it on the tab showing", async () => {
      await show();
      await enter(`agent-mail-archive-${THEIRS.thread}`);
      await press("agent-mail-topics-tab-done");
      await enter("agent-mail-ask-undo");
      expect(on()).toBe("agent-mail-topics-tab-done");
      await press("agent-mail-topics-tab-open");
      await enter(`agent-mail-later-${MINE.thread}`);
      await enter("menu-item-later:tomorrow");
      await press("agent-mail-topics-tab-done");
      await enter("agent-mail-ask-undo");
      expect(on()).toBe("agent-mail-topics-tab-done");
    });
    test("archiving one opened from Needs you says so there, with Undo, and stays on its ask", async () => {
      await show();
      await press("agent-mail-asks");
      const ask = `agent-mail-ask-ob-${MINE.thread}`;
      await press(ask);
      await enter("agent-mail-topic-more");
      await enter("agent-mail-topic-archive");
      expect(said()).toBe("Archived.Undo");
      expect(on()).toBe(ask);
      await enter("agent-mail-ask-undo");
      expect(said()).toBe("Back in Open.");
      expect(on()).toBe(ask);
    });
    test("Undo over an open done topic leaves it on the page", async () => {
      await show();
      const done = FAKE_THREADS.find((each) => each.chat === CHAT && each.closed === true)!;
      await enter(`agent-mail-archive-${THEIRS.thread}`);
      await press("agent-mail-topics-tab-done");
      await press(`agent-mail-topic-${done.thread}`);
      await enter("agent-mail-ask-undo");
      expect(["agent-mail-to-topics", "agent-mail-hide"]).toContain(on());
    });
    test("the open topic's: Escape leaves it on its menu's key", async () => {
      await show();
      await press(`agent-mail-topic-${THEIRS.thread}`);
      await enter("agent-mail-topic-more");
      await enter("agent-mail-topic-later");
      await enter("menu-item-custom");
      await act(async () => find("agent-mail-ask-when")!.focus());
      await escape();
      expect(find("agent-mail-topic-when")).toBeNull();
      expect(on()).toBe("agent-mail-topic-more");
    });
  });
  test("the bar archives every picked one, and Undo puts each back as it was", async () => {
    await show();
    await press(`agent-mail-later-${THEIRS.thread}`);
    await press("menu-item-later:tomorrow");
    await press(`agent-mail-pick-${THEIRS.thread}`);
    await press(`agent-mail-pick-${MINE.thread}`);
    await press("agent-mail-topics-archive");
    expect([row(THEIRS.thread), row(MINE.thread)]).toEqual([null, null]);
    expect(said()).toBe("2 archived.Undo");
    await press("agent-mail-ask-undo");
    expect(row(MINE.thread)!.textContent).not.toContain("Comes back");
    expect(row(THEIRS.thread)!.textContent).toContain("Comes back tomorrow at 9:00 AM.");
    expect(said()).toBe("2 back in Open.");
  });
  test("a double press archives one, not the row that came under the pointer", async () => {
    await show();
    await act(async () => void find(`agent-mail-archive-${THEIRS.thread}`)!.click());
    await act(async () => void find(`agent-mail-archive-${MINE.thread}`)!.click());
    await settle();
    expect(row(THEIRS.thread)).toBeNull();
    expect(row(MINE.thread)).not.toBeNull();
  });
  test("a double press on Bring back brings one back, and a found one goes back with its own words", async () => {
    await show();
    for (const { thread } of [THEIRS, MINE]) {
      await press(`agent-mail-archive-${thread}`);
      await pause(420);
    }
    await press("agent-mail-topics-tab-done");
    await act(async () => void find(`agent-mail-back-${THEIRS.thread}`)!.click());
    await act(async () => void find(`agent-mail-back-${MINE.thread}`)!.click());
    await settle();
    expect(row(THEIRS.thread)).toBeNull();
    expect(row(MINE.thread)).not.toBeNull();
  });
  test("one the server would not archive is back where it was, with why", async () => {
    const mail = fakeMail();
    mail.api.aside = async () => Promise.reject(new Error("no network"));
    await show(1400, mail);
    const open = count("open");
    // Nor can anything be read again, so the page puts it back itself.
    mail.api.threads = async () => Promise.reject(new Error("no network"));
    await press(`agent-mail-archive-${THEIRS.thread}`);
    expect(row(THEIRS.thread)).not.toBeNull();
    expect(count("open")).toBe(open);
    expect(find("agent-mail-not-done")!.textContent).toContain(`“${THEIRS.topic}” isn’t archived. Try again in a moment.`);
    expect(said()).toBeNull();
  });
  test("the open topic's menu has both, whoever it waits on, and Archive goes back to the list", async () => {
    await show();
    await press(`agent-mail-topic-${THEIRS.thread}`);
    await press("agent-mail-topic-more");
    expect(find("agent-mail-topic-later")).not.toBeNull();
    await press("agent-mail-topic-archive");
    expect(find("agent-mail-topic-more")).toBeNull();
    expect(row(THEIRS.thread)).toBeNull();
    await press("agent-mail-topics-tab-done");
    // Not the second of a double press on it, which would hide it.
    await pause(420);
    await press(`agent-mail-topic-${THEIRS.thread}`);
    await press("agent-mail-topic-more");
    expect(find("agent-mail-topic-later")).toBeNull();
    expect(find("agent-mail-topic-archive")!.textContent).toContain("Bring back");
  });
});

describe("in the store", () => {
  test("a read that lands meanwhile doesn't put it back", async () => {
    const mail = fakeMail();
    const store = new MailStore(mail.api, mail.live, null, ME);
    await store.openThreads(CHAT);
    let answer = (_: string | null) => {};
    mail.api.aside = () => new Promise((done) => (answer = done));
    const going = store.asides.put(CHAT, new Map([[THEIRS.thread, "reply"]]));
    await store.readThreads(CHAT);
    expect(store.get().threads[CHAT]!.open.rows!.some((each) => each.thread === THEIRS.thread)).toBe(false);
    answer("No.");
    expect(await going).toBe("No.");
    expect(store.get().threads[CHAT]!.open.rows!.some((each) => each.thread === THEIRS.thread)).toBe(true);
  });
  test("an undo is told only once what it undoes was answered", async () => {
    const mail = fakeMail();
    const store = new MailStore(mail.api, mail.live, null, ME);
    await store.openThreads(CHAT);
    const told: unknown[] = [];
    let answer = (_: string | null) => {};
    mail.api.aside = (_threads, until, shown) => (told.push([until, shown]), new Promise((done) => (answer = done)));
    const first = store.asides.put(CHAT, new Map([[THEIRS.thread, "reply"]]));
    const undo = store.asides.put(CHAT, new Map([[THEIRS.thread, null]]));
    await Promise.resolve();
    // With when the message on the page was sent, so one that lands meanwhile is not archived unseen.
    const at = Date.parse(store.get().threads[CHAT]!.open.rows!.find((each) => each.thread === THEIRS.thread)!.last_at);
    expect(told).toEqual([["reply", [at]]]);
    answer(null);
    await first;
    expect(told).toEqual([["reply", [at]], [null, undefined]]);
    answer(null);
    await undo;
    expect(store.get().threads[CHAT]!.open.rows!.some((each) => each.thread === THEIRS.thread)).toBe(true);
  });
  test("a read that lands between an archive and its undo keeps the topic in Open", async () => {
    const mail = fakeMail();
    const store = new MailStore(mail.api, mail.live, null, ME);
    await store.openThreads(CHAT);
    const inOpen = () => store.get().threads[CHAT]!.open.rows!.some((each) => each.thread === THEIRS.thread);
    const real = mail.api.aside;
    let undone = () => {};
    mail.api.aside = async (...said) => {
      if (said[1] === null) await new Promise<void>((done) => (undone = done));
      return real(...said);
    };
    const first = store.asides.put(CHAT, new Map([[THEIRS.thread, "reply"]]));
    const undo = store.asides.put(CHAT, new Map([[THEIRS.thread, null]]));
    await first;
    expect(inOpen()).toBe(true);
    undone();
    await undo;
    expect(inOpen()).toBe(true);
  });
  test("a message that lands as it is archived keeps its topic in Open", async () => {
    const mail = fakeMail();
    const store = new MailStore(mail.api, mail.live, null, ME);
    await store.openThreads(CHAT);
    const real = mail.api.aside;
    mail.api.aside = (...said) => (mail.arrive(THEIRS.thread, "One more thing."), real(...said));
    expect(await store.asides.put(CHAT, new Map([[THEIRS.thread, "reply"]]))).toBeNull();
    expect(store.get().threads[CHAT]!.open.rows!.some((each) => each.thread === THEIRS.thread)).toBe(true);
  });
  test("one found only by a search is said to be back in Open", async () => {
    const mail = fakeMail();
    const store = new MailStore(mail.api, mail.live, null, ME);
    let acts: AskActs | null = null;
    const Held = () => ((acts = useAskActs(store, store.get().asks, ME, () => FAKE_NOW)), null);
    await act(async () => root.render(createElement(Held)));
    await act(async () => acts!.aside([THEIRS.thread], null, CHAT, { was: "reply" }));
    expect(acts!.said).toBe("Back in Open.");
  });
  test("one in a chat that was not opened comes back when the server says it does", async () => {
    jest.useFakeTimers();
    try {
      const mail = fakeMail();
      const asks = mail.api.asks;
      let backIn: number | undefined = 5_000;
      mail.api.asks = async (...said) => ({ ...(await asks(...said)), backIn });
      const store = new MailStore(mail.api, mail.live, null, ME);
      await store.readAsks();
      backIn = undefined;
      mail.asked.length = 0;
      await jest.advanceTimersByTimeAsync(4_900);
      expect(mail.asked).toEqual([]);
      await jest.advanceTimersByTimeAsync(200);
      expect(mail.asked.some((each) => each.startsWith("chats"))).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
  test("an archived topic keeps its ask among the reader's own while the server is still asked", async () => {
    const mail = fakeMail();
    const store = new MailStore(mail.api, mail.live, null, ME);
    await store.openThreads(CHAT);
    await store.readAsks();
    mail.api.aside = () => new Promise(() => {});
    void store.asides.put(CHAT, new Map([[MINE.thread, "reply"]]));
    expect(store.get().asks.sections!.you.some((each) => each.thread === MINE.thread)).toBe(true);
    void store.asides.put(CHAT, new Map([[MINE.thread, FAKE_NOW + 60_000]]));
    expect(store.get().asks.sections!.you.some((each) => each.thread === MINE.thread)).toBe(false);
  });
  test("a topic put off that has no ask of the reader's comes back by itself, so its time is one that is waited for", async () => {
    const mail = fakeMail();
    const store = new MailStore(mail.api, mail.live, null, ME);
    await store.openThreads(CHAT);
    expect(firstBack(store.get())).toBeNull();
    await store.asides.put(CHAT, new Map([[THEIRS.thread, FAKE_NOW + 60_000]]));
    expect(firstBack(store.get())).toBe(FAKE_NOW + 60_000);
    mail.asked.length = 0;
    await store.dueAgain();
    expect(mail.asked.some((each) => each.startsWith("threads"))).toBe(true);
  });
});

test("the server's words for one are read, and an archived one says what still stands", () => {
  const wire = { thread: "n:t", chat: "c", topic: "Slip", state: "waiting", waiting_on: ME, last_at: new Date(FAKE_NOW).toISOString(), last_from: ME, excerpt: "x", count: 1, unread: false };
  const page = new Wire(ME).threads({ threads: [{ ...wire, archived: true }, { ...wire, thread: "n:u", back_at: FAKE_NOW + 1_000 }, wire], next: null, closed_count: 0, people: {} });
  expect(page.threads.map((each) => [each.archived, each.back_at])).toEqual([[true, undefined], [undefined, new Date(FAKE_NOW + 1_000).toISOString()], [undefined, undefined]]);
  expect(threadLine(page.threads[0]!, ME, PEOPLE, false)).toEqual({ words: "Archived. Waiting on you", waiting: false });
  expect(threadLine({ ...page.threads[0]!, waiting_on: null }, ME, PEOPLE, false).words).toBe("Archived");
});
