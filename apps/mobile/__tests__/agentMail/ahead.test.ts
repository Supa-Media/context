/**
 * What Agent Mail reads before it is pressed and holds while it is closed (`packages/mail/screens/app/data/ahead.ts`, `store.ts`,
 * `offline/savedMail.ts`), over made-up mail.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - raise `AHEAD_AT_ONCE` and "a few at a time" fails;
 *  - read directly in `openThreads`, past `once`, and "pressing what is already on its way" fails;
 *  - drop `notTheirs` and "taken away" fails;
 *  - drop `over()` from `hold` and "a page closed after a sign-out" fails.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { AHEAD_AT_ONCE, AHEAD_ROWS, AHEAD_THREADS } from "../../../../packages/mail/screens/app/data/ahead";
import { MailStore } from "../../../../packages/mail/screens/app/data/store";
import type { MailState } from "../../../../packages/mail/screens/app/data/held";
import type { SavedMail } from "../../../../packages/mail/screens/app/data/types";
import { fakeMail, type FakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_THREADS, manyThreads } from "../../../../packages/mail/screens/app/fake/mail";
import { fakeSaved } from "../../../../packages/mail/screens/app/fake/ports";
import { ME } from "../../../../packages/mail/screens/app/fake/people";
import { endSession } from "../../features/offline/epoch";
import { forgetSavedMail, forgetSavedMailOf, savedMailCopy } from "../../features/offline/savedMail";

const settle = async () => {
  for (let i = 0; i < 400; i += 1) await Promise.resolve();
};
const stops: (() => void)[] = [];
function start(mail: FakeMail, saved = fakeSaved()) {
  const store = new MailStore(mail.api, mail.live, saved, ME);
  const stop = store.open();
  stops.push(stop);
  return { store, stop };
}
afterEach(() => stops.splice(0).forEach((stop) => stop()));
const refused = (status: number) => Object.assign(new Error("refused"), { status });
const count = (mail: FakeMail, start: string) => mail.asked.filter((each) => each.startsWith(start)).length;

/** The mail with each read of this kind held until it is let go. */
function slow(mail: FakeMail, kind: "several" | "thread") {
  const waiting: (() => void)[] = [];
  const read = mail.api[kind] as (...of: unknown[]) => Promise<unknown>;
  (mail.api as unknown as Record<string, typeof read>)[kind] = async (...of) => {
    const answer = read(...of);
    await new Promise<void>((done) => waiting.push(done));
    return answer;
  };
  return waiting;
}

describe("read before it is pressed", () => {
  test("the top rows only: their chats in one read, their threads a few at a time", async () => {
    const mail = fakeMail({ threads: manyThreads(60) });
    const waiting = slow(mail, "thread");
    const { store } = start(mail);
    await settle();
    expect(waiting).toHaveLength(AHEAD_AT_ONCE);
    for (let i = 0; i < 40; i += 1) {
      waiting.splice(0).forEach((done) => done());
      await settle();
      expect(waiting.length).toBeLessThanOrEqual(AHEAD_AT_ONCE);
    }
    const top = store.get().chats.inbox.rows!.slice(0, AHEAD_ROWS).map((row) => row.chat);
    expect(mail.asked.filter((each) => each.startsWith("several:"))).toEqual([`several:${top.join(",")}`]);
    expect(count(mail, "threads:")).toBe(0);
    expect(count(mail, "thread:")).toBe(AHEAD_THREADS);
  });

  test("it marks nothing read", async () => {
    const mail = fakeMail();
    const marked: string[] = [];
    mail.api.seen = async (thread) => void marked.push(thread);
    start(mail);
    await settle();
    expect(count(mail, "thread:")).toBeGreaterThan(0);
    expect(marked).toEqual([]);
  });

  test("pressing what is already on its way waits for that answer, and asks once", async () => {
    const mail = fakeMail({ threads: manyThreads(20) });
    const waiting = slow(mail, "several");
    const { store } = start(mail);
    await settle();
    const chat = store.get().chats.inbox.rows![0]!.chat;
    void store.openThreads(chat);
    expect(store.get().threads[chat]!.open.rows).toBeNull();
    waiting.splice(0).forEach((done) => done());
    await settle();
    expect(store.get().threads[chat]!.open.rows).toHaveLength(1);
    expect(count(mail, "threads:")).toBe(0);
  });

  test("what the chats open on is asked for as their list lands, while Asks is still on its way", async () => {
    const mail = fakeMail();
    mail.api.asks = () => new Promise(() => {});
    start(mail);
    await settle();
    expect(count(mail, "several:")).toBe(1);
  });

  test("after a dropped connection the chat that is open is asked for again, with none of its threads open", async () => {
    const mail = fakeMail({ threads: manyThreads(20) });
    const { store } = start(mail);
    await settle();
    const [first, second] = store.get().chats.inbox.rows!.map((row) => row.chat);
    await store.openThreads(first!);
    await store.openThreads(second!);
    const before = count(mail, `threads:${second}`);
    store.refresh();
    await settle();
    expect([count(mail, `threads:${second}`), count(mail, `threads:${first}`)]).toEqual([before + 1, 1]);
  });

  test("a chat the shared read leaves out is asked for alone", async () => {
    const mail = fakeMail({ threads: manyThreads(3) });
    mail.api.several = async () => ({});
    const { store } = start(mail);
    await settle();
    expect(count(mail, "threads:")).toBe(3);
    expect(Object.values(store.get().threads).every((each) => each.open.rows?.length === 1)).toBe(true);
  });

  test("a row under the pointer goes before the ones already waiting", async () => {
    const mail = fakeMail({ threads: manyThreads(60) });
    const waiting = slow(mail, "thread");
    const { store } = start(mail);
    await settle();
    const chat = store.get().chats.inbox.rows![40]!.chat;
    store.expect({ chat });
    waiting.shift()!();
    await settle();
    expect(mail.asked.filter((each) => each.startsWith("thread"))[AHEAD_AT_ONCE]).toBe(`threads:${chat}`);
  });
});

describe("what was held", () => {
  test("a thread taken away since is not drawn any more once the server says so", async () => {
    const mail = fakeMail();
    const { store } = start(mail);
    await settle();
    const thread = FAKE_THREADS[0]!.thread;
    store.watch(thread);
    await settle();
    expect(store.get().mail[thread]!.rows).not.toBeNull();
    for (const status of [404, 403]) {
      mail.api.thread = async () => Promise.reject(refused(status));
      store.refresh();
      await settle();
      expect(store.get().mail[thread]).toMatchObject({ rows: null, thread: null, failed: true });
    }
  });

  test("a read that only fails takes no words away", async () => {
    const mail = fakeMail();
    const { store } = start(mail);
    await settle();
    const thread = FAKE_THREADS[0]!.thread;
    store.watch(thread);
    await settle();
    mail.api.thread = async () => Promise.reject(refused(503));
    store.refresh();
    await settle();
    expect(store.get().mail[thread]!.rows).not.toBeNull();
  });

  describe("across closing the page", () => {
    const copy = (workspace = "w1", scope: Parameters<typeof savedMailCopy>[1] = "private") => savedMailCopy<SavedMail, MailState>(workspace, scope, ME);
    beforeEach(() => forgetSavedMail());

    test("it opens on everything it held, with nothing still loading", async () => {
      const first = start(fakeMail(), copy());
      await settle();
      const thread = FAKE_THREADS[0]!.thread;
      first.store.watch(thread);
      await settle();
      first.stop();
      const { store } = start(fakeMail(), copy());
      const { chats, mail } = store.get();
      expect(chats.inbox.rows!.length).toBeGreaterThan(0);
      expect(mail[thread]!.rows!.length).toBeGreaterThan(0);
      expect(mail[thread]).toMatchObject({ loading: false, fresh: null });
    });

    test("another workspace, or another role in it, gets none of it", async () => {
      const { stop } = start(fakeMail(), copy());
      await settle();
      stop();
      expect(copy().held()).not.toBeNull();
      expect(copy("w2").held()).toBeNull();
      expect(copy("w1", "team").held()).toBeNull();
    });

    test("a page closed after a sign-out, or after leaving the workspace, puts nothing back", async () => {
      for (const forget of [forgetSavedMail, () => forgetSavedMailOf("w1"), () => void endSession()]) {
        forgetSavedMail();
        const { stop } = start(fakeMail(), copy());
        await settle();
        forget();
        stop();
        expect(copy().held()).toBeNull();
      }
    });
  });
});
