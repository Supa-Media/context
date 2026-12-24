/**
 * @jest-environment jsdom
 */
import { describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { CodeStep } from "../features/auth/CodeStep";
import { CheckRow } from "../features/agentSetup/ui/parts";
import { logoForHost } from "../features/console/settings/rows/appLogos";
import { progressLine } from "../features/console/storage/SettingsStorageChoice";

jest.mock("react-native-safe-area-context", () => ({
  ...(jest.requireActual("react-native-safe-area-context") as object),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(element: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return { container, again: (next: typeof element) => act(() => root.render(next)), done: () => act(() => root.unmount()) };
}

describe("a company's mark on the page that hands over somebody's notes", () => {
  test("is drawn only when the app goes back to that company", () => {
    expect(logoForHost("Claude", "claude.ai")).toBe("claude");
    expect(logoForHost("ChatGPT", "chatgpt.com")).toBe("openai");
    expect(logoForHost("Claude", "www.claude.com")).toBe("claude");
  });

  test.each([
    ["Claude Helper", "evil.example"],
    ["Claude", "claude.ai.evil.example"],
    ["Claude", "notclaude.ai"],
    ["ChatGPT", "claude.ai"],
    ["Claude", "localhost:4567"],
    ["Slack", "evil.example"],
  ])("%s returning to %s gets the plain icon", (name, host) => {
    expect(logoForHost(name, host)).toBeUndefined();
  });
});

describe("a code page", () => {
  const props = { way: "phone" as const, sentTo: "+1 (555) 555-0142", code: "", onCode: () => {}, onCheck: () => {}, onResend: () => {}, onBack: () => {}, busy: false, error: null, testID: "code" };

  test("says just now only for a code that went, never for a resend that was refused", () => {
    jest.useFakeTimers();
    const page = mount(createElement(CodeStep, { ...props, sentAt: 1 }));
    expect(page.container.textContent).toContain("Texted just now");
    act(() => {
      jest.advanceTimersByTime(61_000);
    });
    expect(page.container.textContent).not.toContain("just now");
    act(() => (page.container.querySelector('[data-testid="code-resend"]') as HTMLElement).click());
    page.again(createElement(CodeStep, { ...props, sentAt: 1, error: "Too many tries." }));
    expect(page.container.textContent).not.toContain("just now");
    page.again(createElement(CodeStep, { ...props, sentAt: 2 }));
    expect(page.container.textContent).toContain("Texted just now");
    page.done();
    jest.useRealTimers();
  });
});

test("what the connect guide has seen is announced as it changes", () => {
  const row = mount(createElement(CheckRow, { item: { tone: "wait", title: "Claude" } }));
  expect(row.container.querySelector('[role="status"][aria-live="polite"]')?.textContent).toContain("Waiting");
  row.done();
});

describe("the import's row in Settings", () => {
  const job = { completedFiles: 3, totalFiles: 9 };

  test("tells a stopped import from one still going", () => {
    expect(progressLine({ ...job, status: "active" })).toBe("3 of 9 files so far");
    expect(progressLine({ ...job, status: "paused" })).toBe("Stopped at 3 of 9 files");
  });

  test("counts the deleting that a replace does first", () => {
    const replacement = { phase: "deleting", totalObjects: 40, deletedObjects: 12 };
    expect(progressLine({ ...job, status: "active", replacement })).toBe("12 of 40 files deleted so far");
    expect(progressLine({ ...job, status: "paused", replacement: { ...replacement, phase: "counting" } })).toBe("Stopped while counting files");
  });
});
