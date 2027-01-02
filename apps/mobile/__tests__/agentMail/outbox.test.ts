/**
 * @jest-environment jsdom
 */

/**
 * MAIL WRITTEN OFFLINE GOES ONCE (SUPA-290). It is kept on the device, sent when there is a way to, and never sent
 * twice because an answer was lost. Signing out takes it, and stops a pass that is under way.
 */

import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import type { MailApi, Outgoing } from "../../../../packages/mail/screens/app/data/types";
import { waitingThread, withOutgoing } from "../../../../packages/mail/screens/app/data/outgoing";
import { MailStore } from "../../../../packages/mail/screens/app/data/store";
import { answerWords, threadLine } from "../../../../packages/mail/screens/app/data/words";
import { liveOutbox } from "../../../../packages/mail/screens/app/live/liveOutbox";
import { mailSender } from "../../../../packages/mail/screens/app/live/mailSender";
import { liveApi } from "../../../../packages/mail/screens/app/live/liveApi";
import { newChatWith, NotMail, Wire } from "../../../../packages/mail/screens/app/live/wire";
import { forgetEverything, waitingOnDevice } from "../../features/offline/cache";
import { endSession } from "../../features/offline/epoch";
import { forgetLocalCopies } from "../../features/offline/forget";
import { isOwnTyping } from "../../features/offline/keys";
import { dropMail, keepMail, onMailOutbox, retryMail, sendWaitingMail, SETTLE_MS, waitingMail, type MailSender } from "../../features/offline/mailOutbox";
import { openMailStore } from "../../features/offline/mailStore";
import { memoryStore } from "../../features/offline/memory";
import { MAIL_ACT_TIMEOUT_MS } from "../../../../packages/mail/screens/page/useMailNotes";

const W = "w1";
const ME = "ada";
const reply = (text: string, thread = "t1") => ({ chat: "ada--marlow", thread, topic: "", text });
const begin = (topic: string, chat = "ada--marlow") => ({ chat, thread: null, topic, text: "Hello." });
let clock = 1_000_000;
const now = () => clock;

/** A server that holds what it was sent, and can lose an answer after it has. */
function server() {
  const has: { id: string; thread: string; text: string }[] = [];
  let lose: "before" | "after" | null = null;
  const send = jest.fn<MailSender["send"]>(async (mail) => {
    if (lose === "before") return { ok: false, problem: "x", lost: true };
    const thread = mail.thread ?? `made-${has.length}`;
    has.push({ id: `m${has.length}`, thread, text: mail.text });
    return lose === "after" ? { ok: false, problem: "x", lost: true } : { ok: true, thread, chat: mail.chat };
  });
  const find = jest.fn<MailSender["find"]>(async (mail) => has.filter((each) => each.text === mail.text).map((each) => ({ id: each.id, thread: each.thread, chat: mail.chat })));
  return { has, send, find, lose: (when: typeof lose) => void (lose = when) };
}
/** A sign-out's clear: what a full device held in memory is removed through the same store. */
async function signOut(store = openMailStore(memoryStore())) {
  endSession();
  await forgetEverything(store);
}

beforeEach(async () => {
  await signOut();
  clock += 10 * SETTLE_MS;
});

describe("sending", () => {
  // The phone app has no `navigator.locks`, and can draw two consoles that each send (SUPA-490).
  test("with no lock from the platform, two senders at once send a message once", async () => {
    const store = memoryStore();
    const at = server();
    // A send takes time: an instant one is gone before the other sender looks, lock or not.
    const slow: MailSender = { find: at.find, send: async (mail) => (await new Promise((done) => setTimeout(done, 20)), at.send(mail)) };
    expect((navigator as { locks?: unknown }).locks).toBeUndefined();
    await keepMail(W, ME, reply("one"), store);
    const both = await Promise.all([sendWaitingMail(() => slow, { store, now }), sendWaitingMail(() => slow, { store, now })]);
    expect(at.has.map((each) => each.text)).toEqual(["one"]);
    // The one that stood aside says to look again, as a second tab does.
    expect(both).toEqual([false, true]);
    // And once the first is done, the next pass sends.
    await keepMail(W, ME, reply("two"), store);
    expect(await sendWaitingMail(() => slow, { store, now })).toBe(false);
    expect(at.has.map((each) => each.text)).toEqual(["one", "two"]);
  });
  test("a pass that fails leaves the next one free to send", async () => {
    const store = memoryStore();
    const at = server();
    await keepMail(W, ME, reply("one"), store);
    const broken = { ...store, keys: async () => Promise.reject(new Error("unreadable")) };
    await expect(sendWaitingMail(() => at, { store: broken, now })).rejects.toThrow("unreadable");
    expect(await sendWaitingMail(() => at, { store, now })).toBe(false);
    expect(at.has.map((each) => each.text)).toEqual(["one"]);
  });
  test("in the order it was written, each once, and then it is gone from the device", async () => {
    const store = memoryStore();
    const at = server();
    await keepMail(W, ME, reply("one"), store);
    await new Promise((done) => setTimeout(done, 3));
    await keepMail(W, ME, reply("two"), store);
    expect(await sendWaitingMail(() => at, { store, now })).toBe(false);
    expect(at.has.map((each) => each.text)).toEqual(["one", "two"]);
    expect(await store.keys()).toEqual([]);
    await sendWaitingMail(() => at, { store, now });
    expect(at.send).toHaveBeenCalledTimes(2);
  });
  test("an answer lost after the server took it is found, not sent again", async () => {
    const store = memoryStore();
    const at = server();
    await keepMail(W, ME, reply("yes"), store);
    at.lose("after");
    expect(await sendWaitingMail(() => at, { store, now })).toBe(true);
    at.lose(null);
    // At once it may still be landing, so nothing is asked.
    expect(await sendWaitingMail(() => at, { store, now })).toBe(true);
    expect(at.send).toHaveBeenCalledTimes(1);
    clock += SETTLE_MS;
    const heard = jest.fn();
    const off = onMailOutbox(heard);
    expect(await sendWaitingMail(() => at, { store, now })).toBe(false);
    off();
    expect(at.send).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith(expect.objectContaining({ thread: "t1" }));
    expect(await waitingMail(W, ME, store)).toEqual([]);
  });
  test("the same words said earlier are not taken for it", async () => {
    const store = memoryStore();
    const at = server();
    at.has.push({ id: "old", thread: "t1", text: "yes" });
    await keepMail(W, ME, reply("yes"), store);
    at.lose("before");
    await sendWaitingMail(() => at, { store, now });
    at.lose(null);
    clock += SETTLE_MS;
    await sendWaitingMail(() => at, { store, now });
    expect(at.has.filter((each) => each.text === "yes")).toHaveLength(2);
  });
  test("one that never reached the server is sent again, and holds back what was written after it in its thread", async () => {
    const store = memoryStore();
    const at = server();
    await keepMail(W, ME, reply("one"), store);
    await new Promise((done) => setTimeout(done, 3));
    await keepMail(W, ME, reply("two"), store);
    at.lose("before");
    await sendWaitingMail(() => at, { store, now });
    expect(at.send).toHaveBeenCalledTimes(1);
    at.lose(null);
    clock += SETTLE_MS;
    await sendWaitingMail(() => at, { store, now });
    expect(at.has.map((each) => each.text)).toEqual(["one", "two"]);
  });
  test("one the server refuses waits for the person, and the rest go on", async () => {
    const store = memoryStore();
    const at = server();
    const first = await keepMail(W, ME, reply("one"), store);
    await new Promise((done) => setTimeout(done, 3));
    await keepMail(W, ME, reply("two"), store);
    at.send.mockResolvedValueOnce({ ok: false, problem: "That conversation isn't here any more." });
    expect(await sendWaitingMail(() => at, { store, now })).toBe(false);
    expect(await waitingMail(W, ME, store)).toMatchObject([{ text: "one", problem: "That conversation isn't here any more." }]);
    await sendWaitingMail(() => at, { store, now });
    expect(at.send).toHaveBeenCalledTimes(2);
    await retryMail(W, ME, first.id, store);
    await sendWaitingMail(() => at, { store, now });
    expect(at.has.map((each) => each.text)).toEqual(["two", "one"]);
  });
  test("one taken back, or a device that went offline again, sends nothing", async () => {
    const store = memoryStore();
    const at = server();
    const mail = await keepMail(W, ME, reply("one"), store);
    expect(await sendWaitingMail(() => at, { store, now, online: () => false })).toBe(true);
    at.find.mockImplementationOnce(async () => {
      await dropMail(W, ME, mail.id, store);
      return [];
    });
    await sendWaitingMail(() => at, { store, now });
    expect(at.send).not.toHaveBeenCalled();
  });
  test("a sign-out part way through sends no more and leaves nothing behind", async () => {
    const store = memoryStore();
    const at = server();
    await keepMail(W, ME, reply("one"), store);
    at.find.mockImplementationOnce(async () => {
      endSession();
      for (const key of await store.keys()) await store.remove(key);
      return [];
    });
    expect(await sendWaitingMail(() => at, { store, now })).toBe(false);
    expect(at.send).not.toHaveBeenCalled();
    expect(await store.keys()).toEqual([]);
  });
  test("a sign-out whose clear has not reached it yet still stops it", async () => {
    const store = memoryStore();
    const at = server();
    await keepMail(W, ME, reply("one"), store);
    at.find.mockImplementationOnce(async () => (endSession(), []));
    await sendWaitingMail(() => at, { store, now });
    expect(at.send).not.toHaveBeenCalled();
    expect(await store.keys()).toEqual([]);
  });
  test("a second tab leaves it to the first", async () => {
    const store = memoryStore();
    const at = server();
    await keepMail(W, ME, reply("one"), store);
    const locks = { request: async (_name: string, _options: unknown, run: (lock: unknown) => Promise<unknown>) => run(null) };
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
    try {
      expect(await sendWaitingMail(() => at, { store, now })).toBe(true);
    } finally {
      delete (navigator as { locks?: unknown }).locks;
    }
    expect(at.send).not.toHaveBeenCalled();
  });
  test("each person's and workspace's goes as theirs, whatever their name holds", async () => {
    const store = memoryStore();
    const at = server();
    await keepMail(W, "a/b", reply("one"), store);
    await keepMail("w2", ME, reply("two"), store);
    const asked: string[] = [];
    await sendWaitingMail((workspace, me) => (asked.push(`${workspace} ${me}`), at), { store, now });
    expect(asked.sort()).toEqual(["w1 a/b", "w2 ada"]);
  });
});

describe("on the device", () => {
  test("it is the person's own typing: counted before a sign-out, and cleared by one", async () => {
    localStorage.clear();
    expect(isOwnTyping("mail")).toBe(true);
    const store = memoryStore();
    await keepMail(W, ME, reply("one"), store);
    // Whichever workspace is open, since no other count includes it.
    expect((await waitingOnDevice(store, W)).pending).toBe(1);
    await keepMail(W, ME, reply("one"));
    expect(localStorage.length).toBe(1);
    expect((await forgetLocalCopies()).verdict).toBe("cleared");
    expect(localStorage.length).toBe(0);
  });
});

describe("on a device that is full", () => {
  /** Takes nothing new once `full`, as a browser does. */
  function device() {
    const under = memoryStore();
    const at = { full: true };
    const store = { ...under, durable: true, set: async (key: string, value: string) => (at.full ? Promise.reject(new Error("QuotaExceededError")) : under.set(key, value)) };
    return { at, under, store: openMailStore(store) };
  }
  test("a message that can go now is kept in memory, sent once, and found when its answer is lost", async () => {
    const { under, store } = device();
    const at = server();
    await keepMail(W, ME, reply("one"), store);
    expect(await waitingMail(W, ME, store)).toMatchObject([{ text: "one", problem: null }]);
    expect(await under.keys()).toEqual([]);
    at.lose("after");
    expect(await sendWaitingMail(() => at, { store, now })).toBe(true);
    at.lose(null);
    clock += SETTLE_MS;
    expect(await sendWaitingMail(() => at, { store, now })).toBe(false);
    expect(at.send).toHaveBeenCalledTimes(1);
    expect(await store.keys()).toEqual([]);
  });
  test("one that can't go yet is refused, since closing the tab would lose it", async () => {
    const { store } = device();
    await expect(keepMail(W, ME, reply("one"), store, false)).rejects.toThrow();
    expect(await store.keys()).toEqual([]);
  });
  test("a record the device can't update is not left behind saying it was never tried", async () => {
    const { at: disk, under, store } = device();
    const at = server();
    disk.full = false;
    await keepMail(W, ME, reply("one"), store);
    expect(await under.keys()).toHaveLength(1);
    disk.full = true;
    at.lose("after");
    await sendWaitingMail(() => at, { store, now });
    expect(await under.keys()).toEqual([]);
    expect((await waitingMail(W, ME, store))[0]!.tried).not.toBeNull();
  });
  test("the page is told that only this tab holds it, also once a kept one no longer fits, and when it was refused", async () => {
    const { at: disk, store } = device();
    const at = server();
    disk.full = false;
    await keepMail(W, ME, reply("one"), store);
    expect((await waitingMail(W, ME, store))[0]!.tabOnly).toBeUndefined();
    disk.full = true;
    at.lose("before");
    const heard = jest.fn();
    const off = onMailOutbox(heard);
    await sendWaitingMail(() => at, { store, now });
    off();
    expect(heard).toHaveBeenCalledTimes(1);
    const [mail] = await waitingMail(W, ME, store);
    expect(mail!.tabOnly).toBe(true);
    expect(await store.get((await store.keys())[0]!)).not.toContain("tabOnly");
    clock += SETTLE_MS;
    at.send.mockResolvedValueOnce({ ok: false, problem: "No." });
    await sendWaitingMail(() => at, { store, now });
    expect(await waitingMail(W, ME, store)).toMatchObject([{ problem: "No.", tabOnly: true }]);
  });
  test("a sign-out drops it, and it is counted before one", async () => {
    const { store } = device();
    await keepMail(W, ME, reply("one"), store);
    expect((await waitingOnDevice(store, W)).pending).toBe(1);
    await signOut(store);
    expect(await store.keys()).toEqual([]);
  });
});

test("a send is not looked for, or sent again, while it may still be waited for", () => {
  // Replies were saved in up to 31 seconds on 2026-12-24.
  expect(MAIL_ACT_TIMEOUT_MS).toBeGreaterThan(31_000);
  expect(SETTLE_MS).toBeGreaterThanOrEqual(MAIL_ACT_TIMEOUT_MS);
});

test("a server that failed may still be saving: a reply that lands 31 seconds later is not sent again", async () => {
  const store = memoryStore();
  const at = server();
  const began = clock;
  const api = { ...fakeMail().api, ...liveApi(async () => ({ status: 503, body: { problem: "Busy." } }), new Wire(ME)) };
  await keepMail(W, ME, reply("one"), store);
  at.send.mockImplementationOnce((mail) => mailSender(api, ME).send(mail));
  for (const seconds of [1, 16, 30, 46, 61, 90]) {
    clock = began + seconds * 1000;
    if (seconds > 31 && at.has.length === 0) at.has.push({ id: "late", thread: "t1", text: "one" });
    await sendWaitingMail(() => at, { store, now });
  }
  expect(at.send).toHaveBeenCalledTimes(1);
  expect(at.has).toHaveLength(1);
  expect(await store.keys()).toEqual([]);
});

describe("finding one that may have gone", () => {
  const mail = (more: Partial<Parameters<MailSender["find"]>[0]>) => ({ id: "x", at: "", chat: "ada--marlow", thread: null, topic: "", text: "", tried: null, problem: null, ...more });
  test("a reply is looked for by its words, a new thread by its subject", async () => {
    const { api, threads } = fakeMail();
    const sender = mailSender(api, ME);
    const held = threads.find((each) => each.chat === "ada--marlow" && each.closed !== true)!;
    expect(await sender.find(mail({ thread: held.thread, text: "Not said" }))).toEqual([]);
    await sender.send(mail({ thread: held.thread, text: "Two\nlines" }));
    expect(await sender.find(mail({ thread: held.thread, text: "Two lines" }))).toMatchObject([{ thread: held.thread, chat: held.chat }]);
    expect(await sender.find(mail({ topic: held.topic }))).toEqual([{ id: held.thread, thread: held.thread, chat: held.chat }]);
  });
  test("a chat it was to begin is found in the list", async () => {
    const { api, threads } = fakeMail();
    const sender = mailSender(api, ME);
    const held = threads.find((each) => each.chat === "ada--marlow" && each.closed !== true)!;
    expect(await sender.find(mail({ chat: newChatWith("marlow"), topic: held.topic }))).toMatchObject([{ chat: "ada--marlow" }]);
    expect(await sender.find(mail({ chat: newChatWith("nobody"), topic: held.topic }))).toEqual([]);
  });
  test("a thread that is gone holds nothing back; one that cannot be read does", async () => {
    const refusing = (status: number | undefined) => mailSender({ thread: async () => Promise.reject(new NotMail("no", status)) } as unknown as MailApi, ME);
    expect(await refusing(404).find(mail({ thread: "t1" }))).toEqual([]);
    await expect(refusing(503).find(mail({ thread: "t1" }))).rejects.toThrow();
    await expect(refusing(undefined).find(mail({ thread: "t1" }))).rejects.toThrow();
  });
});

describe("what the page draws", () => {
  const sides = () => [];
  async function state() {
    const mail = fakeMail();
    const store = new MailStore(mail.api, null, null, ME);
    await Promise.all([store.readChats("inbox"), store.readAsks()]);
    const ask = store.get().asks.sections!.you.find((each) => each.thread !== null)!;
    await store.readThreads(ask.chat!);
    store.watch(ask.thread);
    await new Promise((done) => setTimeout(done, 5));
    return { state: store.get(), ask };
  }
  const out = (more: Partial<Outgoing>): Outgoing => ({ id: "w1", at: "2026-06-16T17:40:00.000Z", chat: "", thread: null, topic: "", text: "Larch.", problem: null, ...more });

  test("an answer waiting to go stops the ask waiting on the reader; a refused one does not", async () => {
    const { state: had, ask } = await state();
    const mine = out({ chat: ask.chat!, thread: ask.thread });
    const drawn = withOutgoing(had, [mine], ME, sides);
    expect(drawn.asks.sections!.you.some((each) => each.thread === ask.thread)).toBe(false);
    expect(drawn.asks.counts!.you).toBe(had.asks.counts!.you - 1);
    expect(drawn.mail[ask.thread!]!.thread!.waiting_on).toBeNull();
    expect(Object.values(answerWords(drawn.mail[ask.thread!]!.rows!, ME, Date.parse(mine.at)))).toContain("Your answer is waiting to send");

    const refused = withOutgoing(had, [{ ...mine, problem: "No." }], ME, sides);
    expect(refused.asks.counts!.you).toBe(had.asks.counts!.you);
    expect(refused.mail[ask.thread!]!.thread!.waiting_on).toBe(ME);
    expect(Object.values(answerWords(refused.mail[ask.thread!]!.rows!, ME, Date.parse(mine.at)))).not.toContain("Your answer is waiting to send");
    const row = refused.threads[ask.chat!]!.open.rows!.find((each) => each.thread === ask.thread)!;
    expect(threadLine(row, ME, {}, false).words).toBe("Didn’t send");
    expect(refused.chats.inbox.rows!.find((each) => each.chat === ask.chat)!.refused).toBe(true);
    const tab = withOutgoing(had, [{ ...mine, tabOnly: true }], ME, sides).mail[ask.thread!]!.rows!;
    expect(tab[tab.length - 1]!.unsent).toMatchObject({ tabOnly: true });
    // What the store holds is untouched.
    expect(had.asks.sections!.you).toContain(ask);
  });
  test("a thread begun offline is there to open, in a chat not read yet and one that is new", async () => {
    const { state: had } = await state();
    const drawn = withOutgoing(had, [out({ chat: newChatWith("wren"), topic: "Oars" })], ME, () => [{ id: "wren", name: "Wren", seat: "", kind: "person" }]);
    expect(drawn.mail[waitingThread("w1")]!.rows).toHaveLength(1);
    expect(drawn.threads[newChatWith("wren")]!.unsent).toMatchObject([{ topic: "Oars" }]);
    expect(drawn.chats.inbox.rows!.find((each) => each.chat === newChatWith("wren"))!.with[0]!.name).toBe("Wren");
  });
  test("one that went stays drawn until the page has read it back", async () => {
    localStorage.clear();
    const box = liveOutbox(W, ME);
    const stop = box.subscribe(() => {});
    const id = await box.add(begin("Oars"), true);
    await new Promise((done) => setTimeout(done, 5));
    expect(box.get()).toMatchObject([{ id, topic: "Oars" }]);
    await sendWaitingMail(() => server(), { now });
    await new Promise((done) => setTimeout(done, 5));
    expect(box.get()).toMatchObject([{ id, landed: { thread: "made-0", chat: "ada--marlow" } }]);
    box.settle(id);
    expect(box.get()).toEqual([]);
    stop();
  });
});
