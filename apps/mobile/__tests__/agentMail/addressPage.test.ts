/**
 * @jest-environment jsdom
 */

/**
 * Agent Mail and its address (Seyi, 2026-12-22: "refreshing keeps you in the mail view"): what is opened is a step Back
 * returns from, a refresh and a pasted link show the same thing, and an address someone may not read says only that.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, useEffect, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));

import { MailApp } from "../../features/console/agentMail/MailApp";
import { fakeMail, noteOf, type FakeMail } from "../../features/console/agentMail/fake/api";
import { fakePorts, fakeSaved } from "../../features/console/agentMail/fake/ports";
import { PagePane } from "../../features/console/agentMail/parts/PagePane";
import type { PageHead } from "../../features/console/agentMail/ports";
import { mailAddressFrom, mailHref, type MailAddress } from "../../features/console/mailPage/mailAddress";
import type { SavedPort } from "../../features/console/agentMail/data/types";
import { ThemeProvider } from "../../features/design/theme";

// Each of these draws the whole page several times over, which a busy machine takes more than the usual five seconds for.
jest.setTimeout(20_000);

let root: Root;
let host: HTMLElement;
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const starting = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid^="${id}"]`)];
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 15))));
async function press(target: HTMLElement | string | null | undefined) {
  const node = typeof target === "string" ? find(target) : target;
  if (!node) throw new Error(`nothing to press: ${String(target)}`);
  await act(async () => void node.click());
  await settle();
}
const chatRow = (words: string) => starting("agent-mail-chat-").find((each) => each.textContent!.includes(words));
const topic = (words: string) => [...starting("agent-mail-topic-"), ...starting("agent-mail-ask-")].find((each) => each.textContent!.includes(words));
async function type(id: string, value: string) {
  const field = find(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

/** A browser's bar and its Back, holding addresses as text so each is read back from the text. */
class Bar {
  steps: string[];
  at = 0;
  drawn: () => void = () => {};
  /** What the router last told the page, which can be a step behind what the page last asked. */
  said: string;
  constructor(first: string) {
    this.steps = [first];
    this.said = first;
  }
  get url() {
    return this.steps[this.at]!;
  }
  get address(): MailAddress {
    const [path, query = ""] = this.said.split("?") as [string, string?];
    return mailAddressFrom({ ...Object.fromEntries(new URLSearchParams(query)), note: path.split("/").slice(3).map(decodeURIComponent) });
  }
  go = (to: MailAddress, how: "push" | "replace") => {
    if (how === "push") this.steps = [...this.steps.slice(0, (this.at += 1)), mailHref("harbor", to)];
    else this.steps[this.at] = mailHref("harbor", to);
    const url = this.url;
    // A router answers later, not in the same breath.
    setTimeout(() => act(() => void ((this.said = url), this.drawn())), 3);
  };
  async step(by: number) {
    this.at += by;
    this.said = this.url;
    await act(async () => this.drawn());
    await settle();
  }
}
function Page({ bar, mail, saved }: { bar: Bar; mail: FakeMail; saved: SavedPort | null }) {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  bar.drawn = draw;
  return createElement(MailApp, { ports: { ...fakePorts(mail, { Tex: () => null, saved }), address: { current: bar.address, go: bar.go } }, onBack: () => {} });
}
async function show(url: string, { width = 1400, mail = fakeMail(), saved = null }: { width?: number; mail?: FakeMail; saved?: SavedPort | null } = {}) {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
  const bar = new Bar(url);
  shownBar = bar;
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(Page, { bar, mail, saved, key: Math.random() }))));
  await settle();
  return { bar, mail };
}
/** The page last shown, whose address a refresh starts from. */
let shownBar: Bar;
/** The same address in a page that has never been open: what a refresh shows. */
const refresh = (bar: Bar, width?: number) => show(bar.url, { width });
const noteWith = (mail: FakeMail, topicWords: string) => noteOf(mail.threads.find((each) => each.topic.includes(topicWords))!);
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("what is opened is in the address", () => {
  test("a chat, then a thread, each a step; Back takes them one at a time and Forward puts them back", async () => {
    const { bar, mail } = await show("/mail/harbor");
    expect(bar.steps).toEqual(["/mail/harbor"]);
    await press(chatRow("Marlow"));
    await press(topic("Winch parts"));
    expect(bar.steps).toHaveLength(3);
    expect(bar.steps[1]).toMatch(/^\/mail\/harbor\/inbox\/mail\/direct\/ada--marlow\/doc-\d+\.md$/);
    expect(bar.steps[2]).toMatch(new RegExp(`^/mail/harbor/${noteWith(mail, "Winch parts")}\\?thread=t_\\d+$`));
    await bar.step(-1);
    expect(find("agent-mail-thread")).toBeNull();
    expect(topic("Winch parts")).toBeDefined();
    await bar.step(-1);
    expect(find("agent-mail-topics")!.textContent).toContain("Needs your answer");
    await bar.step(2);
    expect(find("agent-mail-log")!.textContent).toContain("The winch parts came this morning");
    expect(bar.steps).toHaveLength(3);
  });

  test("with room for an inbox a chat's only topic is not opened for the reader: the chat is one step, the topic another", async () => {
    const { bar } = await show("/mail/harbor");
    await press(chatRow("Bram"));
    expect(find("agent-mail-log")).toBeNull();
    expect(bar.steps).toHaveLength(2);
    expect(bar.url).not.toContain("?thread=");
    await press(host.querySelector<HTMLElement>('[data-testid^="agent-mail-topic-"]'));
    expect(find("agent-mail-log")!.textContent).toContain("No cracks");
    expect(bar.steps).toHaveLength(3);
    expect(bar.url).toContain("?thread=");
    await bar.step(-2);
    expect(find("agent-mail-topics")!.textContent).toContain("Needs your answer");
  });

  test("the press after one of those is a step again", async () => {
    const { bar } = await show("/mail/harbor");
    await press(chatRow("Bram"));
    await press(chatRow("Odette"));
    await press("agent-mail-tex");
    expect(bar.steps).toHaveLength(4);
    expect(bar.url).toBe("/mail/harbor?view=tex");
  });

  test("two steps before the router answers the first: the page stays on the second", async () => {
    const { bar } = await show("/mail/harbor");
    act(() => void chatRow("Marlow")!.click());
    act(() => void find("agent-mail-tex")!.click());
    await settle();
    expect(bar.steps.at(-1)).toBe("/mail/harbor?view=tex");
    expect(bar.steps).toHaveLength(3);
    expect(find("agent-mail-topics")).toBeNull();
  });

  test("a search is one step however long it is typed, and Back closes it", async () => {
    const { bar } = await show("/mail/harbor");
    await press("agent-mail-find");
    await type("agent-mail-q", "win");
    await type("agent-mail-q", "winch");
    expect(bar.steps).toEqual(["/mail/harbor", "/mail/harbor?q=winch"]);
    await bar.step(-1);
    expect(find("agent-mail-q")).toBeNull();
  });
});

describe("a refresh, or a link", () => {
  test.each([1400, 390])("shows the same thread at %i wide", async (width) => {
    const { bar } = await show("/mail/harbor", { width });
    await press(chatRow("Marlow"));
    await press(topic("Winch parts"));
    const after = await refresh(bar, width);
    expect(find("agent-mail-log")!.textContent).toContain("The winch parts came this morning");
    expect(after.bar.steps).toEqual([bar.url]);
  });

  test("a refresh opens from what was kept, before the server answers anything", async () => {
    const saved = fakeSaved();
    /** The kept copy as a new tab reads it, and a server that has not said which chat, or listed anything. */
    const reload = (url: string) => {
      const mail = fakeMail();
      mail.api.chat = mail.api.chats = mail.api.asks = () => new Promise<never>(() => {});
      return show(url, { mail, saved: fakeSaved(JSON.parse(JSON.stringify(saved.read()))) });
    };
    await show("/mail/harbor", { saved });
    await press(chatRow("Marlow"));
    const chat = shownBar.url;
    await press(topic("Winch parts"));
    const thread = shownBar.url;
    await press("agent-mail-asks");
    // The ask is in the kept list itself: it was never opened here.
    const waiting = fakeMail().threads.find((each) => each.topic.includes("Which timber"))!;
    const ask = `/mail/harbor/${noteOf(waiting)}?thread=${waiting.thread.split(":")[1]}&view=asks`;

    await reload(chat);
    expect(find("agent-mail-who")!.textContent).toContain("Marlow");
    await reload(thread);
    expect(find("agent-mail-log")!.textContent).toContain("The winch parts came this morning");
    expect(shownBar.steps).toEqual([thread]);
    await reload(ask);
    expect(find("agent-mail-topics")).not.toBeNull();
    expect(find("agent-mail-log")!.textContent).toContain("slipway plan is ready");
    expect(shownBar.steps).toEqual([ask]);
  });

  test("the asks stay in their place while the thread beside them is found", async () => {
    await show("/mail/harbor");
    await press(topic("Which timber"));
    const mail = fakeMail();
    mail.api.chat = () => new Promise(() => {});
    mail.api.asks = () => new Promise(() => {});
    await show(shownBar.url, { mail });
    expect(find("agent-mail-finding")).not.toBeNull();
    expect(find("agent-mail-topics")).not.toBeNull();
  });

  test("shows a thread opened from Asks beside the asks", async () => {
    const { bar } = await show("/mail/harbor");
    await press(topic("Which timber"));
    expect(bar.url).toMatch(/\?view=asks&thread=/);
    await refresh(bar);
    expect(find("agent-mail-log")!.textContent).toContain("slipway plan is ready");
    expect(find("agent-mail-topics")!.textContent).toContain("Needs your answer");
  });

  test("shows what was closed for the reader, and the thread or page opened from it", async () => {
    const { bar } = await show("/mail/harbor");
    await press("agent-mail-to-closed");
    expect(bar.steps).toEqual(["/mail/harbor", "/mail/harbor?view=closed"]);
    const rows = starting("agent-mail-closed-open-").length;
    expect(rows).toBeGreaterThan(1);
    // One made in a thread, and one made in a comment, whose page opens.
    for (const [ask, opened] of [["ob-29", "thread="], ["ob-28", "/team/tide-logbook/about.md"]] as const) {
      await show("/mail/harbor?view=closed");
      await press(`agent-mail-closed-open-${ask}`);
      const { url } = (await refresh(new Bar(shownBar.url))).bar;
      expect(url).toContain("?view=closed");
      expect(url).toContain(opened);
      expect(starting("agent-mail-closed-open-")).toHaveLength(rows);
      const ground = (id: string) => getComputedStyle(find(`agent-mail-closed-open-${id}`)!).backgroundColor;
      expect(ground(ask)).not.toBe(ground("ob-19"));
    }
  });

  test("shows Team, Tex, a search and an empty chat", async () => {
    const { bar } = await show("/mail/harbor?view=team");
    expect(find("agent-mail-rows")!.textContent).toContain("Bram and Marlow");
    // Its first chat opened by itself, so the address says which without a step.
    expect(bar.steps).toHaveLength(1);
    expect(bar.url).toMatch(/view=team/);
    await show("/mail/harbor?view=tex");
    expect(find("agent-mail-tex")).not.toBeNull();
    const search = await show("/mail/harbor?q=winch");
    await act(async () => void (await new Promise((done) => setTimeout(done, 200))));
    expect((find("agent-mail-q") as HTMLInputElement).value).toBe("winch");
    expect(search.bar.steps).toEqual(["/mail/harbor?q=winch"]);
    const mail = fakeMail();
    await show("/mail/harbor?to=wren", { mail });
    expect(find("agent-mail-who")!.textContent).toContain("Wren");
  });

  test("on a phone, Asks and its list are two addresses", async () => {
    const { bar } = await show("/mail/harbor", { width: 390 });
    expect(find("agent-mail-rows")).not.toBeNull();
    await press("agent-mail-asks");
    expect(bar.url).toBe("/mail/harbor?view=asks");
    await refresh(bar, 390);
    expect(find("agent-mail-topics")!.textContent).toContain("Needs your answer");
  });

  test("a page that isn't mail opens beside the asks, and one that isn't theirs is the same answer", async () => {
    const mail = fakeMail();
    const page = await show("/mail/harbor/projects/slipway/plan.md", { mail });
    expect(page.bar.url).toBe("/mail/harbor/projects/slipway/plan.md?view=asks");
    expect(find("agent-mail-topics")!.textContent).toContain("Needs your answer");
    const theirs = await show("/mail/harbor/inbox/mail/direct/someone-else.md?thread=t_1", { mail });
    expect(theirs.bar.url).toBe("/mail/harbor/inbox/mail/direct/someone-else.md?view=asks");
    expect(find("agent-mail-log")).toBeNull();
    // Only the note was asked about, and no thread was read by an id made from the address: those read ahead are the lists' own.
    const listed = new Set(mail.threads.map((each) => `thread:${each.thread}`));
    expect(mail.asked.filter((each) => each.startsWith("thread:") && !listed.has(each))).toEqual([]);
  });

  test("a page that isn't there has nothing to open whole", async () => {
    const pane = (missing: boolean) => {
      const Page = ({ onHead }: { onHead: (head: PageHead) => void }) => {
        useEffect(() => onHead({ missing }), [onHead]);
        return null;
      };
      const nothing = () => {};
      return act(async () => root.render(createElement(ThemeProvider, null, createElement(PagePane, { page: { path: "a.md", href: "", title: "A" }, Page, onBack: null, onOpen: nothing, onFull: nothing, onClose: nothing }))));
    };
    await pane(false);
    expect(find("agent-mail-page-full")).not.toBeNull();
    await pane(true);
    expect(find("agent-mail-page-full")).toBeNull();
  });

  test("one that can't be looked up says so and asks again; pressing another chat meanwhile wins", async () => {
    const mail = fakeMail();
    const real = mail.api.chat;
    mail.api.chat = async () => Promise.reject(new Error("no answer"));
    const url = `/mail/harbor/${noteWith(mail, "Winch parts")}`;
    const { bar } = await show(url, { mail });
    expect(host.textContent).toContain("This chat didn’t load");
    expect(bar.steps).toEqual([url]);
    mail.api.chat = real;
    await press([...host.querySelectorAll<HTMLElement>("[role=link],[role=button],a,button")].find((each) => each.textContent === "Try again"));
    expect(topic("Winch parts")).toBeDefined();

    const slow = fakeMail();
    let answer = () => {};
    slow.api.chat = (at) => new Promise((done) => (answer = () => void real(at).then(done)));
    const late = await show(url, { mail: slow });
    // Asks is not picked in the list while a chat is being found.
    expect(find("agent-mail-finding")).not.toBeNull();
    const ground = (id: string) => getComputedStyle(find(id)!).backgroundColor;
    expect(ground("agent-mail-asks")).toBe(ground("agent-mail-tex"));
    await press(chatRow("Odette"));
    await act(async () => answer());
    await settle();
    expect(find("agent-mail-finding")).toBeNull();
    expect(find("agent-mail-topics")!.textContent).toContain("Red sails");
    expect(late.bar.steps).toHaveLength(2);
  });
});

describe("a link to a note opens in mail", () => {
  // Asked for on 2026-12-23: a console link or a link to a note shows in the mail view and never leaves for the console.
  const linked = (words: string) => {
    const mail = fakeMail();
    const thread = mail.threads.find((each) => each.topic.includes("Winch parts"))!;
    thread.messages[thread.messages.length - 1]!.text = words;
    return { mail, url: `/mail/harbor/${noteWith(mail, "Winch parts")}` };
  };
  const link = (words: string) => [...host.querySelectorAll<HTMLElement>('[role="link"], a')].find((each) => each.textContent === words);
  const openThread = async (words: string) => {
    const { mail, url } = linked(words);
    const shown = await show(url, { mail });
    if (find("agent-mail-log") === null) await press(topic("Winch parts"));
    return shown;
  };

  test.each([
    ["a console address", "Read [the May page](https://context.lc/console/@harbor/areas/money/may)."],
    ["a mail address", "Read [the May page](https://context.lc/mail/harbor/areas/money/may.md)."],
    ["a wiki link", "Read [[areas/money/may|the May page]]."],
    ["a path from the mail folder", "Read [the May page](../../areas/money/may.md)."],
  ])("%s, beside the chat, as a step Back returns from and a refresh keeps", async (_what, words) => {
    const { bar } = await openThread(words);
    const steps = bar.steps.length;
    await press(link("the May page"));
    expect(find("agent-mail-page")).not.toBeNull();
    expect(find("agent-mail-log")).not.toBeNull();
    expect(bar.steps).toHaveLength(steps + 1);
    expect(bar.url).toContain("page=areas%2Fmoney%2Fmay.md");
    await refresh(bar);
    expect(find("agent-mail-page")).not.toBeNull();
  });

  test("Back closes the page and leaves the chat", async () => {
    const { bar } = await openThread("Read [[areas/money/may|the May page]].");
    await press(link("the May page"));
    await bar.step(-1);
    expect(find("agent-mail-page")).toBeNull();
    expect(find("agent-mail-log")).not.toBeNull();
  });

  test("another workspace's page keeps its workspace in the address, so a refresh asks for the right one", async () => {
    const { bar } = await openThread("Read [the other plan](https://context.lc/console/@lagoon/projects/quay/plan.md).");
    await press(link("the other plan"));
    expect(decodeURIComponent(bar.url)).toContain("page=@lagoon/projects/quay/plan.md");
  });

  test("a press for a new tab, and another site, are left to the browser", async () => {
    const { bar } = await openThread("Read [the May page](https://context.lc/note/@harbor/areas/money/may.md) or [the forecast](https://example.com/tide).");
    const url = bar.url;
    await act(async () => void link("the May page")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true })));
    await press(link("the forecast"));
    expect(find("agent-mail-page")).toBeNull();
    expect(bar.url).toBe(url);
    expect(link("the forecast")!.getAttribute("href")).toBe("https://example.com/tide");
    expect(link("the forecast")!.getAttribute("rel")).toContain("noopener");
  });
});
