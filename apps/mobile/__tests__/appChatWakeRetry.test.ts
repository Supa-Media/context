/**
 * @jest-environment jsdom
 */

/**
 * THE TEX CHAT AFTER A TAB WAKES: one quiet retry for a read, never for a write.
 *
 * The Tex panel showed "I could not reach Tex" at 8:45 AM ET (Seyi, 2026-12-09)
 * after the tab had slept: the panel's reads stopped at 8:39:35 and the first
 * one after waking failed, with no server error. A read that gets no answer is
 * now asked once more, with a freshly minted grant, once the page is in view.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. `chatPoster` without `readWithWakeRetry` (the first failure returned).
 *     → **fails**: `a chat read that gets no answer is asked once more, with a fresh grant`.
 *  2. Every op retried, the send included.
 *     → **fails**: `a send that gets no answer is never sent again`.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import type { GrantRefresh } from "../features/agent/consoleGrantCache";
import { chatPoster } from "../features/tex/chat/appChatRequest";
import { sendRequest, waitRequest } from "../features/tex/chat/appChatGateway";
import { WAKE_RETRY_PAUSE_MS } from "../features/app/wakeRetry";

const ROUTE = "https://mcp.context.test/tex/chat";

let auths: string[] = [];
let answers: Array<"throw" | { status: number; body: unknown }> = [];
let mints: GrantRefresh[] = [];

function mint(refresh: GrantRefresh): Promise<string> {
  mints.push(refresh);
  return Promise.resolve(`grant-${mints.length}`);
}

beforeEach(() => {
  jest.useFakeTimers();
  auths = [];
  answers = [];
  mints = [];
  (globalThis as { fetch?: unknown }).fetch = jest.fn(async (_url: string, init?: RequestInit) => {
    auths.push(((init?.headers ?? {}) as Record<string, string>).Authorization ?? "");
    const next = answers.shift();
    if (next === undefined || next === "throw") throw new TypeError("network down");
    return {
      status: next.status,
      json: async () => next.body,
      headers: { get: () => "application/json" },
    } as unknown as Response;
  });
});

afterEach(() => {
  jest.useRealTimers();
});

describe("waking", () => {
  test("a chat read that gets no answer is asked once more, with a fresh grant", async () => {
    answers = ["throw", { status: 200, body: { rows: [] } }];
    const post = chatPoster({ route: ROUTE, mint });
    const pending = post(waitRequest(null));
    await jest.advanceTimersByTimeAsync(WAKE_RETRY_PAUSE_MS + 10);
    const answer = await pending;

    expect(answer).toEqual({ status: 200, body: { rows: [] }, contentType: "application/json" });
    expect(auths).toEqual(["Bearer grant-1", "Bearer grant-2"]);
    expect(mints).toEqual([false, true]);
  });

  test("two failures in a row are still unreachable", async () => {
    answers = ["throw", "throw"];
    const post = chatPoster({ route: ROUTE, mint });
    const pending = post(waitRequest(null));
    await jest.advanceTimersByTimeAsync(WAKE_RETRY_PAUSE_MS + 10);

    expect(await pending).toBeNull();
    expect(auths).toHaveLength(2);
  });

  test("a send that gets no answer is never sent again", async () => {
    answers = ["throw", { status: 200, body: { msgId: "m1" } }];
    const post = chatPoster({ route: ROUTE, mint });
    const request = sendRequest("hi", { pictures: [], files: [], replyTo: null, seen: null });
    const pending = post(request);
    await jest.advanceTimersByTimeAsync(WAKE_RETRY_PAUSE_MS + 10);

    expect(await pending).toBeNull();
    expect(auths).toHaveLength(1);
  });

  test("while the page is hidden the retry waits for somebody to come back", async () => {
    const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      answers = ["throw", { status: 200, body: { rows: [] } }];
      const post = chatPoster({ route: ROUTE, mint });
      let settled = false;
      const pending = post(waitRequest(null)).then((answer) => {
        settled = true;
        return answer;
      });
      await jest.advanceTimersByTimeAsync(WAKE_RETRY_PAUSE_MS * 5);
      expect(settled).toBe(false);
      expect(auths).toHaveLength(1);

      visibility.mockReturnValue("visible");
      window.dispatchEvent(new Event("visibilitychange"));
      expect((await pending)?.status).toBe(200);
      expect(auths).toHaveLength(2);
    } finally {
      visibility.mockRestore();
    }
  });
});
