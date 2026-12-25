/**
 * @jest-environment jsdom
 */

/**
 * THE TEX TAB'S WIRING, ON THE GLASS.
 *
 * `texChatTab.test.ts` proves the rows; this proves what the tab adds on top
 * of them: the delivery line under a person's own row, the retry, the run cards
 * (finished and live), the header's mark, the composer in stop mode, the
 * toast, and Esc stopping a busy turn.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("../features/tex/chat/useAppChat", () => ({
  useAppChat: () => {
    throw new Error("the Tex tab is drawn from the view it is given, in these tests");
  },
}));

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AppChatRow, ChatLine } from "../features/tex/chat/appChatGateway";
import type { AppChatView } from "../features/tex/chat/useAppChat";
import { TexChatView } from "../features/tex/chat/TexChatTab";
import { motion } from "../features/design/tokens";

const AT = Date.UTC(2026, 10, 20, 8, 25, 0);

function row(over: Partial<AppChatRow> & { id: string }): AppChatRow {
  return { who: "tex", text: "", at: AT, kind: "text", ...over };
}

type Calls = unknown[][];

function fakeView(over: Partial<AppChatView> = {}): AppChatView & { calls: Calls } {
  const calls: Calls = [];
  const record = (name: string) => (...args: unknown[]) => {
    calls.push([name, ...args]);
  };
  return {
    available: true,
    phase: "listed",
    lines: [] as ChatLine[],
    busy: false,
    sending: false,
    error: null,
    unread: false,
    openedAt: null,
    answers: {},
    send: record("send") as AppChatView["send"],
    retry: record("retry") as AppChatView["retry"],
    answer: record("answer") as AppChatView["answer"],
    decide: record("decide") as AppChatView["decide"],
    react: record("react") as AppChatView["react"],
    edit: record("edit") as AppChatView["edit"],
    unsend: record("unsend") as AppChatView["unsend"],
    downloadFile: record("downloadFile") as AppChatView["downloadFile"],
    pictureUrl: () => null,
    typing: () => {},
    run: null,
    stop: record("stop") as AppChatView["stop"],
    retryRow: record("retryRow") as AppChatView["retryRow"],
    toast: null,
    ...over,
    calls,
  };
}

const roots: Array<() => void> = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()?.();
  document.body.innerHTML = "";
});

function mount(view: AppChatView & { calls: Calls }, active = true) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const draw = (next: AppChatView & { calls: Calls }) => act(() => root.render(createElement(TexChatView, { view: next, active })));
  draw(view);
  const find = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  return {
    find,
    text: () => container.textContent ?? "",
    draw,
    calls: view.calls,
    press: (testId: string) => {
      const node = find(testId);
      if (node === null) throw new Error(`no element with testID ${testId}`);
      act(() => {
        node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    },
  };
}

describe("the delivery line under a person's own row", () => {
  test("a sent text says Delivered under it, with its time", () => {
    const t = mount(fakeView({ lines: [row({ id: "m1", who: "me", text: "hello", state: "sent" })] }));
    expect(t.find("tex-delivery-m1")?.textContent).toContain("Delivered");
  });

  test("a read text says Read", () => {
    const t = mount(fakeView({ lines: [row({ id: "m1", who: "me", text: "hello", state: "read" })] }));
    expect(t.find("tex-delivery-m1")?.textContent).toContain("Read");
  });

  test("Tex's own rows get no delivery line", () => {
    const t = mount(fakeView({ lines: [row({ id: "t1", text: "hi" })] }));
    expect(t.find("tex-delivery-t1")).toBeNull();
  });

  test("Try again on a failed text calls retryRow for that row", () => {
    const t = mount(fakeView({ lines: [row({ id: "m1", who: "me", text: "hello", state: "failed", failedAt: AT })] }));
    t.press("tex-delivery-m1-retry");
    expect(t.calls).toContainEqual(["retryRow", "m1"]);
  });
});

describe("the days", () => {
  test("a day label sits above the first line of each day", () => {
    const day = 24 * 60 * 60 * 1000;
    const t = mount(fakeView({ lines: [row({ id: "y1", text: "old", at: Date.now() - day }), row({ id: "n1", text: "new", at: Date.now() }), row({ id: "n2", text: "newer", at: Date.now() })] }));
    expect(t.find("tex-day-y1")).not.toBeNull();
    expect(t.find("tex-day-n1")).not.toBeNull();
    expect(t.find("tex-day-n2")).toBeNull();
    expect(t.text()).toContain("Yesterday");
    expect(t.text()).toContain("Today");
  });
});

/** The one line while Tex works (Dev, 2026-12-24: "nobody cares about the exact steps its taking"). */
describe("the working line", () => {
  const NOW = Date.UTC(2026, 11, 24, 15, 20, 0);
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    while (roots.length > 0) roots.pop()?.();
    jest.useRealTimers();
  });
  const pass = (ms: number) => act(() => void jest.advanceTimersByTime(ms));
  const asked = (over: Partial<AppChatRow> = {}) => row({ id: "m1", who: "me", text: "go", state: "reading", at: NOW, ...over });
  const running = (startedAt: number) => ({ turn: "turn-1", covers: ["m1"], startedAt });
  const said = (t: ReturnType<typeof mount>) => t.find("tex-working")?.textContent ?? null;

  test("it is quiet for the first second, then says Tex is working on it, and after a minute that it may take a while", () => {
    const t = mount(fakeView({ busy: true, lines: [asked()], run: running(NOW) }));
    expect(said(t)).toBe("");
    pass(motion.loadingQuietMs);
    expect(said(t)).toBe("Tex is working on it");
    pass(60_000 - motion.loadingQuietMs - 1);
    expect(said(t)).toBe("Tex is working on it");
    pass(1);
    expect(said(t)).toBe("Still working. This may take a while.");
  });

  test("the turn's run arriving does not start it again", () => {
    const t = mount(fakeView({ busy: true, lines: [asked()] }));
    pass(motion.loadingQuietMs);
    t.draw(fakeView({ busy: true, lines: [asked()], run: running(NOW + 500) }));
    expect(said(t)).toBe("Tex is working on it");
  });

  test("a chat opened in the middle of a long turn counts from when the turn began", () => {
    const t = mount(fakeView({ busy: true, lines: [asked({ at: NOW - 90_000 })], run: running(NOW - 90_000) }));
    pass(motion.loadingQuietMs);
    expect(said(t)).toBe("Still working. This may take a while.");
  });

  test("a turn opened by a tap long after the last text starts with the first words, not the one for a slow answer", () => {
    const t = mount(fakeView({ busy: true, lines: [asked({ at: NOW - 600_000 })], openedAt: NOW }));
    pass(motion.loadingQuietMs);
    expect(said(t)).toBe("Tex is working on it");
  });

  test("it stays under Tex's first text until the turn ends, then nothing is left of it", () => {
    const lines = [asked(), row({ id: "t1", text: "one", at: NOW })];
    const t = mount(fakeView({ busy: true, lines, run: running(NOW) }));
    pass(motion.loadingQuietMs);
    expect(said(t)).toBe("Tex is working on it");
    t.draw(fakeView({ busy: false, lines }));
    expect(t.find("tex-working")).toBeNull();
    expect(t.text()).not.toMatch(/Worked|step/);
  });

  test("while the chat can't be read it goes, since nobody can say Tex is still at work", () => {
    const t = mount(fakeView({ busy: true, lines: [asked()], run: running(NOW), unread: true, error: "Could not reach Tex." }));
    pass(motion.loadingQuietMs);
    expect(t.find("tex-working")).toBeNull();
    expect(t.text()).toContain("Could not reach Tex.");
  });
});

describe("the header, the composer and the stop", () => {
  test("the composer is in stop mode while busy, and send mode when not", () => {
    const t = mount(fakeView({ busy: true }));
    expect(document.querySelector('[aria-label="Stop Tex"]')).not.toBeNull();
    t.draw(fakeView({ busy: false }));
    expect(document.querySelector('[aria-label="Stop Tex"]')).toBeNull();
  });

  test("Esc calls stop while Tex is busy", () => {
    const t = mount(fakeView({ busy: true }));
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(t.calls).toContainEqual(["stop"]);
  });

  test("Esc leaves a busy turn alone while the chat is hidden behind another tab", () => {
    const t = mount(fakeView({ busy: true }), false);
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(t.calls.filter((call) => call[0] === "stop")).toEqual([]);
  });

  test("Esc does nothing when Tex is not busy", () => {
    const t = mount(fakeView({ busy: false }));
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(t.calls.filter((call) => call[0] === "stop")).toEqual([]);
  });

  test("a toast shows above the box while the view has one", () => {
    const t = mount(fakeView({ toast: "Stopped. Tex keeps what it already did." }));
    expect(t.find("tex-toast")?.textContent).toBe("Stopped. Tex keeps what it already did.");
    t.draw(fakeView({ toast: null }));
    expect(t.find("tex-toast")).toBeNull();
  });
});

describe("an ask row with a card (the mock: Tex's bubble, then the card under it)", () => {
  const ASKED = "Here's the email I'd send:\n\nFrom: me@example.test\nTo: sam@example.test\nSubject: Q4 plan\n\nHi Sam\n\nGive it a 👍 and I'll send it.";
  const CARD = {
    kind: "email" as const,
    state: "wait" as const,
    from: "me@example.test",
    to: "sam@example.test",
    cc: "",
    subject: "Q4 plan",
    thread: false,
    body: "Hi Sam",
    editable: true,
  };

  test("draws Tex's lead as a bubble over the card, without the copy or the 👍 line", () => {
    const t = mount(fakeView({ lines: [row({ id: "t1", text: ASKED, ask: { id: "a1", open: true, card: CARD } })] }));
    expect(t.find("tex-ask-lead-t1")?.textContent).toBe("Here's the email I'd send.");
    expect(t.find("tex-ask-body-t1")).not.toBeNull();
    expect(t.text()).not.toContain("Give it a");
  });

  test("a row with no card draws no lead", () => {
    const t = mount(fakeView({ lines: [row({ id: "t2", text: "plain words" })] }));
    expect(t.find("tex-ask-lead-t2")).toBeNull();
  });
});
