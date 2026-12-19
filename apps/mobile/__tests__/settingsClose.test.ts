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
 * rather than on a dead page. The console layout moves that address, once; this
 * file asserts the route file stays out of its way.
 */

import { describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Route from "../app/(app)/console/[slug]/settings";
import { routeForPath, settingsPathRedirect } from "../features/console/nav";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const redirected: string[] = [];
let mockSlug: string | undefined = "@nora";

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useLocalSearchParams: () => ({ slug: mockSlug }),
  Redirect: ({ href }: { href: string }) => {
    redirected.push(href);
    return null;
  },
}));

jest.mock("../features/console/ConsoleDataContext", () => ({
  useConsoleData: () => ({ contexts: [{ id: "w1", slug: "nora", role: "owner" }] }),
}));

function render(): void {
  redirected.length = 0;
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => {
    root.render(createElement(Route));
  });
  act(() => {
    root.unmount();
  });
}

describe("the settings path somebody already has", () => {
  /*
    The address is moved by the console layout alone (`settingsPathRedirect`,
    `layout/routeCommands.ts`). While this route also redirected, a phone ran
    two writers of one address and landed on `/console/<ws>?slug=<ws>` with
    `settings` dropped, so a settings link opened the Notes list (SUPA-233,
    flags-on preview, 390x844). The route must draw nothing and write nothing.
  */
  test("draws nothing and writes no address of its own", () => {
    mockSlug = "@nora";
    render();
    expect(redirected).toEqual([]);
    mockSlug = "nora";
    render();
    expect(redirected).toEqual([]);
  });

  test("the layout is the one writer: it redirects the path form to the parameter form", () => {
    const route = routeForPath("/console/@nora/settings");
    expect(settingsPathRedirect(route, false)).toEqual({ action: "redirect", href: "/console/@nora?settings=home" });
    const source = readFileSync(join(__dirname, "../features/console/layout/routeCommands.ts"), "utf8");
    expect(source).toMatch(/settingsPathRedirect\(route, cleanUrls\)/);
  });
});
