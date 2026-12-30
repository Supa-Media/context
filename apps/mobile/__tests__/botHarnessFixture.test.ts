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

const mounted: Array<() => void> = [];
afterEach(() => {
  while (mounted.length > 0) mounted.pop()!();
});

async function open(url: string, width = 390) {
  window.history.replaceState({}, "", url);
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 844, configurable: true });
  window.dispatchEvent(new Event("resize"));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  await act(async () => {
    root.render(createElement(ThemeProvider, { scheme: "light", children: createElement(BotsPageFixture) }));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  mounted.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container;
}

describe("the Harness fixture route", () => {
  const settings = async (container: HTMLElement) => {
    const tab = container.querySelector<HTMLElement>('[data-testid="bot-tab-settings"]');
    expect(tab).not.toBeNull();
    await act(async () => {
      tab!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      tab!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      tab!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  };

  test("phone width opens Bots -> bot -> Setup -> Harness with shared-login state", async () => {
    const container = await open("/e2e-fixture?screen=bot-harness&bot=architect&harness=shared&connect=codex");
    await settings(container);
    expect(container.textContent).toContain("Harness");
    expect(container.textContent).toContain("Uses the shared ChatGPT logins in web-app (2).");
    expect(container.textContent).not.toContain("Mail with Architect");
  });

  test("each fixture state renders its shared-login or legacy state", async () => {
    const cases: Array<[string, string, string | null]> = [
      ["fallbacks", "Uses the shared ChatGPT logins in web-app (2).", null],
      ["legacy", "Current · Codex · GPT-5.4", null],
      ["own", "ChatGPT connected", null],
      ["api-key", "Sign in with ChatGPT", "Uses the shared ChatGPT logins"],
      ["limit", "The shared ChatGPT logins have hit their limits.", null],
      ["checking", "Checking account…", null],
    ];
    for (const [state, shown, hidden] of cases) {
      const container = await open(`/e2e-fixture?screen=bot-harness&bot=architect&harness=${state}&connect=codex`);
      await settings(container);
      expect(container.textContent).toContain(shown);
      if (hidden !== null) expect(container.textContent).not.toContain(hidden);
    }
  });

  test("no shared login state opens from the same route", async () => {
    const container = await open("/e2e-fixture?screen=bot-harness&bot=architect&harness=no-login&connect=codex");
    await settings(container);
    expect(container.textContent).toContain("No shared ChatGPT login in web-app yet.");
    expect(container.textContent).toContain("Add one in Environment");
  });
});
