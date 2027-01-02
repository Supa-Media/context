/**
 * @jest-environment jsdom
 */

/**
 * Agent Mail over mail in a busy workspace's shape (`fake/busy.ts`), and what the owner saw wrong on the live page
 * (2026-12-22): raw lists of bot ids, group chats under "Your directs", closed threads filling a chat, and three lines
 * of ids under the box.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { namesOf, reachWords, shownName, shownSides } from "../../../../packages/mail/screens/app/data/names";
import type { MailParty } from "../../../../packages/mail/screens/app/data/types";
import { nameOf } from "../../../../packages/mail/screens/app/data/words";
import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { BUSY_CARDS, BUSY_DIRECTS, BUSY_PEOPLE, BUSY_THREADS, BUSY_TITLES, CLOSED, CROWD } from "../../../../packages/mail/screens/app/fake/busy";
import { sidesOf } from "../../../../packages/mail/screens/app/fake/people";
import { fakePorts } from "../../../../packages/mail/screens/app/fake/ports";
import { MailApp } from "../../../../packages/mail/screens/app/MailApp";
import { clearBots, setBots } from "../../features/console/faces/botIdentity";
import { ThemeProvider } from "../../features/design/theme";

const sides = (...ids: string[]): MailParty[] => ids.map((id) => BUSY_PEOPLE[id]!);
beforeEach(() => setBots(BUSY_CARDS));
afterEach(() => {
  act(() => clearBots());
});

describe("names", () => {
  test("a bot is called what its card says; one with no card has its id spelled out", () => {
    expect([shownName(sides("buoy-bot")[0]!), shownName(sides("night-owl")[0]!), shownName(sides("chatgpt")[0]!), nameOf("tide-keeper", BUSY_PEOPLE)]).toEqual(["Buoy", "Night Owl", "ChatGPT", "Tide Keeper"]);
    expect(shownName({ id: "x", name: "Ada Van-Dyke", kind: "person" })).toBe("Ada Van-Dyke");
  });
  test("two are joined, more are the first two and a count, with no apps among them", () => {
    expect(namesOf(sides("claude", "deckhand"))).toBe("Deckhand and Claude");
    expect(namesOf(sides("chatgpt", "claude", "night-owl", "tide-keeper", "ledger"))).toBe("Tide Keeper, Ledger +1");
  });
  test("a bot's helper is the bot, once", () => {
    expect(shownSides(sides("staging-via-deckhand-ee06", "deckhand")).map(shownName)).toEqual(["Deckhand"]);
    expect(shownName(sides("staging-via-deckhand-ee06")[0]!)).toBe("Deckhand");
  });
  test("the line under the box is one line, whatever the list", () => {
    const crowd = sidesOf(CROWD).slice(1).flatMap((id) => sides(id));
    expect(reachWords(crowd, true)).toBe("You’re reading along. All 9 get what you send.");
    expect(reachWords(sides("ledger", "deckhand"), false)).toBe("Ledger and Deckhand both get what you send.");
    expect(reachWords(sides("ledger"), true)).toBeNull();
  });
});

describe("the page", () => {
  let root: Root;
  let host: HTMLElement;
  // Compared here, not in the selector: jsdom does not come back from one holding a chat's long key.
  const find = (id: string) => [...host.querySelectorAll<HTMLElement>("[data-testid]")].find((each) => each.dataset.testid === id) ?? null;
  const text = (id: string) => find(id)?.textContent ?? "";
  const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
  const press = async (id: string) => {
    await act(async () => void find(id)!.click());
    await settle();
  };
  const mail = () => fakeMail({ threads: BUSY_THREADS, named: BUSY_PEOPLE, directs: BUSY_DIRECTS, titles: BUSY_TITLES });
  let asked: string[];
  beforeEach(async () => {
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1400 });
    Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    const made = mail();
    asked = made.asked;
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
      root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(made), onBack: () => {} })));
    });
    await settle();
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  test("Your people holds the three one-to-one chats and nothing else", () => {
    const [, directs, others] = /Your people(.*)Others(.*)/.exec(text("agent-mail-rows"))!;
    // Each row ends in when its last mail came. Unread is the bold name on a lighter ground the owner chose on Dec 24, not a number.
    expect(directs).toBe("Tide KeeperTide lead12:20 PMLog KeeperLogbook lead11:30 AMBuoyYour assistant8:00 AM");
    expect(others).toContain("Tide gauge");
    expect(others).not.toContain("Ledger and Tide Keeper");
    expect(others).toContain("Knot Checker and Tide Keeper12:40 PMDeckhand and Claude7:20 AMBuoy and Claude7:50 AM");
  });
  test("a row says aloud how many threads are not read, and shows it as a bold name, not a number", async () => {
    const owl = [...host.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-chat-"]')].find((each) => each.textContent!.startsWith("Night Owl"))!;
    expect([owl.textContent, owl.getAttribute("aria-label")]).toEqual(["Night Owl7:10 AM", "Night Owl. 1 unread"]);
    expect(owl.querySelector('[data-testid="agent-mail-unread"]')).toBeNull();
    expect(find(`agent-mail-chat-${CROWD}`)!.querySelector('[data-testid="agent-mail-unread"]')).toBeNull();
  });
  test("no id is drawn anywhere", async () => {
    await press(`agent-mail-chat-${CROWD}`);
    await press("agent-mail-topics-tab-done");
    await press("agent-mail-who");
    const ids = Object.keys(BUSY_PEOPLE).filter((id) => id.includes("-"));
    for (const id of ids) expect(text("agent-mail")).not.toContain(id);
    await press("agent-mail-view-team");
    for (const id of ids) expect(text("agent-mail")).not.toContain(id);
  });
  test("a chat with nothing open says so, its done topics counted on their tab and not read until it is opened", async () => {
    await press(`agent-mail-chat-${CROWD}`);
    expect(text("agent-mail-none-open")).toBe("Nothing open");
    expect(text("agent-mail-topics-tab-done")).toBe(`Done ${CLOSED}`);
    expect(find("agent-mail-topics-tab-done")!.getAttribute("aria-selected")).toBe("false");
    expect(host.querySelectorAll('[data-testid^="agent-mail-topic-"]').length).toBe(0);
    expect(asked.some((each) => each.endsWith(":closed"))).toBe(false);
    await press("agent-mail-topics-tab-done");
    expect(host.querySelectorAll('[data-testid^="agent-mail-topic-"]').length).toBe(50);
    // Unread or not, a closed one is not drawn as new.
    expect([...host.querySelectorAll('[data-testid^="agent-mail-topic-"]')].some((each) => each.getAttribute("aria-label")!.includes("New mail"))).toBe(false);
  });
  test("a new message offers people, seats and bots, never an app or a one-off helper", async () => {
    await press("agent-mail-new");
    expect(find("agent-mail-to-night-owl")).not.toBeNull();
    for (const id of ["claude", "chatgpt", "staging-via-deckhand-ee06"]) expect([id, find(`agent-mail-to-${id}`)]).toEqual([id, null]);
  });
  test("a seat nobody is known to hold is named once", async () => {
    await press("agent-mail-new");
    expect(text("agent-mail-to-Harbor and moorings")).toBe("Harbor and moorings");
    expect(text("agent-mail-to-ledger")).toBe("LedgerHarbor money");
  });
  test("a match in the topic alone is shown as the topic, marked", async () => {
    await press("agent-mail-find");
    await act(async () => {
      const box = find("agent-mail-q") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "tide on sat");
      box.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((done) => setTimeout(done, 250));
    });
    await settle();
    const [hit] = host.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-hit-"]');
    expect(hit!.textContent).toContain("Low tide on Saturday");
  });
  test("Asks and search name a chat as the list does, whatever its key", async () => {
    const made = mail();
    const { asks, search } = made.api;
    made.api.asks = async (...all) => {
      const page = await asks(...all);
      return { ...page, you: page.you.map((each) => ({ ...each, chat: "doc-1234" })) };
    };
    made.api.search = async (...all) => {
      const page = await search(...all);
      return { ...page, hits: page.hits.map((each) => ({ ...each, chat: "doc-1234" })) };
    };
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(ThemeProvider, null, createElement(MailApp, { ports: fakePorts(made), onBack: () => {} }))));
    await settle();
    expect(text("agent-mail")).toContain("Knot Checker and Tide Keeper");
    expect(text("agent-mail")).not.toMatch(/doc-1234|Doc 1234|Someone/);
    await press("agent-mail-find");
    await act(async () => {
      const box = find("agent-mail-q") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "gauge");
      box.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((done) => setTimeout(done, 250));
    });
    await settle();
    expect(host.querySelector('[data-testid^="agent-mail-hit-"]')!.textContent).toContain("Tide gauge");
    expect(text("agent-mail-find")).not.toMatch(/doc-1234|Doc 1234|Someone/);
  });
  test("the box names the chat as the list does", async () => {
    await press(`agent-mail-chat-${CROWD}`);
    // On a computer the box for a new topic waits for New topic.
    await press("agent-mail-new-topic");
    expect(find("agent-mail-words")!.getAttribute("placeholder")).toBe("Message Buoy, Deckhand +7");
    expect(text("agent-mail-topics")).toContain("All 9 get what you send.");
    expect(text("agent-mail-topics")).not.toContain("reading along");
  });
});
