/**
 * What the app takes of Agent Mail's early start (`packages/mail/screens/page/mailAhead.ts`): once, for its own session and
 * workspace, while the page is opening.
 */

import { describe, expect, jest, test } from "@jest/globals";
import { createMailAhead, GRANT_STALLED_MS, MAIL_AHEAD_MS } from "../../../../packages/mail/screens/page/mailAhead";

const SESSION = "session1234";
const jwt = `h.${btoa(JSON.stringify({ sub: `u|${SESSION}` }))}.s`;
const GRANT = { accessToken: "cat_1", expiresAt: 5, scopes: ["read"] };
const INBOX = { ask: "chats", view: "inbox" };
const ok = (body: unknown) => Promise.resolve({ status: 200, body });
function left(more: Record<string, unknown> = {}) {
  const host: { __mailAhead?: unknown } = { __mailAhead: { startedAt: 0, instanceId: "ahead-1", signedIn: Promise.resolve(jwt), workspaceId: Promise.resolve("w1"), grant: Promise.resolve(GRANT), inbox: ok("inbox"), asks: ok("asks"), ...more } };
  let time = 1_000;
  return { host, ahead: createMailAhead(host, () => time), wait: (ms: number) => void (time += ms) };
}

test("the token and each list are taken once, and nothing stays on the page", async () => {
  const { host, ahead } = left();
  expect(host.__mailAhead).toBeUndefined();
  expect(ahead.instanceId()).toBe("ahead-1");
  expect(await ahead.grant("w1", SESSION)).toEqual(GRANT);
  expect(await ahead.grant("w1", SESSION)).toBeNull();
  expect(await ahead.answer("w1", INBOX)).toEqual({ status: 200, body: "inbox" });
  expect(await ahead.answer("w1", INBOX)).toBeNull();
  expect([ahead.has(INBOX), ahead.has({ ask: "asks" }), ahead.has({ ask: "thread", thread: "t" })]).toEqual([false, true, false]);
  expect(await ahead.answer("w1", { ask: "asks" })).toEqual({ status: 200, body: "asks" });
});

test("once a list is taken, it says when that was asked for, to that workspace, while the page opens", async () => {
  const { ahead, wait } = left();
  await ahead.grant("w1", SESSION);
  expect(ahead.askedAt("w1")).toBeNull();
  const landing = ahead.answer("w1", INBOX);
  expect([ahead.askedAt("w1"), ahead.askedAt("w2")]).toEqual([0, null]);
  await landing;
  wait(MAIL_AHEAD_MS);
  expect(ahead.askedAt("w1")).toBeNull();
});

test("the top chats' threads are given once, when every chat asked for was asked for early", async () => {
  const early = Promise.resolve({ chats: ["a", "b", "c"], answer: { status: 200, body: "threads" } });
  const of = (...chats: string[]) => ({ ask: "threads", chats });
  const { ahead } = left({ threads: early });
  await ahead.grant("w1", SESSION);
  expect([ahead.has(of("a")), ahead.has({ ask: "threads", chat: "a" })]).toEqual([true, false]);
  expect(await ahead.answer("w1", of("b", "a"))).toEqual({ status: 200, body: "threads" });
  expect(await ahead.answer("w1", of("b", "a"))).toBeNull();
  for (const threads of [early, Promise.resolve(null), Promise.resolve({ chats: ["a", "z"], answer: null }), undefined]) {
    const other = left({ threads }).ahead;
    await other.grant("w1", SESSION);
    expect(await other.answer("w1", of("a", "z"))).toBeNull();
  }
});

test("a token that stalls is given up on, and its lists with it", async () => {
  jest.useFakeTimers();
  try {
    const { ahead } = left({ grant: new Promise(() => {}) });
    const grant = ahead.grant("w1", SESSION);
    await jest.advanceTimersByTimeAsync(GRANT_STALLED_MS);
    expect(await grant).toBeNull();
    expect(await ahead.answer("w1", INBOX)).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

describe("it gives nothing", () => {
  test("to another session, or none", async () => {
    for (const session of ["another5678", null]) {
      const { ahead } = left();
      expect(await ahead.grant("w1", session)).toBeNull();
      expect(await ahead.answer("w1", INBOX)).toBeNull();
    }
  });
  test("for another workspace, and keeps it for its own", async () => {
    const { ahead } = left();
    expect(await ahead.grant("w2", SESSION)).toBeNull();
    expect(await ahead.grant("w1", SESSION)).toEqual(GRANT);
    expect(await ahead.answer("w2", INBOX)).toBeNull();
    expect(await ahead.answer("w1", INBOX)).not.toBeNull();
  });
  test("of a list before its token was taken", async () => {
    expect(await left().ahead.answer("w1", INBOX)).toBeNull();
  });
  test("for any other ask: the next page, Team, one thread", async () => {
    const { ahead } = left();
    await ahead.grant("w1", SESSION);
    for (const body of [{ ...INBOX, next: "n" }, { ask: "chats", view: "team" }, { ask: "asks", next: "n" }, { ask: "thread", thread: "t" }]) expect(await ahead.answer("w1", body)).toBeNull();
  });
  test("once the page is long open", async () => {
    const { ahead, wait } = left();
    await ahead.grant("w1", SESSION);
    wait(MAIL_AHEAD_MS);
    expect(await ahead.answer("w1", INBOX)).toBeNull();
  });
  test("where something failed, or is not what the script leaves", async () => {
    const failed = left({ grant: Promise.resolve(null) }).ahead;
    expect(await failed.grant("w1", SESSION)).toBeNull();
    expect(await failed.answer("w1", INBOX)).toBeNull();
    const refused = left({ inbox: Promise.resolve({ status: 503, body: null }) }).ahead;
    await refused.grant("w1", SESSION);
    expect(await refused.answer("w1", INBOX)).toBeNull();
    expect(createMailAhead({ __mailAhead: { startedAt: 0, instanceId: "<b>" } }).instanceId()).toBeUndefined();
    expect(await createMailAhead({}).grant("w1", SESSION)).toBeNull();
  });
});

test("signed out, it hands out nothing, a token still on its way included", async () => {
  let arrive!: (grant: unknown) => void;
  const { ahead } = left({ grant: new Promise((resolve) => (arrive = resolve)) });
  const waiting = ahead.grant("w1", SESSION);
  await Promise.resolve();
  await Promise.resolve();
  ahead.forget();
  arrive(GRANT);
  expect(await waiting).toBeNull();
  expect(await ahead.grant("w1", SESSION)).toBeNull();
  expect([ahead.has(INBOX), await ahead.answer("w1", INBOX), ahead.askedAt("w1")]).toEqual([false, null, null]);
});
