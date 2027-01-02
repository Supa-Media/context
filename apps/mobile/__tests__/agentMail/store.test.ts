/**
 * What Agent Mail holds and how a live frame changes it (`packages/mail/screens/app/data/store.ts`), over made-up mail.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - use `fresh` in place of `keepOrder` in `readChats` and "the saved copy" fails;
 *  - drop the turn check and "an older answer landing late" fails;
 *  - read at once for each frame in `PacedReads` and "many messages at once" fails, and with no second read it fails too;
 *  - drop the rest in `PacedReads` and "a busy workspace" fails; let `now` wait for it and "the thread on screen" fails;
 *  - drop the `closes` checks and "a page closed while a list rests" fails;
 *  - drop `pollInstead` from `not_served` and "not served" fails.
 */

import { MAY_HAVE_SENT } from "../../../../packages/mail/screens/app/data/words";
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { LIVE_REST_MS } from "../../../../packages/mail/screens/app/data/pacedReads";
import { MailStore, POLL_MS } from "../../../../packages/mail/screens/app/data/store";
import type { ChatsPage } from "../../../../packages/mail/screens/app/data/types";
import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_THREADS, manyThreads } from "../../../../packages/mail/screens/app/fake/mail";
import { fakeSaved } from "../../../../packages/mail/screens/app/fake/ports";
import { ME, chatOf } from "../../../../packages/mail/screens/app/fake/people";

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};
const MARLOW = chatOf("marlow", ME);
const FIRST = FAKE_THREADS[0]!.thread;
const stops: (() => void)[] = [];
async function opened(mail = fakeMail(), saved = fakeSaved()) {
  const store = new MailStore(mail.api, mail.live, saved, ME);
  stops.push(store.open());
  await settle();
  return { store, mail, saved };
}
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  jest.useRealTimers();
});
const names = (store: MailStore) => store.get().chats.inbox.rows!.map((each) => each.chat);

test("lists asked for before the page opened mark read only what came before they were asked for", async () => {
  const mail = fakeMail();
  const { chats } = mail.api;
  const marked: string[] = [];
  mail.api.chats = async (view, next) => ({ ...(await chats(view, next)), first: true });
  mail.api.seen = async (_thread, at) => void marked.push(at);
  mail.api.askedAt = () => "2026-12-23T05:00:00.000Z";
  await opened(mail);
  expect(marked).toEqual(["2026-12-23T05:00:00.000Z"]);
});

test("a person's first opening ever marks what came before it read, once; any other marks nothing", async () => {
  const mail = fakeMail();
  const { chats, seen } = mail.api;
  const marked: string[][] = [];
  let first = true;
  mail.api.chats = async (view, next) => ({ ...(await chats(view, next)), first });
  mail.api.seen = async (thread, at) => {
    marked.push([thread, at]);
    await seen(thread, at);
  };
  const before = new Date().toISOString();
  const { store } = await opened(mail);
  expect(marked).toEqual([["all", expect.any(String)]]);
  expect(marked[0]![1]! >= before && marked[0]![1]! <= new Date().toISOString()).toBe(true);
  store.refresh();
  await settle();
  first = false;
  await opened(mail);
  expect(marked).toHaveLength(1);
});

describe("fifty at a time", () => {
  test("the next page joins the first, and asks only once while it is on its way", async () => {
    const { store, mail } = await opened(fakeMail({ threads: manyThreads(120) }));
    expect(store.get().chats.inbox.rows).toHaveLength(50);
    await Promise.all([store.moreChats("inbox"), store.moreChats("inbox")]);
    expect(store.get().chats.inbox.rows).toHaveLength(100);
    await store.moreChats("inbox");
    await store.moreChats("inbox");
    expect(new Set(names(store)).size).toBe(120);
    expect(mail.asked.filter((each) => each.startsWith("chats:inbox:"))).toEqual(["chats:inbox:50", "chats:inbox:100"]);
  });
  test("a live change does not take away the rows read by scrolling", async () => {
    const { store, mail } = await opened(fakeMail({ threads: manyThreads(80) }));
    await store.moreChats("inbox");
    mail.arrive(mail.threads[70]!.thread, "Still free.");
    await settle();
    expect(names(store)).toHaveLength(80);
    expect(store.get().chats.inbox.next).toBeNull();
    expect(names(store)[0]).toBe(mail.threads[70]!.chat);
  });
  test("older messages load above, in order", async () => {
    const long = { ...FAKE_THREADS[0]!, messages: Array.from({ length: 70 }, (_, i) => ({ ...FAKE_THREADS[0]!.messages[0]!, message: `m${i}`, at: new Date(2026, 5, 1, 0, i).toISOString() })) };
    const { store } = await opened(fakeMail({ threads: [long] }));
    store.watch(FIRST);
    await settle();
    expect(store.get().mail[FIRST]!.rows![0]!.message).toBe("m20");
    await store.olderMail(FIRST);
    const rows = store.get().mail[FIRST]!.rows!;
    expect([rows.length, rows[0]!.message, rows[69]!.message]).toEqual([70, "m0", "m69"]);
    expect(store.get().mail[FIRST]!.fresh).toBeNull();
  });
});

describe("the saved copy", () => {
  test("shows at once and says it is updating, and the current one moves no row", async () => {
    const mail = fakeMail({ wait: 5 });
    const kept = mail.saved();
    kept.chats.inbox = [...kept.chats.inbox!].reverse();
    const store = new MailStore(mail.api, mail.live, fakeSaved(kept), ME);
    const before = names(store);
    expect(store.get().updating).toBe(true);
    stops.push(store.open());
    await new Promise((done) => setTimeout(done, 30));
    expect(store.get().updating).toBe(false);
    expect(names(store)).toEqual(before);
  });
  test("a read that fails keeps what was there, and does not replace the copy", async () => {
    const mail = fakeMail();
    const saved = fakeSaved(mail.saved());
    mail.api.chats = async () => Promise.reject(new Error("down"));
    const kept = saved.read();
    const { store } = await opened(mail, saved);
    expect(store.get().chats.inbox.failed).toBe(true);
    expect(names(store).length).toBeGreaterThan(0);
    expect(saved.read()).toBe(kept);
  });
});

describe("live", () => {
  test("a frame asks for the thread it names; the open one gains the message and counts it", async () => {
    const { store, mail } = await opened();
    store.watch(FIRST);
    await settle();
    const had = store.get().mail[FIRST]!.rows!;
    mail.asked.length = 0;
    mail.arrive(FIRST, "One more thing.");
    await settle();
    expect(mail.asked).toContain(`thread:${FIRST}`);
    const now = store.get().mail[FIRST]!;
    expect(now.rows!.slice(0, had.length)).toEqual(had);
    expect(now.fresh).toEqual({ from: now.rows![had.length]!.message, count: 1 });
  });
  test("many messages at once are one read of each list, and one more for what came meanwhile", async () => {
    jest.useFakeTimers();
    const { store, mail } = await opened();
    store.show("team");
    store.watch(FIRST);
    await settle();
    const before = mail.asked.length;
    for (let i = 0; i < 13; i += 1) mail.arrive(FIRST, `Message ${i}.`);
    await settle();
    await settle();
    const times = (start: string) => mail.asked.slice(before).filter((each) => each.startsWith(start)).length;
    expect([times("chats:inbox"), times("chats:team"), times(`thread:${FIRST}`)]).toEqual([1, 1, 2]);
    jest.advanceTimersByTime(LIVE_REST_MS);
    await settle();
    expect([times("chats:inbox"), times("chats:team"), times(`thread:${FIRST}`)]).toEqual([2, 2, 2]);
    expect(store.get().mail[FIRST]!.rows!.at(-1)!.text).toBe("Message 12.");
    // And the next one on its own is read as ever.
    mail.arrive(FIRST, "One more.");
    await settle();
    expect(store.get().mail[FIRST]!.rows!.at(-1)!.text).toBe("One more.");
  });
  test("a busy workspace has each list read once in a rest, however often mail changes", async () => {
    jest.useFakeTimers();
    const { store, mail } = await opened();
    const before = mail.asked.length;
    const inbox = () => mail.asked.slice(before).filter((each) => each.startsWith("chats:inbox")).length;
    // One message every two seconds for a minute, none of them in a thread on screen.
    for (let i = 0; i < 30; i += 1) {
      mail.arrive(FIRST, `Message ${i}.`);
      await settle();
      jest.advanceTimersByTime(2_000);
      await settle();
    }
    expect(inbox()).toBeGreaterThanOrEqual(6);
    expect(inbox()).toBeLessThanOrEqual(7);
    // The last of them is never left unread, and a quiet page asks for nothing more.
    jest.advanceTimersByTime(LIVE_REST_MS);
    await settle();
    expect(store.get().chats.inbox.rows![0]!.chat).toBe(MARLOW);
    jest.advanceTimersByTime(LIVE_REST_MS);
    await settle();
    const quiet = inbox();
    jest.advanceTimersByTime(LIVE_REST_MS * 5);
    await settle();
    expect(inbox()).toBe(quiet);
    // And after the quiet, the next change shows at once.
    mail.arrive(FIRST, "After a while.");
    await settle();
    expect(inbox()).toBe(quiet + 1);
  });
  test("the thread on screen shows each new line at once, while its lists rest", async () => {
    jest.useFakeTimers();
    const { store, mail } = await opened();
    store.watch(FIRST);
    await settle();
    for (const line of ["One.", "Two.", "Three."]) {
      mail.arrive(FIRST, line);
      await settle();
      expect(store.get().mail[FIRST]!.rows!.at(-1)!.text).toBe(line);
    }
  });
  test("a page closed while a list rests reads nothing more, and opened again reads as ever", async () => {
    jest.useFakeTimers();
    const mail = fakeMail();
    const store = new MailStore(mail.api, mail.live, fakeSaved(), ME);
    const stop = store.open();
    await settle();
    mail.arrive(FIRST, "One.");
    await settle();
    mail.arrive(FIRST, "Two.");
    await settle();
    stop();
    const closed = mail.asked.length;
    jest.advanceTimersByTime(LIVE_REST_MS * 2);
    await settle();
    expect(mail.asked.length).toBe(closed);
    stops.push(store.open());
    await settle();
    const before = mail.asked.length;
    mail.arrive(FIRST, "Three.");
    await settle();
    expect(mail.asked.slice(before).filter((each) => each.startsWith("chats:inbox")).length).toBe(1);
  });
  test("a held thread that changes off screen is read behind it, and opens at once with no new line", async () => {
    const { store, mail } = await opened();
    store.watch(FIRST);
    await settle();
    store.watch(null);
    mail.arrive(FIRST, "One more thing.");
    await settle();
    expect(store.get().mail[FIRST]!.rows!.at(-1)!.text).toBe("One more thing.");
    expect(mail.threads.find((each) => each.thread === FIRST)!.unread).toBe(true);
    store.watch(FIRST);
    expect(store.get().mail[FIRST]!.rows!.at(-1)!.text).toBe("One more thing.");
    expect(store.get().mail[FIRST]!.fresh).toBeNull();
  });
  test("the count on Asks follows its frame", async () => {
    const { store, mail } = await opened();
    mail.push({ t: "asks", counts: { you: 9, directs: 0, team: 0 } });
    expect(store.get().asks.counts!.you).toBe(9);
  });
  test("after a drop it asks for the chats again", async () => {
    const { mail } = await opened();
    mail.asked.length = 0;
    mail.push({ t: "back" });
    await settle();
    expect(mail.asked).toContain("chats:inbox");
  });
  test("not served, it asks every two minutes until it is closed", async () => {
    jest.useFakeTimers();
    const { mail } = await opened();
    mail.push({ t: "not_served" });
    mail.push({ t: "not_served" });
    mail.asked.length = 0;
    jest.advanceTimersByTime(POLL_MS + 1);
    expect(mail.asked.filter((each) => each === "chats:inbox")).toHaveLength(1);
    stops.splice(0).forEach((stop) => stop());
    mail.asked.length = 0;
    jest.advanceTimersByTime(POLL_MS * 3);
    expect(mail.asked).toEqual([]);
  });
  test("under a pointer the rows keep their places until it leaves", async () => {
    const { store, mail } = await opened();
    const before = names(store);
    store.hold(true);
    const quiet = mail.threads.find((each) => each.topic === "Harbor money for May")!;
    mail.arrive(quiet.thread, "June is close behind.");
    await settle();
    expect(names(store)).toEqual(before);
    store.hold(false);
    expect(names(store)).not.toEqual(before);
  });
  test("an older answer landing late is dropped", async () => {
    const mail = fakeMail();
    const { store } = await opened(mail);
    const real = await mail.api.chats("inbox");
    const waiting: ((page: ChatsPage) => void)[] = [];
    mail.api.chats = () => new Promise((done) => waiting.push(done));
    const first = store.readChats("inbox");
    const second = store.readChats("inbox");
    waiting[1]!(real);
    waiting[0]!({ chats: [], next: null });
    await Promise.all([first, second]);
    expect(names(store).length).toBeGreaterThan(0);
  });
});

describe("answering", () => {
  test("opening a thread marks it read once", async () => {
    const { store, mail } = await opened();
    await store.readThreads(MARLOW);
    store.watch(FIRST);
    await settle();
    store.saw(FIRST);
    expect(mail.asked.filter((each) => each === `seen:${FIRST}`)).toHaveLength(1);
    expect(store.get().chats.inbox.rows!.find((each) => each.chat === MARLOW)!.unread).toBe(false);
  });
  test("reading one of two open threads leaves the chat at one, and a closed one was never counted", async () => {
    const { store, mail } = await opened();
    await store.readThreads(MARLOW);
    const row = () => store.get().chats.inbox.rows!.find((each) => each.chat === MARLOW)!;
    const other = mail.threads.find((each) => each.chat === MARLOW && each.thread !== FIRST)!;
    const closed = { ...other, thread: "doc-shut:t_shut", unread: true, closed: true };
    Object.assign(other, { unread: true, closed: false });
    mail.threads.push(closed);
    await store.readChats("inbox", { live: true });
    expect([row().unread, row().unread_count]).toEqual([true, 2]);
    for (const [thread, left] of [[closed.thread, 2], [FIRST, 1], [other.thread, 0]] as const) {
      store.watch(thread);
      await settle();
      store.saw(thread);
      expect([row().unread, row().unread_count]).toEqual([left > 0, left]);
    }
  });
  test("an answer lands in the thread and takes the ask away", async () => {
    const { store } = await opened();
    const had = store.get().asks.counts!.you;
    store.watch(FIRST);
    await settle();
    expect(await store.reply(FIRST, " Larch. ")).toMatchObject({ ok: true, thread: FIRST });
    expect(store.get().mail[FIRST]!.rows!.at(-1)).toMatchObject({ from: ME, text: "Larch." });
    expect(store.get().mail[FIRST]!.fresh).toBeNull();
    expect(store.get().asks.counts!.you).toBe(had - 1);
  });
  test("a send that landed in another of the chat's notes stays in the chat it is read in", async () => {
    const { store, mail } = await opened();
    const { reply } = mail.api;
    mail.api.reply = async (each) => ({ ...(await reply(each)), chat: "note-in-the-bots-folder" }) as Awaited<ReturnType<typeof reply>>;
    await store.readThreads(MARLOW);
    const before = mail.asked.filter((each) => each === `threads:${MARLOW}`).length;
    expect(await store.reply(FIRST, "Larch.")).toMatchObject({ ok: true, chat: MARLOW });
    expect(mail.asked.filter((each) => each === `threads:${MARLOW}`)).toHaveLength(before + 1);
  });
  test("a send that fails says so", async () => {
    const { store, mail } = await opened();
    mail.api.reply = async () => Promise.reject(new Error("down"));
    expect(await store.reply(FIRST, "Larch.")).toEqual({ ok: false, problem: MAY_HAVE_SENT });
  });
  test("a topic marked done leaves every list as it is pressed, a read meanwhile does not bring it back, and a refusal does", async () => {
    const { store, mail } = await opened();
    await store.readThreads(MARLOW);
    const { close } = mail.api;
    let go: () => void = () => {};
    let refuse = true;
    mail.api.close = async (thread) => {
      await new Promise<void>((done) => (go = done));
      return refuse ? "Busy." : close(thread);
    };
    const open = () => store.get().threads[MARLOW]!.open.rows!.some((each) => each.thread === FIRST);
    const asked = () => store.get().asks.sections!.you.some((each) => each.thread === FIRST);
    const count = () => store.get().threads[MARLOW]!.closedCount;
    const waits = () => store.get().chats.inbox.rows!.find((each) => each.chat === MARLOW)!.waiting_on_you;
    const [had, you, turn] = [count(), store.get().asks.counts!.you, waits()];
    expect([open(), asked()]).toEqual([true, true]);
    const first = store.close(FIRST, MARLOW);
    expect([open(), asked(), count(), store.get().asks.counts!.you]).toEqual([false, false, had + 1, you - 1]);
    await Promise.all([store.readThreads(MARLOW), store.readAsks()]);
    expect([open(), asked(), count(), store.get().asks.counts!.you]).toEqual([false, false, had + 1, you - 1]);
    go();
    expect(await first).toBe("Busy.");
    expect([open(), asked(), count(), waits(), store.get().asks.counts!.you]).toEqual([true, true, had, turn, you]);
    await settle();
    refuse = false;
    const second = store.close(FIRST, MARLOW);
    go();
    expect(await second).toBeNull();
    await settle();
    expect([open(), asked(), count()]).toEqual([false, false, had + 1]);
  });
  test("a read on its way when a close is undone does not take the topic out again", async () => {
    const { store, mail } = await opened();
    await store.readThreads(MARLOW);
    const { threads } = mail.api;
    let land: () => void = () => {};
    expect(await store.close(FIRST, MARLOW)).toBeNull();
    await settle();
    mail.api.threads = async (...asked) => {
      const page = await threads(...asked);
      await new Promise<void>((done) => (land = done));
      return page;
    };
    const late = store.readThreads(MARLOW);
    await settle();
    mail.api.reopenAsks = () => new Promise(() => {});
    void store.reopen(FIRST);
    land();
    await late;
    expect(store.get().threads[MARLOW]!.open.rows!.map((each) => each.thread)).toContain(FIRST);
  });
  test("a closed thread moves under the fold, and a reply opens it again", async () => {
    const { store } = await opened();
    await store.readThreads(MARLOW);
    await store.readClosed(MARLOW);
    store.watch(FIRST);
    await settle();
    expect(await store.close(FIRST)).toBeNull();
    await settle();
    const threads = () => store.get().threads[MARLOW]!;
    expect(threads().open.rows!.map((each) => each.thread)).not.toContain(FIRST);
    expect(threads().closed.rows!.map((each) => each.thread)).toContain(FIRST);
    await store.reply(FIRST, "One more question.");
    await settle();
    expect(threads().open.rows!.map((each) => each.thread)).toContain(FIRST);
    expect(threads().closed.rows!.map((each) => each.thread)).not.toContain(FIRST);
  });
});

test("a quiet live inbox refreshes at the next escalation and stops on unmount", async () => {
  jest.useFakeTimers();
  const mail = fakeMail();
  const read = mail.api.asks;
  const calls = jest.fn(async () => ({ ...await read(), escalationIn: 2000 }));
  mail.api.asks = calls;
  await opened(mail);
  const before = calls.mock.calls.length;
  await jest.advanceTimersByTimeAsync(1999);
  expect(calls).toHaveBeenCalledTimes(before);
  await jest.advanceTimersByTimeAsync(1);
  expect(calls).toHaveBeenCalledTimes(before + 1);
  stops.pop()!();
  await jest.advanceTimersByTimeAsync(2000);
  expect(calls).toHaveBeenCalledTimes(before + 1);
});
