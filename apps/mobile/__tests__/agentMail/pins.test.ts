/**
 * The chats a person pinned, and whose chats are "Your people" (`packages/mail/screens/app/data/pins.ts`, `data/names.ts`,
 * `MailStore.pin`), over made-up mail and the gateway's own answers.
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `pinsWith` answering only what the server said → "shows at once";
 *  2. the pin left in place when the server refuses → "is put back";
 *  3. `telling` not waited for → "pressed twice";
 *  4. `pressed` dropped as the server answers, before the read → "never flickers";
 *  5. the `pins` frame not heard → "another device";
 *  6. `saidPins` left out of `saw` → "read from the top row";
 *  7. `newWith` dropped from `liveApi.pin` → "no mail yet" fails;
 *  8. `section` read as it was, "directs" or "others" → "bosses, then peers" fails.
 */

import { afterEach, expect, jest, test } from "@jest/globals";
import { isYours, yourPeople } from "../../../../packages/mail/screens/app/data/names";
import { NOT_PINNED, pinsWith, sectionNamed, sectionsOf, unpinned } from "../../../../packages/mail/screens/app/data/pins";
import { MailStore } from "../../../../packages/mail/screens/app/data/store";
import type { ChatRow } from "../../../../packages/mail/screens/app/data/types";
import { fakeMail } from "../../../../packages/mail/screens/app/fake/api";
import { FAKE_THREADS } from "../../../../packages/mail/screens/app/fake/mail";
import { fakeSaved } from "../../../../packages/mail/screens/app/fake/ports";
import { ME, chatOf } from "../../../../packages/mail/screens/app/fake/people";
import { liveApi } from "../../../../packages/mail/screens/app/live/liveApi";
import { frameOf } from "../../../../packages/mail/screens/app/live/liveSocket";
import { newChatWith, Wire } from "../../../../packages/mail/screens/app/live/wire";

const settle = async () => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
};
const MARLOW = chatOf("marlow", ME);
const QUILL = chatOf("quill", ME);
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
const pins = (store: MailStore) => store.get().pins.map((row) => row.chat);
const rowOf = (store: MailStore, chat: string) => store.get().chats.inbox.rows!.find((row) => row.chat === chat)!;

test("a pinned chat shows at once, last in the row, and stays once the server has it", async () => {
  const { store, mail } = await opened(fakeMail({ pins: [QUILL] }));
  expect(pins(store)).toEqual([QUILL]);
  const done = store.pin(rowOf(store, MARLOW), true);
  expect(pins(store)).toEqual([QUILL, MARLOW]);
  expect(await done).toBeNull();
  expect(pins(store)).toEqual([QUILL, MARLOW]);
  expect(mail.asked).toContain(`pin:${MARLOW}`);
  const off = store.pin(rowOf(store, QUILL), false);
  expect(pins(store)).toEqual([MARLOW]);
  await off;
  expect(pins(store)).toEqual([MARLOW]);
});

test("one the server would not take is put back, with why", async () => {
  const { store, mail } = await opened(fakeMail({ pins: [QUILL] }));
  mail.api.pin = async () => "You've pinned 50 chats. Unpin one first.";
  expect(await store.pin(rowOf(store, MARLOW), true)).toBe("You've pinned 50 chats. Unpin one first.");
  expect(pins(store)).toEqual([QUILL]);
  mail.api.pin = async () => Promise.reject(new Error("offline"));
  expect(await store.pin(rowOf(store, MARLOW), true)).toBe(NOT_PINNED);
  await store.pin(rowOf(store, QUILL), false);
  expect(pins(store)).toEqual([QUILL]);
});

test("pressed twice, the last press wins on the page and at the server, in order", async () => {
  const { store, mail } = await opened();
  const { pin } = mail.api;
  const waiting: (() => void)[] = [];
  const told: boolean[] = [];
  mail.api.pin = async (chat, on) => {
    told.push(on);
    await new Promise<void>((done) => void waiting.push(done));
    return await pin(chat, on);
  };
  const row = rowOf(store, MARLOW);
  const both = [store.pin(row, true), store.pin(row, false)];
  await settle();
  expect([pins(store), told]).toEqual([[], [true]]);
  waiting.shift()!();
  await settle();
  expect(told).toEqual([true, false]);
  waiting.shift()!();
  await Promise.all(both);
  expect(pins(store)).toEqual([]);
});

test("a pin never flickers while an older read lands, or where the read after it fails", async () => {
  const { store, mail } = await opened();
  const { chats } = mail.api;
  const seen: string[][] = [];
  store.subscribe(() => seen.push(pins(store)));
  const stale = await chats("inbox");
  mail.api.chats = async () => stale;
  const done = store.pin(rowOf(store, MARLOW), true);
  store.refresh();
  mail.api.chats = async () => Promise.reject(new Error("offline"));
  await done;
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((each) => each.length === 1)).toBe(true);
  expect(pins(store)).toEqual([MARLOW]);
});

test("a pin made on another device arrives by itself", async () => {
  const { store, mail } = await opened();
  await mail.api.pin(MARLOW, true);
  expect(frameOf(JSON.stringify({ t: "pins" }))).toEqual({ t: "pins" });
  mail.push({ t: "pins" });
  await settle();
  expect(pins(store)).toEqual([MARLOW]);
});

test("a chat of the team's can be pinned, and its pin is saved for the next opening", async () => {
  const theirs = FAKE_THREADS.find((each) => !each.chat.split("--").includes(ME))!.chat;
  const { store, saved } = await opened(fakeMail({ pins: [theirs] }));
  expect(pins(store)).toEqual([theirs]);
  expect(saved.read()!.pins!.map((row) => row.chat)).toEqual([theirs]);
  const next = new MailStore(fakeMail().api, null, saved, ME);
  expect(pins(next)).toEqual([theirs]);
});

test("mail read from the top row counts down there too", async () => {
  const first = FAKE_THREADS.find((each) => each.unread === true && each.chat.split("--").includes(ME))!;
  const { store } = await opened(fakeMail({ pins: [first.chat] }));
  const before = store.get().pins[0]!.unread_count!;
  await store.openThreads(first.chat);
  store.watch(first.thread);
  await settle();
  expect(store.get().pins[0]!.unread_count).toBe(before - 1);
});

test("someone there is no mail with yet is pinned by who they are, and the answer says why not", async () => {
  const wire = new Wire("ada");
  const rhea = { id: "pos-8", name: "Rhea", seat: "Owner", kind: "person" };
  const quiet = { chat: "pos-1--pos-8", with: [rhea], section: "bosses", last_at: null };
  const page = wire.chats({ me: ["ada", "pos-1"], people: {}, next: null, chats: [quiet], pinned: [{ ...quiet, section: "others" }] });
  expect([page.chats, page.pinned!].map((rows) => rows.map((row) => row.chat))).toEqual([[newChatWith("pos-8")], [newChatWith("pos-8")]]);
  expect(wire.chats({ me: [], people: {}, next: null, chats: [] }).pinned).toBeUndefined();
  const sent: unknown[] = [];
  let answer: { status: number; body: unknown } | null = { status: 200, body: { ok: true } };
  const api = liveApi(async (body) => (sent.push(body), answer), wire);
  expect(await api.pin(page.chats[0]!.chat, true)).toBeNull();
  expect(sent).toEqual([{ pin: { chat: "pos-8", on: true } }]);
  answer = { status: 409, body: { problem: "Unpin one first." } };
  expect(await api.pin("pos-1--pos-3", true)).toBe("Unpin one first.");
  answer = null;
  expect(await api.pin("pos-1--pos-3", true)).toBe(NOT_PINNED);
});

const row = (chat: string, section: ChatRow["section"], names = [chat]): ChatRow => ({ chat, section, with: names.map((name) => ({ id: name, name, seat: "Seat", kind: "bot" })), last_at: "", waiting_on_you: false, unread: false });

test("your people are bosses, then peers, then directs, and a group is none of them", () => {
  const wire = new Wire("ada");
  const said = ["directs", "others", "peers", "bosses", "later"].map((section, n) => ({ chat: `c${n}`, with: [{ id: `p${n}`, name: `P${n}`, seat: "Seat" }], section, last_at: n + 1 }));
  const { chats } = wire.chats({ me: ["ada"], people: {}, next: null, chats: said });
  expect(yourPeople(chats).map((each) => each.section)).toEqual(["bosses", "peers", "directs"]);
  expect(chats.filter((each) => !isYours(each)).map((each) => each.section)).toEqual(["others", "others"]);
  expect(isYours(row("g", "peers", ["bram", "wren"]))).toBe(false);
});

test("a pinned chat is not listed twice", () => {
  const rows = [row("a", "bosses"), row("b", "others")];
  const on = pinsWith([rows[0]!], new Map());
  expect(unpinned(rows, on).map((each) => each.chat)).toEqual(["b"]);
});

test("a chat moved to a section leaves its old place at once, goes last there, and the section it emptied is gone", async () => {
  const { store } = await opened(fakeMail({ pins: [QUILL], filed: { Money: [MARLOW] } }));
  const places = () => store.get().pins.map((row) => [row.chat, row.filed]);
  expect(places()).toEqual([[QUILL, undefined], [MARLOW, "Money"]]);
  const done = store.pin(rowOf(store, QUILL), true, "Money");
  expect(places()).toEqual([[MARLOW, "Money"], [QUILL, "Money"]]);
  expect(await done).toBeNull();
  expect(places()).toEqual([[MARLOW, "Money"], [QUILL, "Money"]]);
  await store.pin(rowOf(store, MARLOW), true);
  expect(places()).toEqual([[QUILL, "Money"], [MARLOW, undefined]]);
  expect(sectionsOf(store.get().pins).sections.map(({ name, rows }) => [name, rows.length])).toEqual([["Money", 1]]);
});

test("a section's name is one line, one of theirs whatever its case, and 40 letters at most", () => {
  expect(["  Design   crew ", "MONEY", " ", "x".repeat(40), "x".repeat(41)].map((said) => sectionNamed(said, ["Money"]))).toEqual(["Design crew", "Money", null, "x".repeat(40), null]);
});
