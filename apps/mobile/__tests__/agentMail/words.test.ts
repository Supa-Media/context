/** What Agent Mail says and in what order (`agentMail/data/words.ts`). */

import { afterEach, describe, expect, test } from "@jest/globals";
import { topicOf } from "../../features/console/agentMail/data/compose";
import { askedWords, answeredAt, closedWords, doneGroup, cutLong, owesWords, dueWords, join, keepOrder, LONG, marked, messageTime, missing, nameOf, asksInOrder, orderAsks, orderMine, orderChats, rowTime, tailWords, threadLine, unreadWords, waitedMessage, NOT_SENT, refusedWords, unsentWords } from "../../features/console/agentMail/data/words";
import { knowPeople, namesOf, sharedNames, shownName } from "../../features/console/agentMail/data/names";
import type { AskRow, ChatRow, MessageRow, ThreadRow } from "../../features/console/agentMail/data/types";
import { PEOPLE } from "../../features/console/agentMail/fake/people";

const NOW = new Date(2026, 5, 16, 13, 40).getTime();
const at = (hour: number, minute = 0, back = 0) => new Date(2026, 5, 16 - back, hour, minute).toISOString();
const chat = (name: string, last: string, more: Partial<ChatRow> = {}): ChatRow => ({ chat: name, with: [], section: "others", last_at: last, waiting_on_you: false, unread: false, ...more });
const thread = (more: Partial<ThreadRow>): ThreadRow => ({ thread: "t", topic: "Rope", state: "open", waiting_on: null, since: null, last_at: at(9), last_from: "marlow", excerpt: "It came.", count: 1, unread: false, closed_by: null, reason: null, ...more });
const message = (id: string, from: string, to: string, kind: MessageRow["kind"], when: string): MessageRow => ({ message: id, at: when, from, to, kind, text: id, reply_to: null });

describe("times", () => {
  test("the clock today, then Yesterday, then the date", () => {
    expect([rowTime(at(1, 59), NOW), rowTime(at(20, 0, 1), NOW), rowTime(at(9, 0, 5), NOW)]).toEqual(["1:59 AM", "Yesterday", "Jun 11"]);
    expect([messageTime(at(1, 59), NOW), messageTime(at(20, 59, 1), NOW)]).toEqual(["1:59 AM", "Yesterday, 8:59 PM"]);
    expect(rowTime(new Date(2025, 11, 30, 9).toISOString(), NOW)).toBe("Dec 30, 2025");
    expect(rowTime("nonsense", NOW)).toBe("");
    // What a done topic sits under: the last seven days, the rest of this month, a month by name, another year with it.
    expect([doneGroup(at(20, 0, 1), NOW), doneGroup(new Date(2026, 5, 3, 9).toISOString(), NOW), doneGroup(new Date(2026, 3, 3, 9).toISOString(), NOW), doneGroup(new Date(2025, 11, 30, 9).toISOString(), NOW), doneGroup("nonsense", NOW)]).toEqual(["This week", "Earlier in June", "April", "December 2025", "Earlier"]);
  });
  test("a deadline in words", () => {
    expect([dueWords(at(12), NOW), dueWords(at(9), NOW), dueWords(at(9, 30), NOW), dueWords(at(9, 0, 1), NOW)]).toEqual(["Was due at noon", "Was due at 9 AM", "Was due at 9:30 AM", "Was due yesterday"]);
  });
});

describe("what is not read", () => {
  test("a chat's number, and none for a chat that is read or not counted", () => {
    const words = (more: Partial<ChatRow>) => unreadWords(chat("a", at(9), more));
    expect([words({ unread: true, unread_count: 3 }), words({ unread: true, unread_count: 100 }), words({ unread: true }), words({ unread_count: 0 })]).toEqual(["3", "99+", null, null]);
  });
  test("two chats with one name each say which position; a chat of its own title and a lone name don't", () => {
    const pip = (id: string, seat: string) => [{ id, name: "Pip", seat, kind: "bot" as const }];
    const rows = [chat("a", at(9), { with: pip("pos-3", "Lead") }), chat("b", at(9), { with: pip("pos-9", "Night desk") }), chat("c", at(9), { with: pip("pos-3", "Lead"), title: "Logbook" }), chat("d", at(9), { with: [PEOPLE.marlow!] })];
    expect([...sharedNames(rows)]).toEqual(["a", "b"]);
  });
});

describe("order", () => {
  test("what waits leads, then the newest", () => {
    const rows = [chat("old", at(8)), chat("new", at(11)), chat("waits", at(7), { waiting_on_you: true }), chat("late", at(6), { overdue: true })];
    expect(orderChats(rows).map((each) => each.chat)).toEqual(["waits", "late", "new", "old"]);
  });
  test("late asks lead, then the newest", () => {
    const ask = (id: string, since: string, overdue = false) => ({ ask: id, since, overdue }) as AskRow;
    expect(orderAsks([ask("a", at(9)), ask("b", at(13)), ask("late", at(2), true)]).map((each) => each.ask)).toEqual(["late", "b", "a"]);
  });
  test("of the reader's own asks, what their assistant left for them leads, late or not", () => {
    const ask = (id: string, since: string, looked: AskRow["looked"], overdue = false) => ({ ask: id, since, overdue, looked }) as AskRow;
    const left = { name: "Pip", why: null };
    const you = [ask("new", at(13), null), ask("left", at(9), left), ask("late", at(2), null, true), ask("left late", at(3), left, true)];
    expect(orderMine(you).map((each) => each.ask)).toEqual(["left late", "left", "late", "new"]);
    // Somebody else's assistant sorted theirs, which changes nothing about where they stand here.
    expect(asksInOrder({ you: [], directs: you, team: [], later: [] }).map((each) => each.ask)).toEqual(["left late", "late", "new", "left"]);
  });
  test("rows on screen keep their places when the current ones land", () => {
    const shown = ["a", "b", "c"];
    expect(keepOrder(shown, ["d", "c", "a"], (each) => each)).toEqual(["a", "c", "d"]);
  });
  test("a row sent again on the next page is drawn once", () => {
    expect(join(["a", "b"], ["b", "c"], (each) => each)).toEqual(["a", "b", "c"]);
  });
});

describe("a thread's line", () => {
  test("who it waits on, who wrote last, and who closed it", () => {
    const line = (more: Partial<ThreadRow>, two = false) => threadLine(thread(more), "ada", PEOPLE, two).words;
    expect(line({ waiting_on: "ada" })).toBe("Waiting on you");
    expect(line({ waiting_on: "bram" })).toBe("Waiting on Bram");
    expect(line({ waiting_on: "bram", progress: true })).toBe("Bram replied, not done yet");
    expect(line({ waiting_on: "pos-9", progress: true })).toBe("Someone replied, not done yet");
    expect(line({ waiting_on: "ada", progress: true })).toBe("Waiting on you");
    expect(line({})).toBe("It came.");
    expect(line({}, true)).toBe("Marlow: It came.");
    expect(line({ last_from: "ada" })).toBe("You: It came.");
    expect(line({ last_from: "ada", last_app: "Claude · @ada" })).toBe("Claude, for you: It came.");
    // Sent from this page: signed by the app itself, and still their own words.
    expect(line({ last_from: "ada", last_app: "Context this app · @ada" })).toBe("You: It came.");
    expect(line({ state: "closed", closed_by: "ada" })).toBe("Marked done by you");
    expect(closedWords({ closed_by: null, reason: null }, "ada", PEOPLE)).toBe("Done after a quiet day");
  });
  test("under a question: an update from whoever it waits on is not an answer", () => {
    expect(tailWords(thread({ waiting_on: "bram", progress: true }), "ada", PEOPLE, Date.now())).toBe("Bram replied, not done yet");
    expect(tailWords(thread({ waiting_on: "bram" }), "ada", PEOPLE, Date.now())).toMatch(/^Waiting on Bram/);
  });
  test("an id nobody named is never shown", () => {
    expect(nameOf("pos-9", PEOPLE)).toBe("someone");
  });
});

describe("a conversation", () => {
  const talk = [message("q1", "marlow", "ada", "ask", at(9)), message("a1", "ada", "marlow", "reply", at(10)), message("q2", "marlow", "ada", "ask", at(11)), message("n", "marlow", "ada", "note", at(12))];
  test("the wait sits under the last question, and an answered one says when", () => {
    expect(waitedMessage(talk, "ada")?.message).toBe("q2");
    // Her own line opening it again asks her nothing.
    expect(waitedMessage([...talk, message("r", "ada", "ada", "ask", at(13))], "ada")?.message).toBe("q2");
    expect(waitedMessage(talk, null)).toBeNull();
    expect(answeredAt(talk, "ada")).toEqual({ q1: at(10) });
  });
  test("a long message is cut at a paragraph", () => {
    const text = `${"a".repeat(300)}\n\n${"b".repeat(500)}`;
    expect(text.length).toBeGreaterThan(LONG);
    expect(cutLong(text)).toBe("a".repeat(300));
    expect(cutLong("word ".repeat(200)).length).toBeLessThanOrEqual(481);
    expect(cutLong("short")).toBe("short");
  });
});

test("a new thread needs a message, and takes a subject or is named by its first line", () => {
  // The subject is the writer's to give or leave (Dev, 2026-12-24).
  expect(missing({ subject: "", words: "Hello" })).toBeNull();
  const topic = (draft: object) => topicOf({ subject: "", words: "", ...draft });
  expect(topic({ subject: "  Rope  ", words: "Hello" })).toBe("Rope");
  expect(topic({ words: "  Are **we** ready?\nThe tide turns at six." })).toBe("Are we ready?");
  expect(topic({ words: "sail ".repeat(30) })).toBe(`${"sail ".repeat(14).trim()}…`);
  // What was typed names it before a quote or a file does, and the Markdown those are sent as never shows.
  const quotes = [{ id: "q", words: "Larch or oak", note: "" }];
  const files = [{ name: "slipway.png", state: { is: "stored", leaf: "f1.png" } }];
  expect(topic({ words: "Oak", quotes, files })).toBe("Oak");
  expect(topic({ quotes: [{ ...quotes[0], note: "Oak, please" }] })).toBe("Oak, please");
  expect(topic({ quotes, files })).toBe("Larch or oak");
  expect(topic({ files })).toBe("slipway.png");
  expect(topic({})).toBe("No subject");
  expect(missing({ subject: "Rope", words: "  " })).toEqual({ field: "words", say: "Write a message to send this." });
  expect(missing({ subject: "Rope", words: "Hello" })).toBeNull();
  expect(missing({ subject: null, words: "Hello" })).toBeNull();
});

test("a found word is marked, with a little before it", () => {
  expect(marked("The new slipway plan", "SLIP")).toEqual({ before: "The new ", hit: "slip", after: "way plan" });
  expect(marked("one two three four five six seven slipway", "slip").before.startsWith("… ")).toBe(true);
  expect(marked("nothing", "slip")).toEqual({ before: "nothing", hit: "", after: "" });
});

describe("a person's name", () => {
  const ada = { id: "pos-1", name: "@ada", seat: "Harbor lead", kind: "person" as const };
  const bram = { id: "@bram", name: "@bram", seat: "", kind: "person" as const };
  afterEach(() => knowPeople([]));

  test("is the one on their account, and their handle where it has none or they are not in the workspace", () => {
    knowPeople([{ handle: "ada", name: " Ada Reyes " }, { handle: "bram" }, { name: "No Handle" }]);
    expect([shownName(ada), shownName(bram), shownName({ ...bram, name: "@visitor" })]).toEqual(["Ada Reyes", "@bram", "@visitor"]);
    expect(namesOf([ada, bram])).toBe("Ada Reyes and @bram");
  });

  test("is their handle where two people share a name, so neither is taken for the other", () => {
    knowPeople([{ handle: "ada", name: "Ada" }, { handle: "bram", name: "ada" }]);
    expect(namesOf([ada, bram])).toBe("@ada and @bram");
  });

  test("never names a bot that happens to answer to the same word", () => {
    knowPeople([{ handle: "ada", name: "Ada Reyes" }]);
    expect(shownName({ id: "@ada", name: "@ada", kind: "bot" })).toBe("@ada");
  });
});

test("a refused message gives the reason once, and only that it didn't go where there was none", () => {
  expect(refusedWords("They aren't in this conversation any more.")).toBe("Didn’t send. They aren't in this conversation any more.");
  expect(refusedWords(NOT_SENT)).toBe("Didn’t send.");
  expect(refusedWords(NOT_SENT, true)).toBe("Didn’t send. Keep this tab open until you send it again.");
});
test("one only this tab holds says to keep the tab open, whether or not there is a network", () => {
  expect(unsentWords(false)).toBe("Sending");
  expect(unsentWords(false, true)).toBe("Sending. Keep this tab open until it goes.");
  expect(unsentWords(true, true)).toBe("Waiting to send. Keep this tab open until it goes.");
});

test("an ask's row says the question itself, and who owes whom", () => {
  const people = { ada: { id: "ada", name: "Ada", seat: "", kind: "bot" }, bo: { id: "bo", name: "Bo", seat: "", kind: "bot" } } as never;
  const ask = (excerpt: string, more = {}) => ({ from: "ada", waiting_on: "bo", title: null, excerpt, ...more }) as never;
  expect(askedWords(ask("The program prints at four. Should I put you or Bo down?"), people)).toBe("Ada asked: Should I put you or Bo down?");
  expect(askedWords(ask("I would open with the tide table. All right?", { title: "Crew" }), people)).toBe("Ada asked in Crew: I would open with the tide table. All right?");
  expect(askedWords(ask("Send the file, please."), people)).toBe("Ada asked: Send the file, please.");
  expect(owesWords(ask(""), "me", people)).toBe("Bo owes Ada an answer");
  expect(owesWords(ask("", { from: "me" }), "me", { ...(people as object), me: { id: "me", name: "Me" } } as never)).toBe("Bo owes you an answer");
  expect(owesWords(ask("", { progress: true }), "me", people)).toBe("Bo replied, not done yet");
  expect(owesWords(ask("", { from: "gone" }), "me", people)).toBe("Waiting on Bo");
});
