/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

let mockAuth = { isLoading: false, isAuthenticated: false };
let mockLocalFlags: readonly string[] | undefined = undefined;
let mockParams: Record<string, string | string[] | undefined> = {};

const mockWatch = {
  localQueryResult: () => mockLocalFlags,
  onUpdate: () => () => {},
};

jest.mock("convex/react", () => ({
  useConvex: () => ({ watchQuery: () => mockWatch }),
  useConvexAuth: () => mockAuth,
  useQuery: () => mockLocalFlags,
}));

jest.mock("react-native", () => ({
  Platform: { OS: "web" },
}));

jest.mock("expo-router", () => {
  const React = require("react");
  return {
    useLocalSearchParams: () => mockParams,
    Redirect: ({ href }: { href: unknown }) =>
      React.createElement("div", { "data-testid": "redirect", "data-href": JSON.stringify(href) }),
  };
});

jest.mock("../app/+not-found", () => {
  const React = require("react");
  return {
    __esModule: true,
    default: () => React.createElement("div", { "data-testid": "not-found" }),
  };
});

jest.mock("../features/site/HandleSite", () => {
  const React = require("react");
  return {
    HandleSite: ({
      rawHandle,
      segments,
      cleanUrls,
    }: {
      rawHandle: string | null;
      segments: readonly string[];
      cleanUrls?: boolean;
    }) =>
      React.createElement("div", {
        "data-testid": "handle-site",
        "data-handle": rawHandle ?? "",
        "data-segments": segments.join("/"),
        "data-clean-urls": String(Boolean(cleanUrls)),
      }),
  };
});

jest.mock("../features/landing/LandingPage", () => {
  const React = require("react");
  return {
    LandingPage: ({ page }: { page: unknown }) =>
      React.createElement("div", { "data-testid": "landing-page", "data-page": String(page) }),
  };
});

import WebsiteHomeRoute from "../app/[handle]/index";
import NestedWebsiteRoute from "../app/[handle]/[...segments]";
import { useFlagOrDefaultWhereConnected } from "../features/flags/useFlag";
import { useCleanUrls } from "../features/urls/cleanUrls";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  mockAuth = { isLoading: false, isAuthenticated: false };
  mockLocalFlags = undefined;
  mockParams = {};
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("clean URL public website routing (context.lc/<handle>)", () => {
  test("signed-out visitor opening /nora renders HandleSite instead of redirecting to /?page=nora", () => {
    // Signed-out myFlags returns [] in Convex.
    mockAuth = { isLoading: false, isAuthenticated: false };
    mockLocalFlags = [];
    mockParams = { handle: "nora" };

    act(() => root.render(createElement(WebsiteHomeRoute)));

    const site = container.querySelector('[data-testid="handle-site"]');
    expect(site).not.toBeNull();
    expect(site?.getAttribute("data-handle")).toBe("nora");
    expect(site?.getAttribute("data-segments")).toBe("");
    expect(site?.getAttribute("data-clean-urls")).toBe("true");
    expect(container.querySelector('[data-testid="redirect"]')).toBeNull();
  });

  test("signed-in user opening /nora renders HandleSite on initial render before myFlags loads", () => {
    mockAuth = { isLoading: true, isAuthenticated: false };
    mockLocalFlags = undefined;
    mockParams = { handle: "nora" };

    act(() => root.render(createElement(WebsiteHomeRoute)));

    const site = container.querySelector('[data-testid="handle-site"]');
    expect(site).not.toBeNull();
    expect(site?.getAttribute("data-handle")).toBe("nora");
    expect(site?.getAttribute("data-clean-urls")).toBe("true");
    expect(container.querySelector('[data-testid="redirect"]')).toBeNull();
  });

  test("signed-out visitor opening /nora/about renders HandleSite with nested segments", () => {
    mockAuth = { isLoading: false, isAuthenticated: false };
    mockLocalFlags = [];
    mockParams = { handle: "nora", segments: ["about"] };

    act(() => root.render(createElement(NestedWebsiteRoute)));

    const site = container.querySelector('[data-testid="handle-site"]');
    expect(site).not.toBeNull();
    expect(site?.getAttribute("data-handle")).toBe("nora");
    expect(site?.getAttribute("data-segments")).toBe("about");
    expect(site?.getAttribute("data-clean-urls")).toBe("true");
  });

  test("legacy /@nora continues to render HandleSite", () => {
    mockParams = { handle: "@nora" };
    act(() => root.render(createElement(WebsiteHomeRoute)));

    const site = container.querySelector('[data-testid="handle-site"]');
    expect(site).not.toBeNull();
    expect(site?.getAttribute("data-handle")).toBe("@nora");
  });

  test("reserved routes and sign-in aliases are never captured as workspace websites", () => {
    mockParams = { handle: "sign-in" };
    act(() => root.render(createElement(WebsiteHomeRoute)));
    expect(container.querySelector('[data-testid="handle-site"]')).toBeNull();
    expect(container.querySelector('[data-testid="redirect"]')?.getAttribute("data-href")).toBe(
      JSON.stringify("/login"),
    );

    for (const reserved of ["agents", "grokbot", "claude", "settings", "console"]) {
      mockParams = { handle: reserved };
      act(() => root.render(createElement(WebsiteHomeRoute)));
      expect(container.querySelector('[data-testid="handle-site"]')).toBeNull();
    }
  });

  test("admin rollback (myFlags omits urls.clean-urls for signed-in user) turns Clean URLs off", () => {
    mockAuth = { isLoading: false, isAuthenticated: true };
    mockLocalFlags = [];

    function Probe() {
      const value = useFlagOrDefaultWhereConnected("urls.clean-urls");
      return createElement("span", { "data-testid": "probe" }, String(value));
    }

    act(() => root.render(createElement(Probe)));
    expect(container.querySelector('[data-testid="probe"]')?.textContent).toBe("false");

    // When myFlags includes it, stays true.
    mockLocalFlags = ["urls.clean-urls"];
    act(() => root.render(createElement(Probe)));
    expect(container.querySelector('[data-testid="probe"]')?.textContent).toBe("true");
  });

  /** Sayo, 2026-12-18: until the flags came, a phone drew the note at a clean address with no way back. Offline, they never come. */
  test("the console's own addresses are clean before a signed-in viewer's flags arrive, and until an off does", () => {
    mockAuth = { isLoading: false, isAuthenticated: true };
    mockLocalFlags = undefined;
    const Probe = () => createElement("span", { "data-testid": "probe" }, String(useCleanUrls()));
    const answer = () => container.querySelector('[data-testid="probe"]')?.textContent;

    act(() => root.render(createElement(Probe)));
    expect(answer()).toBe("true");

    act(() => root.render(null));
    mockLocalFlags = [];
    act(() => root.render(createElement(Probe)));
    expect(answer()).toBe("false");
  });
});
