/**
 * @jest-environment jsdom
 */

/**
 * A MESSAGE JUST SENT IS DRAWN ONCE (SUPA-490). The live socket reads its thread again as soon as the server has it,
 * which is often before the send is answered, so for a while the page holds the message twice: saved, and waiting to go.
 *
 * SABOTAGE: make `arrivedOf` in `data/outgoing.ts` answer an empty map and the "drawn once" tests fail; have it ignore
 * what was there before and "said before" fails.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { MailStore } from "../../../../packages/mail/screens/app/data/store";
import type { Outgoing, OutboxPort } from "../../../../packages/mail/screens/app/data/types";
import { useMailStore } from "../../../../packages/mail/screens/app/data/useMailStore";
import { useOutgoing, type Writing } from "../../../../packages/mail/screens/app/data/useOutgoing";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ME = "ada";
const WORDS = "Send the larch first.";

/** An outbox whose sends are answered only when the test says. */
function outbox(first: Outgoing[] = []) {
  let rows: readonly Outgoing[] = first;
  const listeners = new Set<() => void>();
  const set = (next: readonly Outgoing[]) => {
    rows = next;
    listeners.forEach((listener) => listener());
  };
  const port: OutboxPort = {
    get: () => rows,
    subscribe: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    add: async (mail) => {
      const id = `w${rows.length + 1}`;
      set([...rows, { ...mail, id, at: new Date().toISOString(), problem: null }]);
      return id;
    },
    retry: () => {},
    drop: (id) => set(rows.filter((each) => each.id !== id)),
    settle: (id) => set(rows.filter((each) => each.id !== id)),
  };
  return { port, answered: (id: string, landed: { thread: string; chat: string }) => set(rows.map((each) => (each.id === id ? { ...each, landed } : each))) };
}

let root: Root;
let mail: FakeMail;
let store: MailStore;
let writing: Writing;
let box: ReturnType<typeof outbox>;
let thread: string;
let chat: string;
/** The most times the words were drawn at once, over every render. */
let most = 0;
const drawn = (words = WORDS) => writing.state.mail[thread]?.rows?.filter((each) => each.text === words) ?? [];
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 10))));

function Probe() {
  const kept = useMailStore(mail.api, null, null, ME);
  store = kept.store;
  writing = useOutgoing({ outbox: box.port, offline: false, me: ME, sides: () => [] }, store, kept.state, null, () => {});
  most = Math.max(most, drawn().length);
  return null;
}
async function openPage(first: Outgoing[] = []) {
  box = outbox(first);
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
  await act(async () => void (await store.readThreads(chat)));
  await act(async () => store.watch(thread));
  await settle();
}
/** The server has it, and the live socket's frame reads the page again. The send is not answered yet. */
async function saved(text = WORDS) {
  await mail.api.reply({ thread, text });
  await act(async () => store.refresh());
  await settle();
}

beforeEach(async () => {
  mail = fakeMail();
  const { threads } = await mail.api.threads((await mail.api.chats("inbox")).chats[0]!.chat);
  thread = threads[0]!.thread;
  chat = (await mail.api.thread(thread)).thread.chat;
  most = 0;
});
afterEach(() => act(() => root.unmount()));

describe("a reply", () => {
  test("is drawn once when the server's copy comes before the send is answered, and all the way to the end", async () => {
    await openPage();
    await act(async () => void (await writing.reply(chat, thread, WORDS)));
    expect(drawn()).toHaveLength(1);
    expect(drawn()[0]!.unsent).toBeDefined();
    await saved();
    expect(drawn()).toHaveLength(1);
    // It has gone, so it no longer says that it is waiting.
    expect(drawn()[0]!.unsent).toBeUndefined();
    await act(async () => box.answered("w1", { thread, chat }));
    await settle();
    expect(drawn()).toHaveLength(1);
    expect(box.port.get()).toEqual([]);
    expect(most).toBe(1);
  });
  test("that says what was said before is still drawn while it waits, and so are two alike", async () => {
    await mail.api.reply({ thread, text: WORDS });
    await openPage();
    await act(async () => void (await writing.reply(chat, thread, WORDS)));
    expect(drawn()).toHaveLength(2);
    await act(async () => void (await writing.reply(chat, thread, WORDS)));
    expect(drawn()).toHaveLength(3);
    // One of the two lands: that one is drawn as sent, the other still waits.
    await saved();
    expect(drawn()).toHaveLength(3);
    expect(drawn().filter((each) => each.unsent !== undefined)).toHaveLength(1);
  });
  test("the page opened again after it landed knows it by what the send wrote down", async () => {
    const had = (await mail.api.thread(thread)).messages.map((each) => each.message);
    await mail.api.reply({ thread, text: WORDS });
    await openPage([{ id: "w1", at: new Date().toISOString(), chat, thread, topic: "", text: WORDS, problem: null, tried: { had } }]);
    expect(drawn()).toHaveLength(1);
  });
  test("that answered an ask doesn't bring the ask back while the asks are still to be read again", async () => {
    await openPage();
    await act(async () => void (await store.readAsks()));
    const ask = writing.state.asks.sections!.you.find((each) => each.thread !== null)!;
    const waiting = () => writing.state.asks.sections!.you.some((each) => each.thread === ask.thread);
    await act(async () => store.watch(ask.thread!));
    await settle();
    await act(async () => void (await writing.reply(ask.chat!, ask.thread!, WORDS)));
    expect(waiting()).toBe(false);
    await mail.api.reply({ thread: ask.thread!, text: WORDS });
    await act(async () => store.retryThread(ask.thread!));
    await settle();
    expect(writing.state.mail[ask.thread!]!.rows!.filter((each) => each.text === WORDS)).toHaveLength(1);
    expect(waiting()).toBe(false);
  });
  test("the server has not taken is drawn beside another that went", async () => {
    await openPage();
    await act(async () => void (await writing.reply(chat, thread, WORDS)));
    await saved("Something else.");
    expect(drawn()).toHaveLength(1);
    expect(drawn()[0]!.unsent).toBeDefined();
  });
});

test("a thread begun is in its chat's list once when the server's copy comes first", async () => {
  await openPage();
  await act(async () => void (await writing.start(chat, "Oars", WORDS)));
  const listed = () => writing.state.threads[chat]!.open.rows!.filter((each) => each.topic === "Oars");
  expect(listed()).toHaveLength(1);
  await mail.api.start({ chat, topic: "Oars", text: WORDS });
  await act(async () => void (await store.readThreads(chat)));
  expect(listed()).toHaveLength(1);
  // The page is still open on it by the id it waits under.
  expect(writing.state.mail["waiting:w1"]!.rows).toHaveLength(1);
});
