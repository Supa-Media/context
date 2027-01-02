/**
 * Marking a topic unread again (Dev, 2026-12-24), in what the page holds (`packages/mail/screens/app/data/store.ts`, `data/unread.ts`).
 *
 * Sabotage, each confirmed to fail a case here:
 *  - `recount` dropped from `unread` and "shows at once" fails;
 *  - the check for one already unread dropped and "counts once" fails;
 *  - the reads after a refusal dropped and "is put back" fails.
 */

import { afterEach, expect, test } from "@jest/globals";
import { MailStore } from "../../../../packages/mail/screens/app/data/store";
import { NOT_UNREAD } from "../../../../packages/mail/screens/app/data/unread";
import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_THREADS } from "../../../../packages/mail/screens/app/fake/mail";
import { ME } from "../../../../packages/mail/screens/app/fake/people";
import { fakeSaved } from "../../../../packages/mail/screens/app/fake/ports";

const settle = async () => {
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
};
const READ = FAKE_THREADS.find((each) => each.unread !== true && each.closed !== true && each.chat.includes(ME))!;
let stop = () => {};
async function opened(mail = fakeMail()) {
  const store = new MailStore(mail.api, mail.live, fakeSaved(), ME);
  stop = store.open();
  await settle();
  await store.readThreads(READ.chat);
  const chat = () => store.get().chats.inbox.rows!.find((each) => each.chat === READ.chat)!;
  const topic = () => store.get().threads[READ.chat]!.open.rows!.find((each) => each.thread === READ.thread)!;
  return { store, mail, chat, topic };
}
afterEach(() => stop());

test("it shows at once on the topic and its chat, counts once, and opening the topic ends it", async () => {
  const { store, mail, chat, topic } = await opened();
  const before = chat().unread_count ?? 0;
  expect(topic().unread).toBe(false);
  const kept = store.unread(READ.chat, READ.thread);
  expect([topic().unread, chat().unread, chat().unread_count]).toEqual([true, true, before + 1]);
  expect(await kept).toBeNull();
  expect(await store.unread(READ.chat, READ.thread)).toBeNull();
  expect(chat().unread_count).toBe(before + 1);
  expect(mail.asked.filter((each) => each === `unread:${READ.thread}`)).toHaveLength(1);
  store.watch(READ.thread);
  await settle();
  store.saw(READ.thread);
  await settle();
  expect([topic().unread, chat().unread_count]).toEqual([false, before]);
  expect(mail.asked).toContain(`seen:${READ.thread}`);
});

test("one the server would not keep is put back, and says so", async () => {
  const mail = fakeMail();
  mail.api.unread = () => Promise.reject(new Error("no"));
  const { store, chat, topic } = await opened(mail);
  const before = chat().unread_count ?? 0;
  expect(await store.unread(READ.chat, READ.thread)).toBe(NOT_UNREAD);
  await settle();
  expect([topic().unread, chat().unread_count ?? 0]).toEqual([false, before]);
});
