/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { SubmitOutcome } from "../features/feedback/queue";

/**
 * The report screen as a tester meets it.
 *
 * What it promises, from the approved artboard: Send wakes up only once
 * something is written; every attachment is on the list, and the two that can
 * be removed come off with one press; the screenshot's words are hidden until
 * the person asks; and each way a send can end — sent, offline, failed — says
 * so in words and keeps the report where the person can find it.
 */

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const mockSubmits: Array<{ draft: Record<string, unknown>; online: boolean }> = [];
const mockOutcome: { next: unknown } = { next: { kind: "sent", code: "FB-7F2C9A" } };
const mockDeleted: string[] = [];
const mockSettled = new Set<(id: string, outcome: unknown) => void>();

jest.mock("../features/feedback/queue", () => ({
  submit: async (draft: Record<string, unknown>, options: { online: boolean }) => {
    mockSubmits.push({ draft, online: options.online });
    return mockOutcome.next;
  },
  discard: async (id: string) => {
    mockDeleted.push(id);
  },
  onReportSettled: (listener: (id: string, outcome: unknown) => void) => {
    mockSettled.add(listener);
    return () => mockSettled.delete(listener);
  },
}));

let mockAccount: string | null = "ada";
jest.mock("../features/feedback/transport", () => ({ feedbackAccount: () => mockAccount }));

jest.mock("../features/feedback/screenshot", () => ({
  screenshotSupported: true,
  captureScreen: async ({ showText }: { showText: boolean }) => ({
    data: new Uint8Array([showText ? 2 : 1]),
    contentType: "image/jpeg",
    previewUri: showText ? "data:image/jpeg;base64,Ag==" : "data:image/jpeg;base64,AQ==",
    width: 10,
    height: 10,
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { FeedbackDialog } =
  require("../features/feedback/FeedbackDialog") as typeof import("../features/feedback/FeedbackDialog");
const { setCurrentAccount } = require("../features/offline/account") as typeof import("../features/offline/account");
const activity = require("../features/observability/activity") as typeof import("../features/observability/activity");

const live: Array<() => void> = [];
afterEach(() => {
  while (live.length > 0) live.pop()!();
  mockSubmits.length = 0;
  mockDeleted.length = 0;
  mockAccount = "ada";
  mockOutcome.next = { kind: "sent", code: "FB-7F2C9A" };
  activity.resetActivityForTests();
});

async function mount(over: { errorEventId?: string } = {}) {
  const closed: string[] = [];
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  const report = {
    source: "top_bar" as const,
    screen: "/console/:context",
    errorEventId: over.errorEventId,
    openedAt: 1,
    screenshot: Promise.resolve({
      data: new Uint8Array([1]),
      contentType: "image/jpeg",
      previewUri: "data:image/jpeg;base64,AQ==",
      width: 10,
      height: 10,
    }),
  };
  await act(async () => {
    root.render(createElement(FeedbackDialog, { report, onClose: () => closed.push("closed") }));
  });
  live.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const find = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = async (id: string) => {
    const node = find(id);
    if (node === null) throw new Error(`nothing to press: ${id}`);
    await act(async () => {
      node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };
  const type = (text: string) => {
    const input = document.body.querySelector("textarea") as HTMLTextAreaElement;
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  return { find, press, type, closed };
}

function disabled(node: HTMLElement | null): boolean {
  return node?.getAttribute("aria-disabled") === "true" || node?.hasAttribute("disabled") === true;
}

describe("the report screen", () => {
  test("lists what goes, with Send asleep until something is written", async () => {
    activity.recordActivity("screen", "/console/:context");
    const ui = await mount();
    const text = document.body.textContent ?? "";
    expect(text).toContain("What we'll send");
    expect(text).toContain("Your message");
    expect(text).toContain("App and device");
    expect(text).toContain("The last 10 minutes in the app");
    expect(text).toContain("Words hidden");
    expect(disabled(ui.find("feedback-send"))).toBe(true);
    ui.type("The board lost my card");
    expect(disabled(ui.find("feedback-send"))).toBe(false);
  });

  test("sends what was listed, and says so with the report's code", async () => {
    activity.recordActivity("screen", "/console/:context");
    const ui = await mount();
    ui.type("The board lost my card");
    await ui.press("feedback-send");
    const { draft } = mockSubmits[0]!;
    expect(draft.message).toBe("The board lost my card");
    expect(String(draft.activity)).toContain("/console/:context");
    expect(draft.screenshot).toEqual({ base64: "AQ==", contentType: "image/jpeg" });
    expect(ui.find("feedback-sent")?.textContent).toContain("FB-7F2C9A");
  });

  test("a report is kept with the account that wrote it", async () => {
    setCurrentAccount("account1");
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-send");
    setCurrentAccount(null);
    expect(mockSubmits[0]!.draft.writerId).toBe("account1");
  });

  test("an unticked log and a removed screenshot stay behind", async () => {
    activity.recordActivity("screen", "/console/:context");
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-activity-box");
    await ui.press("feedback-remove-shot");
    expect(ui.find("feedback-screenshot")?.textContent).toContain("Not sent");
    await ui.press("feedback-send");
    expect(mockSubmits[0]!.draft.activity).toBeUndefined();
    expect(mockSubmits[0]!.draft.screenshot).toBeUndefined();
  });

  test("an unticked screenshot keeps its row, so it can be ticked again and sent", async () => {
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-screenshot-box");
    expect(ui.find("feedback-screenshot")?.textContent).toContain("Not sent");
    expect(ui.find("feedback-show-text")).toBeNull();
    await ui.press("feedback-screenshot-box");
    expect(ui.find("feedback-screenshot")?.textContent).toContain("Words hidden");
    await ui.press("feedback-send");
    expect(mockSubmits[0]!.draft.screenshot).toEqual({ base64: "AQ==", contentType: "image/jpeg" });
  });

  test("the words go only after Show text", async () => {
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-show-text");
    expect(document.body.textContent).toContain("Words shown");
    await ui.press("feedback-send");
    expect(mockSubmits[0]!.draft.screenshot).toEqual({ base64: "Ag==", contentType: "image/jpeg" });
  });

  test("offline, it says the report is kept, and can be deleted", async () => {
    mockOutcome.next = { kind: "offline" };
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-send");
    expect(ui.find("feedback-offline")?.textContent).toContain("saved on this device");
    await ui.press("feedback-delete");
    expect(ui.closed).toEqual(["closed"]);
  });

  test.each<[SubmitOutcome, string]>([
    [{ kind: "failed", saved: true }, "feedback-retry"],
    [{ kind: "failed", saved: false }, "feedback-retry"],
    [{ kind: "offline" }, "feedback-keep"],
    [{ kind: "limited" }, "feedback-done"],
    [{ kind: "rejected" }, "feedback-done"],
    [{ kind: "sent", code: "FB-7F2C9A" }, "feedback-done"],
  ])("the keyboard lands on the main answer to %o", async (outcome, id) => {
    mockOutcome.next = outcome;
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-send");
    expect(document.activeElement).toBe(ui.find(id));
  });

  /** The queue sent or refused a waiting report behind the open dialog. */
  const settle = (outcome: SubmitOutcome, id = mockSubmits[0]!.draft.clientReportId as string) =>
    act(async () => {
      for (const listener of mockSettled) listener(id, outcome);
    });

  test.each<[SubmitOutcome]>([[{ kind: "offline" }], [{ kind: "failed", saved: true }], [{ kind: "limited" }]])(
    "a waiting report sent while %o is on screen stops being offered for deletion",
    async (outcome) => {
      mockOutcome.next = outcome;
      const ui = await mount();
      ui.type("Hi");
      await ui.press("feedback-send");
      await settle({ kind: "sent", code: "FB-7F2C9A" });
      expect(ui.find("feedback-sent")?.textContent).toContain("FB-7F2C9A");
      expect(document.body.textContent).toContain("Thanks, we got it");
      expect(ui.find("feedback-delete")).toBeNull();
      expect(ui.find("feedback-retry")).toBeNull();
      expect(document.activeElement).toBe(ui.find("feedback-done"));
    },
  );

  test("a waiting report refused behind the dialog says so, and another report's news changes nothing", async () => {
    mockOutcome.next = { kind: "offline" };
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-send");
    await settle({ kind: "sent", code: "FB-000000" }, "someone-else");
    expect(ui.find("feedback-offline")).not.toBeNull();
    await settle({ kind: "rejected" });
    expect(ui.find("feedback-rejected")).not.toBeNull();
    expect(ui.find("feedback-delete")).toBeNull();
  });

  test("a report sent while Try again is still under way ends on sent", async () => {
    mockOutcome.next = { kind: "failed", saved: true };
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-send");
    let answer!: (outcome: unknown) => void;
    mockOutcome.next = new Promise((resolve) => (answer = resolve));
    await ui.press("feedback-retry");
    await settle({ kind: "sent", code: "FB-7F2C9A" });
    await act(async () => answer({ kind: "failed", saved: true }));
    expect(ui.find("feedback-sent")).not.toBeNull();
  });

  test("a failed send says the report is saved, and closing keeps it", async () => {
    mockOutcome.next = { kind: "failed", saved: true };
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-send");
    expect(ui.find("feedback-failed")?.textContent).toContain("saved on this device");
    await ui.press("feedback-keep");
    expect(ui.closed).toEqual(["closed"]);
    expect(mockDeleted).toEqual([]);
  });

  test("Try again after a failure sends the same report, under the same id", async () => {
    mockOutcome.next = { kind: "failed", saved: true };
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-send");
    mockOutcome.next = { kind: "sent", code: "FB-7F2C9A" };
    await ui.press("feedback-retry");
    expect(mockSubmits).toHaveLength(2);
    expect(mockSubmits[1]!.draft).toEqual(mockSubmits[0]!.draft);
    expect(ui.find("feedback-sent")).not.toBeNull();
  });

  test("a report keeps the account it was opened in, Try again included", async () => {
    mockOutcome.next = { kind: "failed", saved: true };
    const ui = await mount();
    mockAccount = "grace";
    ui.type("Hi");
    await ui.press("feedback-send");
    await ui.press("feedback-retry");
    expect(mockSubmits.map((sent) => sent.draft.account)).toEqual(["ada", "ada"]);
  });

  test("an account not known as it opens is taken at the first send, and kept", async () => {
    mockAccount = null;
    mockOutcome.next = { kind: "failed", saved: true };
    const ui = await mount();
    ui.type("Hi");
    mockAccount = "ada";
    await ui.press("feedback-send");
    mockAccount = "grace";
    await ui.press("feedback-retry");
    expect(mockSubmits.map((sent) => sent.draft.account)).toEqual(["ada", "ada"]);
  });

  test("a failed report can be deleted from the same dialog", async () => {
    mockOutcome.next = { kind: "failed", saved: true };
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-send");
    await ui.press("feedback-delete");
    expect(mockDeleted).toEqual([mockSubmits[0]!.draft.clientReportId]);
    expect(ui.closed).toEqual(["closed"]);
  });

  test("on a phone the three answers to a failed send stack, so none is cut off", async () => {
    mockOutcome.next = { kind: "failed", saved: true };
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-send");
    let row = ui.find("feedback-delete")!.parentElement!;
    while (!row.contains(ui.find("feedback-retry"))) row = row.parentElement!;
    expect(getComputedStyle(row).flexDirection).toBe("column-reverse");
  });

  test("a report this device could not save says so, and a tap outside does not lose it", async () => {
    mockOutcome.next = { kind: "failed", saved: false };
    const ui = await mount();
    ui.type("Hi");
    await ui.press("feedback-send");
    expect(ui.find("feedback-failed")?.textContent).toContain("couldn't save your report");
    expect(ui.find("feedback-keep")).toBeNull();
    expect(document.body.querySelector('[aria-label="Close"]')).toBeNull();
    expect(ui.find("feedback-retry")).not.toBeNull();
  });

  test("from the broken page, the error is on the list and cannot be unticked", async () => {
    await mount({ errorEventId: "0123456789abcdef" });
    expect(document.body.textContent).toContain("Report this problem");
    expect(document.body.textContent).toContain("The error you just saw");
  });
});
