/**
 * @jest-environment jsdom
 */

import { describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { join } from "node:path";
import { routeForPath, settingsHref, settingsPathRedirect } from "../features/console/nav";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * `/console/<ws>/settings` opens Settings on a phone (SUPA-233, Bug Basher QA
 * at main 311ebad6, 2026-12-19).
 *
 * The address had two movers: the console layout's `settingsPathRedirect` and
 * the route file's own `<Redirect>`. Both replaced it with `?settings=home`,
 * and on a phone the second replace landed on a state that had already lost
 * the parameter, so the Notes list opened instead of Settings. The rule this
 * holds: the layout is the one mover, for every form of the path, and the
 * route file navigates nowhere.
 */

const navigations: string[] = [];

jest.mock("expo-router", () => ({
  Redirect: ({ href }: { href: string }) => {
    navigations.push(`Redirect ${href}`);
    return null;
  },
  useRouter: () => ({
    replace: (href: string) => navigations.push(`replace ${href}`),
    push: (href: string) => navigations.push(`push ${href}`),
    navigate: (href: string) => navigations.push(`navigate ${href}`),
    setParams: (params: unknown) => navigations.push(`setParams ${JSON.stringify(params)}`),
  }),
  useLocalSearchParams: () => ({ slug: "lumio" }),
  usePathname: () => "/console/lumio/settings",
}));

jest.mock("../features/urls/cleanUrls", () => ({
  useCleanUrls: () => true,
}));

describe("the old settings path has exactly one mover", () => {
  test("the route file draws nothing and navigates nowhere", () => {
    const route = (
      require(join(__dirname, "..", "app", "(app)", "console", "[slug]", "settings.tsx")) as { default: ComponentType }
    ).default;
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => {
      root.render(createElement(route));
    });
    expect(host.textContent ?? "").toBe("");
    expect(navigations).toEqual([]);
    act(() => root.unmount());
  });

  test.each([
    // [path, clean URLs on, where the layout sends it]
    ["/console/lumio/settings", true, "/console/lumio?settings=home"],
    ["/console/@lumio/settings", true, "/console/lumio?settings=home"],
    ["/console/@lumio/settings", false, "/console/@lumio?settings=home"],
  ] as const)("the layout moves %s (clean URLs %s)", (path, cleanUrls, href) => {
    const route = routeForPath(path, { cleanUrls });
    expect(settingsPathRedirect(route, cleanUrls)).toEqual({ action: "redirect", href });
    expect(href).toBe(settingsHref("lumio", undefined, { cleanUrls }));
  });
});
