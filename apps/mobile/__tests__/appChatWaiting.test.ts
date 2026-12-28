/**
 * @jest-environment jsdom
 */

/**
 * WHEN THE CHAT STOPS WAITING FOR TEX, through the real chat logic (`useAppChat`) and the real page.
 *
 * A turn that failed left "Tex is working on it" up under "Tex didn't answer this" for two minutes, and after one of
 * them "Still working. This may take a while.": only a new text from Tex ended the wait. The line's own tests draw it
 * from a stand-in view, so they could not see it.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. `waitingAfter` ends only on a new text from Tex → every ending with no text fails.
 *  2. The `read.typing` check dropped → `a text Tex is still on keeps the wait` fails.
 *  3. The `readFrom` check dropped → `Try again ignores a read that began before it` fails.
 *  4. `since` kept after such a read → `a text that failed while an older read was open` fails.
 *  5. `retryRow` opens its turn with no row → `Try again that fails at once` fails.
 *  6. `edit` opens its turn on the edited row → `an edit of a text Tex already answered` fails.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

type Read = { rows: unknown[]; typing?: boolean; run?: unknown };
let state: Read = { rows: [] };
let version = 0;
let wake: (() => void) | null = null;
/** The next read never answers: what shows is what the one before it said. */
let hold = false;
const asked: string[] = [];

/** The route: a read is held until something changes, as the gateway holds it. */
const mockPost = async (body: unknown) => {
  const op = (body as { op: string }).op;
  asked.push(op);
  if (op !== "wait") return { status: 200, body: { msgId: "m1", ok: true, stopped: true }, contentType: "application/json" };
  if (hold) await new Promise<void>((resolve) => (wake = resolve));
  if ((body as { since?: string | null }).since === `d${version}`) await new Promise<void>((resolve) => (wake = resolve));
  return { status: 200, body: { ...state, digest: `d${version}` }, contentType: "application/json" };
};
jest.mock("../features/tex/chat/appChatRequest", () => ({ chatPoster: () => mockPost }));
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => async () => ({ accessToken: "fake" }) }));

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TexChatView } from "../features/tex/chat/TexChatTab";
import { useAppChat, type AppChatView } from "../features/tex/chat/useAppChat";
import { forgetRememberedChats } from "../features/tex/chat/appChatView";

const NOW = Date.UTC(2026, 11, 24, 15, 20, 0);
let view: AppChatView;
let root: Root;
let host: HTMLElement;

function Chat() {
  view = useAppChat({ workspaceId: "ws-1", endpoint: "https://mcp.context.test/mcp", enabled: true });
  return createElement(TexChatView, { view });
}

const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
/** The chat changes on the server, and the held read answers. */
const serve = async (next: Read) => {
  state = next;
  version += 1;
  const held = wake;
  wake = null;
  held?.();
  await pass(50);
};
const mine = (over: object = {}) => ({ id: "m1", who: "me", kind: "text", text: "go", at: NOW, ...over });
const RUN = { turn: "t1", covers: ["m1"], startedAt: NOW, steps: [] };
const line = () => host.querySelector('[data-testid="tex-working"]');
const stopKey = () => document.querySelector('[aria-label="Stop Tex"]');
const gone = () => {
  expect(line()).toBeNull();
  expect(stopKey()).toBeNull();
};
const there = () => {
  expect(line()).not.toBeNull();
  expect(stopKey()).not.toBeNull();
};

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW });
  forgetRememberedChats();
  state = { rows: [] };
  version += 1;
  wake = null;
  hold = false;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(Chat)));
  await pass(50);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});

const ask = async () => {
  state = { rows: [mine({ state: "sent" })] };
  version += 1;
  act(() => view.send("go"));
  await pass(50);
};

describe("a turn that ends with no text from Tex", () => {
  test.each([["failed"], ["stopped"], ["read"], ["answered"]])("%s: the line and the stop button both go", async (ending) => {
    await ask();
    there();
    await serve({ rows: [mine({ state: "reading" })], run: RUN });
    there();
    await serve({ rows: [mine({ state: ending, ...(ending === "failed" ? { failedAt: NOW } : {}) })], run: null });
    gone();
  });

  test("a turn that failed before its run was ever seen ends too", async () => {
    await ask();
    await serve({ rows: [mine({ state: "failed", failedAt: NOW })], run: null });
    gone();
  });

  test("Try again that fails at once ends, and one that runs brings the line back", async () => {
    await serve({ rows: [mine({ state: "failed", failedAt: NOW })], run: null });
    gone();
    state = { rows: [mine({ state: "sent" })] };
    version += 1;
    act(() => view.retryRow("m1"));
    await pass(50);
    there();
    await serve({ rows: [mine({ state: "failed", failedAt: NOW + 1_000 })], run: null });
    gone();
  });

  test("Try again ignores a read that began before it", async () => {
    const failed = mine({ state: "failed", failedAt: NOW });
    await serve({ rows: [failed], run: null });
    // The held read answers with the old state just after the retry is taken.
    act(() => view.retryRow("m1"));
    await pass(5);
    hold = true;
    await serve({ rows: [failed], run: null });
    there();
    hold = false;
    await serve({ rows: [mine({ state: "reading" })], run: RUN });
    there();
  });

  test("a text that failed while an older read was open ends at the next read, not one held for 20 seconds", async () => {
    await pass(5);
    act(() => view.send("go"));
    await pass(5);
    there();
    await serve({ rows: [mine({ state: "failed", failedAt: NOW })], run: null });
    gone();
  });
});

describe("a wait with no text to go by", () => {
  test("a card tap keeps the line, whatever the person's older texts say", async () => {
    const card = { kind: "other", state: "wait", summary: "Send it", detail: null };
    const rows = [mine({ state: "failed", failedAt: NOW }), { id: "t1", who: "tex", kind: "text", text: "Send it?", at: NOW, ask: { id: "a1", open: true, card } }];
    await serve({ rows, run: null });
    act(() => view.decide("t1", "send"));
    await pass(50);
    await serve({ rows, run: null });
    there();
  });

  test("an edit of a text Tex already answered keeps the line", async () => {
    const rows = [mine({ state: "answered", editable: true }), { id: "t1", who: "tex", kind: "text", text: "Hi.", at: NOW }];
    await serve({ rows, run: null });
    act(() => view.edit("m1", "go now"));
    await pass(50);
    await serve({ rows, run: null });
    there();
  });
});

test("a text Tex is still on keeps the wait, and Tex's answer ends it", async () => {
  await ask();
  await serve({ rows: [mine({ state: "queued" })], run: { ...RUN, turn: "t0", covers: [] } });
  there();
  await serve({ rows: [mine({ state: "sent" })], run: null });
  there();
  await serve({ rows: [mine({ state: "read" })], typing: true, run: null });
  there();
  await serve({ rows: [mine({ state: "sent" })], run: null });
  there();
  await serve({ rows: [mine({ state: "answered" }), { id: "t2", who: "tex", kind: "text", text: "Done.", at: NOW }], run: null });
  gone();
});
