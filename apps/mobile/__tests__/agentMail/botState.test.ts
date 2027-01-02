/** How a bot is doing, as the page holds it: from a read or a frame, ending by itself, and said in few words. */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import type { BotSign } from "@context/shared/src/botSign.cjs";
import { botsIn, botStateOf, learnBot, signAt, statusWords, triesAgain, troubleOf, troubleWords } from "../../../../packages/mail/screens/app/data/botState";
import { MailStore } from "../../../../packages/mail/screens/app/data/store";
import type { MailParty } from "../../../../packages/mail/screens/app/data/types";
import { frameOf } from "../../../../packages/mail/screens/app/live/liveSocket";
import { Wire } from "../../../../packages/mail/screens/app/live/wire";

const NOW = new Date(2026, 11, 24, 13, 10).getTime();
const HOUR = 60 * 60_000;
const marlow: MailParty = { id: "pos-3", name: "marlow", seat: "Shipwright lead", kind: "bot" };
const sign = (more: Partial<BotSign> = {}): BotSign => ({ here: true, running: false, model: "Opus 5.6", backup: "Luna 6", ...more });
const midnight = new Date(2026, 11, 25).getTime();

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  botsIn(`ws-${Math.random()}`);
});
afterEach(() => void jest.useRealTimers());

test("a read says how each bot is, and the reader's own row and people carry nothing", () => {
  const wire = new Wire("@ada");
  const chat = (bot: unknown) => ({ chats: [{ chat: "pos-1--pos-3", with: [{ ...marlow, bot }], last_at: NOW }], people: {}, next: null });
  const read = wire.chats(chat(sign({ word: "offline", until: NOW + HOUR })));
  expect(read.chats[0]!.with[0]).toEqual(marlow);
  expect(botStateOf(marlow)?.word).toBe("offline");
  wire.chats(chat(sign()));
  expect(botStateOf(marlow)?.word).toBeUndefined();
  wire.chats(chat(undefined));
  expect(botStateOf(marlow)).toBeUndefined();
});

test("a frame changes it at once, reads nothing, and is heard while the page is away", () => {
  const reads: string[] = [];
  const api = new Proxy({}, { get: (_, name) => () => (reads.push(String(name)), new Promise(() => {})) });
  const store = new MailStore(api as never, null, null, "@ada");
  store.away(true);
  const frame = frameOf(JSON.stringify({ t: "bot", ids: ["marlow", "pos-3"], bot: sign({ word: "paused", why: { kind: "card" } }) }))!;
  store.hear(frame);
  expect(botStateOf(marlow)?.word).toBe("paused");
  expect(reads).toEqual([]);
});

test("what a sign says ends by itself, and another workspace's bots are forgotten", () => {
  learnBot(["pos-3"], sign({ word: "offline", until: NOW + HOUR }));
  jest.setSystemTime(NOW + HOUR);
  expect(botStateOf(marlow)).toEqual(sign());
  learnBot(["pos-3"], sign({ running: true, until: NOW + 2 * HOUR }));
  expect(botStateOf(marlow)?.running).toBe(true);
  botsIn("another");
  expect(botStateOf(marlow)).toBeUndefined();
});

test("once its first choice is tried again, that is its model and the other its backup", () => {
  const on = sign({ model: "Luna 6", first: "Opus 5.6", backup: null, retryAt: NOW + HOUR });
  expect(signAt(on, NOW)).toEqual(on);
  expect(signAt(on, NOW + HOUR)).toEqual(sign());
});

describe("the words", () => {
  const says = (why: BotSign["why"], word: BotSign["word"] = "offline") => troubleOf(sign({ word, ...(why === undefined ? {} : { why }) }), NOW);
  test("the word for everyone, and why for its own person", () => {
    expect(troubleOf(sign(), NOW)).toBeNull();
    expect(says(undefined)).toBe("Offline");
    expect(says({ kind: "card" }, "paused")).toBe("Paused");
    expect(says({ kind: "budget", until: midnight }, "paused")).toBe("Paused, out of budget until midnight");
    expect(says({ kind: "limit", until: NOW + HOUR }, "paused")).toBe("Paused, its plan is used up until 2:10 PM");
    expect(says({ kind: "stopped", until: NOW + HOUR }, "stopped")).toBe("Stopped, its last run failed, tries again at 2:10 PM");
    expect(says({ kind: "failing", count: 3 })).toBe("Offline, its last 3 runs failed");
    expect(says({ kind: "sign-in" })).toBe("Offline, it has no sign-in");
    expect(says({ kind: "stuck", since: NOW - HOUR })).toBe("Offline, mail has waited since 12:10 PM");
    expect(says({ kind: "checks", since: NOW - 26 * HOUR })).toBe("Offline, last checked in Yesterday, 11:10 AM");
  });

  test("its details say what it is doing, and only a bot Context runs is called free", () => {
    expect([sign(), sign({ running: true }), sign({ word: "stopped" }), sign({ here: false }), undefined].map((each) => statusWords(each, NOW))).toEqual(["Free", "Working", "Stopped", null, null]);
    expect(triesAgain(sign(), NOW)).toBeNull();
    expect(triesAgain(sign({ first: "Opus 5.6", retryAt: NOW + HOUR }), NOW)).toBe("Tries Opus 5.6 again after 2:10 PM");
  });

  test("a chat with several sides says nothing: whose problem it is would be a guess", () => {
    learnBot(["pos-3"], sign({ word: "paused" }));
    expect(troubleWords([marlow])).toBe("Paused");
    expect(troubleWords([marlow, { ...marlow, id: "bram", name: "bram" }])).toBeNull();
  });
});
