/**
 * @jest-environment jsdom
 */

/**
 * THE LIVE FLAG AND MOUNT PATH OF PAGE-RETURN MEMORY (SUPA-527): the real `useFlagWhereConnected` and a real Agent
 * Mail mount, with the flag answer arriving after the first render and again after a remount, as it does every time
 * Mail opens. Regression for the t-885 findings: a late handle must restore kept drafts and scroll offsets instead of
 * staying locked at zero and overwriting kept drafts with `{}`, and reading scroll memory before rows load must not
 * prune the stored offset.
 *
 * SABOTAGE: initialise `useFlagWhereConnected` from an empty list and "the hook knows an answer on its first render"
 * fails; capture `scroll?.start` once on mount instead of reacting to the late handle and the Mail list/topic tests
 * fail; write `keepDrafts({})` before the handle arrives / skip hydrating on handle arrival and "drafts" fails;
 * read `keep.scroll` without checking loaded rows and "no destructive prune" fails.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

/** The live flag query's answer, as the Convex client's local copy holds it. */
let mockFlagAnswer: readonly string[] | undefined = undefined;
const mockHeads = new Set<() => void>();
const mockClient = {
  watchQuery: () => ({
    localQueryResult: () => mockFlagAnswer,
    onUpdate: (hear: () => void) => {
      mockHeads.add(hear);
      return () => void mockHeads.delete(hear);
    },
  }),
  query: async () => null,
  mutation: async () => null,
  action: async () => null,
};
jest.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: () => async () => null,
  useAction: () => async () => null,
  useQueries: () => ({}),
  useConvex: () => mockClient,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../features/console/files/NoteEditor", () => ({ NoteEditor: () => null }));
jest.mock("../features/console/files/prefetchWorkspaceViews", () => ({ loadWorkspaceViews: () => Promise.resolve() }));
jest.mock("../features/console/files/workspaceViewsNow", () => ({ workspaceViewsNow: () => ({}) }));

import { useFlagWhereConnected } from "../features/flags/useFlag";
import { MailApp } from "../features/console/agentMail/MailApp";
import { useMailScrolls } from "../features/console/agentMail/data/useMailScrolls";
import type { ClosedAsks } from "../features/console/agentMail/data/closed";
import type { ChatThreads, HeldAsks, Listed } from "../features/console/agentMail/data/held";
import type { AskRow, ChatRow, ClosedRow, MailView, ThreadRow } from "../features/console/agentMail/data/types";
import { orderChats } from "../features/console/agentMail/data/words";
import { fakeMail, type FakeMail } from "../features/console/agentMail/fake/api";
import { fakePorts } from "../features/console/agentMail/fake/ports";
import { ME, chatOf } from "../features/console/agentMail/fake/people";
import { PhoneShellProvider, type PhoneShellApi } from "../features/console/phoneShell/PhoneShellContext";
import { forgetPageReturn, pageReturnFor } from "../features/console/pageReturnMemory";
import { ThemeProvider } from "../features/design/theme";

const FLAG = "app.page-return-memory";
const WORKSPACE = "w-live";
const READER = "@ada";

let root: Root;
let host: HTMLElement;
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = (ms = 50) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const deliver = async (flags: readonly string[] | undefined) => {
  await act(async () => {
    mockFlagAnswer = flags;
    for (const hear of [...mockHeads]) hear();
  });
  await settle();
};
const wide = (width: number) => {
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 });
  act(() => void window.dispatchEvent(new Event("resize")));
};
const pressNode = async (node: HTMLElement | null | undefined) => {
  if (!node) throw new Error("nothing to press");
  await act(async () => void node.click());
  await settle();
};
const typeWords = async (value: string) => {
  const field = find("agent-mail-words") as HTMLTextAreaElement | HTMLInputElement;
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
};

/** Agent Mail over the made-up mail, wired through the real flag hook as `useLivePorts` wires it. */
function LiveMail({ mail }: { mail: FakeMail }) {
  const keepPages = useFlagWhereConnected(FLAG);
  const pageReturn = useMemo(() => (keepPages ? pageReturnFor(WORKSPACE, "private", READER) : null), [keepPages]);
  const ports = useMemo(() => fakePorts(mail, { Tex: () => null, pageReturn }), [mail, pageReturn]);
  return createElement(MailApp, { ports, onBack: () => {} });
}

const listed = <T,>(rows: T[] | null): Listed<T> => ({ rows, next: null, loading: false, failed: false });
const chatThreads = (openRows: ThreadRow[] | null): ChatThreads => ({ open: listed(openRows), closed: listed([]), closedCount: 0 });
const heldAsks = (ready: boolean): HeldAsks =>
  ready
    ? { ...listed<AskRow>([]), counts: { you: 0, directs: 0, team: 0, closed_new: 0 }, sections: { you: [], directs: [], team: [], later: [] } }
    : { ...listed<AskRow>(null), counts: null, sections: null };
const closedAsks = (rows: ClosedRow[] | null): ClosedAsks => ({ rows, people: {}, next: null, loading: false, failed: false, reopened: {} });

beforeEach(() => {
  mockFlagAnswer = undefined;
  mockHeads.clear();
  forgetPageReturn();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  forgetPageReturn();
  mockFlagAnswer = undefined;
});

test("the live flag hook knows an answer it already has on the first render, and still hears a late one", async () => {
  const seen: boolean[] = [];
  const Probe = () => {
    seen.push(useFlagWhereConnected(FLAG));
    return null;
  };
  mockFlagAnswer = [FLAG];
  act(() => root.render(createElement(Probe)));
  expect(seen[0]).toBe(true);

  act(() => root.unmount());
  root = createRoot(host);
  seen.length = 0;
  mockFlagAnswer = undefined;
  act(() => root.render(createElement(Probe)));
  expect(seen[0]).toBe(false);
  await deliver([FLAG]);
  expect(seen.at(-1)).toBe(true);
});

test("a draft typed under one Mail mount comes back on the next mount after its flag answer arrives late, and memory keeps it", async () => {
  const mail = fakeMail();
  wide(1400);
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(LiveMail, { mail }))));
  await settle();
  await deliver([FLAG]);
  const marlow = () => [...host.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-chat-"]')].find((each) => each.textContent!.includes("Marlow")) ?? null;
  await pressNode(marlow());
  if (find("agent-mail-new-topic")) await pressNode(find("agent-mail-new-topic"));
  await typeWords("half typed");
  const chat = chatOf("marlow", ME);
  const kept = () => pageReturnFor(WORKSPACE, "private", READER).drafts() ?? {};
  expect(kept()[`chat:${chat}`]?.words).toBe("half typed");

  // Mail closes (its slot unmounts it) and opens again. The flag hook's first render here is off, so the handle
  // arrives only after an effect: the kept draft must still be read back and never overwritten with {}.
  act(() => root.unmount());
  root = createRoot(host);
  mockFlagAnswer = undefined;
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(LiveMail, { mail }))));
  await settle();
  await pressNode(marlow());
  expect(find("agent-mail-words")).toBeNull();
  await deliver([FLAG]);
  const words = find("agent-mail-words") as HTMLTextAreaElement | null;
  expect(words).not.toBeNull();
  expect(words!.value).toBe("half typed");
  expect(kept()[`chat:${chat}`]?.words).toBe("half typed");
});

test("the Mail chat list puts its kept offset back when the flag answer arrives after the first render", async () => {
  const mail = fakeMail();
  const rows = orderChats((await mail.api.chats("inbox")).chats);
  const stamp = `inbox:${rows.length}:${rows[0]?.chat ?? ""}:${rows[0]?.last_at ?? ""}`;
  pageReturnFor(WORKSPACE, "private", READER).keepScroll("mail:list:inbox", 240, stamp);
  wide(1400);
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(LiveMail, { mail }))));
  await settle();
  expect(find("agent-mail-rows")!.scrollTop).toBe(0);
  await deliver([FLAG]);
  expect(find("agent-mail-rows")!.scrollTop).toBe(240);
});

test("the phone Mail list puts its kept offset back when the flag answer arrives after the first render", async () => {
  const mail = fakeMail();
  const rows = orderChats((await mail.api.chats("inbox")).chats);
  const stamp = `inbox:${rows.length}:${rows[0]?.chat ?? ""}:${rows[0]?.last_at ?? ""}`;
  pageReturnFor(WORKSPACE, "private", READER).keepScroll("mail:list:inbox", 240, stamp);
  wide(390);
  const shell = { setMailList: () => {} } as unknown as PhoneShellApi;
  const phone = () =>
    createElement(
      SafeAreaInsetsContext.Provider,
      { value: { top: 0, bottom: 0, left: 0, right: 0 } },
      createElement(ThemeProvider, null, createElement(PhoneShellProvider, { value: shell }, createElement(LiveMail, { mail }))),
    );
  await act(async () => root.render(phone()));
  await settle(80);
  expect(find("agent-mail-rows")!.scrollTop).toBe(0);
  await deliver([FLAG]);
  expect(find("agent-mail-rows")!.scrollTop).toBe(240);
});

test("a stale topics scroll event after Mail unmounts does not wipe the kept topics offset", async () => {
  const mail = fakeMail();
  const chat = chatOf("marlow", ME);
  const open = await mail.api.threads(chat);
  const stamp = `chat:${open.threads[0]?.thread ?? ""}:${open.threads.length}:${open.closed_count}:false`;
  const key = `mail:topics:chat:${chat}`;
  const page = pageReturnFor(WORKSPACE, "private", READER);
  page.keepScroll(key, 180, stamp);
  wide(1400);
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(LiveMail, { mail }))));
  await settle();
  await deliver([FLAG]);
  const marlow = () => [...host.querySelectorAll<HTMLElement>('[data-testid^="agent-mail-chat-"]')].find((each) => each.textContent!.includes("Marlow")) ?? null;
  await pressNode(marlow());
  const scroller = find("agent-mail-topics-scroll");
  expect(scroller).not.toBeNull();
  // The reader scrolls the topics column, then leaves Mail within the scroll-end timer's 100 ms window.
  scroller!.scrollTop = 180;
  act(() => void scroller!.dispatchEvent(new Event("scroll")));
  expect(page.scroll(key, stamp)).toBe(180);
  scroller!.scrollTop = 0;
  act(() => root.unmount());
  root = createRoot(host);
  // react-native-web's scroll-end timer fires with the detached node reporting 0: that is not the reader's scroll.
  await act(async () => void (await new Promise((done) => setTimeout(done, 150))));
  expect(page.scroll(key, stamp)).toBe(180);
});

test("useMailScrolls reads nothing before the rows its stamp names are loaded, so nothing kept is pruned", () => {
  const page = pageReturnFor("w-prune", "private", READER);
  const listStamp = "inbox:2:c1:t1";
  const chatStamp = "chat:t1:2:0:false";
  const closedStamp = "closed:2:ask1";
  page.keepScroll("mail:list:inbox", 240, listStamp);
  page.keepScroll("mail:topics:chat:c1", 180, chatStamp);
  page.keepScroll("mail:topics:closed", 90, closedStamp);
  let seen: ReturnType<typeof useMailScrolls> | null = null;
  const Draw = ({
    keep,
    rows,
    place,
    threads,
    closed,
  }: {
    keep: ReturnType<typeof pageReturnFor>;
    rows: ChatRow[] | null;
    place: "chat" | "closed";
    threads: ChatThreads | undefined;
    closed: ClosedRow[] | null;
  }) => {
    seen = useMailScrolls({
      keep,
      view: "inbox" as MailView,
      list: listed(rows),
      place: place === "chat" ? { kind: "chat", chat: "c1", parties: [] } : { kind: "closed" },
      threads,
      doneOn: false,
      asks: heldAsks(true),
      closed: closedAsks(closed),
    });
    return null;
  };
  const draw = (props: Parameters<typeof Draw>[0]) => act(() => root.render(createElement(Draw, props)));

  // Nothing loaded yet: no stamp is compared, so every kept offset stays where it was.
  draw({ keep: page, rows: null, place: "chat", threads: undefined, closed: null });
  expect(seen!.listScroll).toBeNull();
  expect(seen!.topicScroll).toBeNull();
  expect(page.scroll("mail:list:inbox", listStamp)).toBe(240);
  expect(page.scroll("mail:topics:chat:c1", chatStamp)).toBe(180);
  expect(page.scroll("mail:topics:closed", closedStamp)).toBe(90);

  // The rows arrive with the same stamp: the kept offsets are read back.
  const chatRows = [{ thread: "t1" } as ThreadRow, { thread: "t2" } as ThreadRow];
  draw({ keep: page, rows: [{ chat: "c1", last_at: "t1" } as ChatRow, { chat: "c2", last_at: "t0" } as ChatRow], place: "chat", threads: chatThreads(chatRows), closed: null });
  expect(seen!.listScroll!.start).toBe(240);
  expect(seen!.topicScroll!.start).toBe(180);
  draw({ keep: page, rows: [{ chat: "c1", last_at: "t1" } as ChatRow, { chat: "c2", last_at: "t0" } as ChatRow], place: "closed", threads: undefined, closed: [{ ask: "ask1" } as ClosedRow, { ask: "ask2" } as ClosedRow] });
  expect(seen!.topicScroll!.start).toBe(90);

  // Genuinely changed content is still stale after it loads: the old offset is not reused and drops.
  draw({ keep: page, rows: [{ chat: "c1", last_at: "t1" } as ChatRow], place: "chat", threads: chatThreads([{ thread: "other" } as ThreadRow]), closed: null });
  expect(seen!.topicScroll!.start).toBe(0);
  expect(page.scroll("mail:topics:chat:c1", chatStamp)).toBeNull();
});

test("useMailScrolls puts the topics offset back when the real flag handle arrives after the first render", async () => {
  const page = pageReturnFor(WORKSPACE, "private", READER);
  const chatStamp = "chat:t1:2:0:false";
  page.keepScroll("mail:topics:chat:c1", 180, chatStamp);
  let seen: ReturnType<typeof useMailScrolls> | null = null;
  const LateTopics = () => {
    const on = useFlagWhereConnected(FLAG);
    const keep = useMemo(() => (on ? pageReturnFor(WORKSPACE, "private", READER) : null), [on]);
    seen = useMailScrolls({
      keep,
      view: "inbox" as MailView,
      list: listed([{ chat: "c1", last_at: "t1" } as ChatRow]),
      place: { kind: "chat", chat: "c1", parties: [] },
      threads: chatThreads([{ thread: "t1" } as ThreadRow, { thread: "t2" } as ThreadRow]),
      doneOn: false,
      asks: heldAsks(true),
      closed: closedAsks([]),
    });
    return null;
  };
  act(() => root.render(createElement(LateTopics)));
  expect(seen!.topicScroll).toBeNull();
  expect(seen!.topicStartAt.y).toBe(0);
  const scrollTo = jest.fn();
  act(() => void (seen!.topicRef.current = { scrollTo } as unknown as never));
  await deliver([FLAG]);
  expect(seen!.topicScroll!.start).toBe(180);
  expect(seen!.topicStartAt.y).toBe(180);
  expect(scrollTo).toHaveBeenCalledWith({ y: 180, animated: false });
});
