/**
 * @jest-environment jsdom
 */

/**
 * **Closing settings must not close the note behind it.**
 *
 * This file used to guard a reconstruction. Settings was a *route* pushed over
 * Browse, so dismissing it had to work out where to go back to — the context
 * root, or the note somebody had open — and get it right, because a URL that
 * has lost its `?note=` is an instruction to close that note rather than a
 * stale address (`noteAddress.ts`). The route named both cases explicitly and
 * this test stopped anybody tidying it back to a bare `browseHref`.
 *
 * **There is nothing left to reconstruct.** The console renders one `<Slot />`,
 * so a settings route replaced Browse rather than covering it — which is why
 * the reconstruction existed at all. Settings is a parameter on the context's
 * own page now (`?settings=<section>`), drawn as an overlay by the console
 * layout, so the note keeps its own `?note=` throughout and closing drops one
 * parameter and touches nothing else.
 *
 * What still needs guarding is the other half of that promise: the old path is
 * in the wild — the search nudge rows link to
 * it, and somebody has it in a chat — so it must keep landing on settings
 * rather than on a dead page. The console layout moves it
 * (`settingsPathRedirect`), and it is the **only** mover: the route file draws
 * nothing and navigates nowhere. When the route file redirected too, the two
 * replaces raced and a phone landed on the Notes list without `?settings=`
 * (SUPA-233, Bug Basher QA at main 311ebad6, 2026-12-19). That is what this
 * file asserts now.
 */

import { describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import Route from "../app/(app)/console/[slug]/settings";
import { routeForPath, settingsHref, settingsPathRedirect } from "../features/console/nav";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const navigations: string[] = [];
let mockSlug: string | undefined = "@nora";

jest.mock("expo-router", () => ({
  useRouter: () => ({
    push: (href: string) => navigations.push(`push ${href}`),
    replace: (href: string) => navigations.push(`replace ${href}`),
    navigate: (href: string) => navigations.push(`navigate ${href}`),
    setParams: (params: unknown) => navigations.push(`setParams ${JSON.stringify(params)}`),
  }),
  useLocalSearchParams: () => ({ slug: mockSlug }),
  Redirect: ({ href }: { href: string }) => {
    navigations.push(`Redirect ${href}`);
    return null;
  },
}));

jest.mock("../features/console/ConsoleDataContext", () => ({
  useConsoleData: () => ({ contexts: [{ id: "w1", slug: "nora", role: "owner" }] }),
}));

function render(): string {
  navigations.length = 0;
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => {
    root.render(createElement(Route));
  });
  const text = (host.textContent ?? "").trim();
  act(() => {
    root.unmount();
  });
  return text;
}

describe("the settings path somebody already has", () => {
  test("the route file draws nothing and navigates nowhere", () => {
    for (const slug of ["@nora", "nora", undefined]) {
      mockSlug = slug;
      expect(render()).toBe("");
      expect(navigations).toEqual([]);
    }
  });

  test("the console layout lands every form of it on settings, as the parameter form", () => {
    // Not `/console/@nora` — that is Browse with settings closed, which is the
    // dead page this redirect exists to avoid.
    const cases: Array<[path: string, cleanUrls: boolean, href: string]> = [
      ["/console/@nora/settings", false, "/console/@nora?settings=home"],
      ["/console/@nora/settings", true, "/console/nora?settings=home"],
      ["/console/nora/settings", true, "/console/nora?settings=home"],
    ];
    for (const [path, cleanUrls, href] of cases) {
      expect(settingsPathRedirect(routeForPath(path, { cleanUrls }), cleanUrls)).toEqual({ action: "redirect", href });
      expect(href).toBe(settingsHref("nora", undefined, { cleanUrls }));
    }
  });

  test("does not invent a context when the URL names none", () => {
    // The one case where there is no context to open settings for: it is the
    // landing, which goes to a place rather than to `?settings=` on nothing.
    for (const cleanUrls of [false, true]) {
      const route = routeForPath("/console/@/settings", { cleanUrls });
      expect(route.kind).toBe("landing");
      expect(settingsPathRedirect(route, cleanUrls)).toBeNull();
    }
  });
});
