/**
 * @jest-environment jsdom
 */

/**
 * SUPA-361 synthetic fixture route: `screen=bot-harness&bot=architect&harness=shared&connect=codex` opens Bots ->
 * architect -> Setup -> Harness at phone width, with the shared-login status/test answers; never the bot chat.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No fixture gateway session");
  },
}));
jest.mock("convex/react", () => ({
  useQueries: () => ({}),
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({ query: async () => undefined }),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("expo-router", () => ({
  useGlobalSearchParams: () => Object.fromEntries(new URLSearchParams(globalThis.location.search)),
  useLocalSearchParams: () => Object.fromEntries(new URLSearchParams(globalThis.location.search)),
  useRouter: () => ({ push: () => {}, back: () => {} }),
  Link: ({ children }: { children: unknown }) => children,
}));

const { ThemeProvider } = require("../features/design/theme") as typeof import("../features/design/theme");
const { BotsPageFixture } = require("../features/e2e/BotsPageFixture") as typeof import("../features/e2e/BotsPageFixture");

let closeCurrent: (() => void) | null = null;
const mounted: Array<() => void> = [];
afterEach(async () => {
  while (mounted.length > 0) {
    const close = mounted.pop()!;
    await act(async () => {
      close();
    });
  }
  closeCurrent = null;
});

async function open(url: string, width = 390) {
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 844, configurable: true });
  await act(async () => {
    window.dispatchEvent(new Event("resize"));
  });
  window.history.replaceState({}, "", url);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  await act(async () => {
    root.render(createElement(ThemeProvider, { scheme: "light", children: createElement(BotsPageFixture) }));
  });
  const close = () => {
    root.unmount();
    container.remove();
  };
  mounted.push(close);
  closeCurrent = close;
  return container;
}

async function waitFor(container: HTMLElement, ready: (box: HTMLElement) => boolean, label: string) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (ready(container)) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  throw new Error(`Timed out waiting for ${label}: ${(container.textContent ?? "").slice(0, 240)}`);
}

async function settings(container: HTMLElement) {
  await waitFor(container, (box) => box.querySelector('[data-testid="bot-tab-settings"]') !== null, "Settings tab");
  const tab = container.querySelector<HTMLElement>('[data-testid="bot-tab-settings"]')!;
  await act(async () => {
    tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    tab.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    tab.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await waitFor(container, (box) => box.querySelector('[data-testid="managed-harness"]') !== null, "Harness screen");
}

describe("the Harness fixture route", () => {
  test("phone width opens Bots -> bot -> Setup -> Harness with shared-login state", async () => {
    const container = await open("/e2e-fixture?screen=bot-harness&bot=architect&harness=shared&connect=codex");
    await settings(container);
    await waitFor(container, (box) => (box.textContent ?? "").includes("Uses the shared ChatGPT logins in web-app (2)."), "shared-login copy");
    expect(container.textContent).toContain("Harness");
    expect(container.textContent).not.toContain("Mail with Architect");
  }, 15000);

  test("no shared login state opens from the same route", async () => {
    const container = await open("/e2e-fixture?screen=bot-harness&bot=architect&harness=no-login&connect=codex");
    await settings(container);
    await waitFor(container, (box) => (box.textContent ?? "").includes("No shared ChatGPT login in web-app yet."), "no shared login copy");
    expect(container.textContent).toContain("Add one in Environment");
  }, 15000);

  test.each([
    ["fallbacks", "Uses the shared ChatGPT logins in web-app (2).", null],
    ["legacy", "Current · Codex · GPT-5.4", null],
    ["own", "ChatGPT connected", null],
    ["api-key", "Sign in with ChatGPT", "Uses the shared ChatGPT logins"],
    ["limit", "The shared ChatGPT logins have hit their limits.", null],
    ["checking", "Checking account…", null],
  ])("fixture state %s renders its shared-login or legacy state", async (state, shown, hidden) => {
    const container = await open(`/e2e-fixture?screen=bot-harness&bot=architect&harness=${state}&connect=codex`);
    await settings(container);
    await waitFor(container, (box) => (box.textContent ?? "").includes(shown), shown);
    if (hidden !== null) expect(container.textContent).not.toContain(hidden);
  }, 15000);

  test("legacy state shows the real default Claude model (Haiku 5.5), not Sonnet 5.5", async () => {
    const container = await open("/e2e-fixture?screen=bot-harness&bot=architect&harness=legacy&connect=codex");
    await settings(container);
    const choice = container.querySelector<HTMLElement>('[data-testid="managed-choice-claude-code"] [role="radio"], [data-testid="managed-choice-claude-code"] [role="button"], [data-testid="managed-choice-claude-code"] button, [data-testid="managed-choice-claude-code"] [tabindex]');
    expect(choice).not.toBeNull();
    await act(async () => {
      choice!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      choice!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      choice!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await waitFor(container, (box) => (box.textContent ?? "").includes("with Claude Haiku 5.5."), "Claude Haiku 5.5");
    expect(container.textContent).not.toContain("with Claude Sonnet 5.5.");
  }, 15000);
});
