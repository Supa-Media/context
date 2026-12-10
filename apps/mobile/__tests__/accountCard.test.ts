/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

/**
 * The account button at the foot of the sidebar, and the menu it opens.
 *
 * Discord's shape, asked for by the owner on 2026-09-26 in place of the title
 * bar's workspace chip and the recent-workspace marks at the tree's foot. The
 * menu is the shared `Menu`, opened from the button (UI guide 3-components,
 * "Menu"; UI guide 4, "The account menu"). So this holds: the button carries
 * *you*, the menu says who you are before it lists anything, the workspace you
 * are in is drawn in semibold with no tick, and activity elsewhere is said in
 * the button's name rather than dotted.
 */

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { SwitcherMenu } =
  require("../features/console/SwitcherMenu") as typeof import("../features/console/SwitcherMenu");
type ConsoleData = import("../features/console/types").ConsoleData;
type ConsoleContext = import("../features/console/types").ConsoleContext;

function ctx(slug: string, over: Partial<ConsoleContext> = {}): ConsoleContext {
  return {
    id: `id-${slug}`,
    slug,
    displayName: slug,
    role: "member",
    kind: "shared",
    status: "ok",
    ...over,
  } as ConsoleContext;
}

function data(contexts: ConsoleContext[], selectedSlug: string | null): ConsoleData {
  return {
    loading: false,
    viewer: { name: "@ada", initial: "A" },
    contexts,
    selectedContextId: contexts.find((c) => c.slug === selectedSlug)?.id ?? null,
  } as unknown as ConsoleData;
}

const live: Array<() => void> = [];
afterEach(() => {
  while (live.length > 0) live.pop()!();
});

function mount(element: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  act(() => root.render(element));
  live.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const find = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = (id: string) => {
    const node = find(id);
    if (node === null) throw new Error(`nothing to press: ${id}`);
    act(() => {
      node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };
  return { container, find, press };
}

const ada = ctx("ada", { kind: "personal", role: "owner" });
const supa = ctx("supa");
const worship = ctx("harbor-choir", { hasNewActivity: true });

describe("the account button", () => {
  test("carries you, and the workspace you are in under your name", () => {
    const ui = mount(
      createElement(SwitcherMenu, {
        data: data([ada, supa], "supa"),
        label: "@supa",
        onOpenContext: () => {},
      }),
    );
    const button = ui.find("account-switcher")!;
    expect(button.textContent).toContain("@ada");
    expect(button.textContent).toContain("@supa");
    expect(button.getAttribute("aria-label")).toBe("@ada, in @supa: workspaces and account");
  });

  test("the menu opens with who you are, then the workspaces, then the way out", () => {
    const signedOut: string[] = [];
    const ui = mount(
      createElement(SwitcherMenu, {
        data: data([ada, supa], "supa"),
        label: "@supa",
        onOpenContext: () => {},
        onOpenSettings: () => {},
        onSignOut: () => signedOut.push("out"),
      }),
    );
    expect(ui.find("menu-root")).toBeNull();
    ui.press("account-switcher");
    const card = ui.find("menu-root")!;
    const text = card.textContent ?? "";
    // No per-account email address under the name (Dev, 2026-12-01).
    expect(text).not.toContain("@context.lc");
    expect(text.indexOf("@supa")).toBeLessThan(text.indexOf("Settings"));
    expect(text.indexOf("Settings")).toBeLessThan(text.indexOf("Sign out"));

    ui.press("switcher-sign-out");
    expect(signedOut).toEqual(["out"]);
    expect(ui.find("menu-root")).toBeNull();
  });

  test("the workspace you are in has no tick, and yours is marked", () => {
    const ui = mount(
      createElement(SwitcherMenu, { data: data([ada, supa], "supa"), label: "@supa", onOpenContext: () => {} }),
    );
    ui.press("account-switcher");
    // UI guide 4: the current name is the highlighted one, never a checkmark.
    expect(ui.find("switcher-context-supa")!.getAttribute("aria-checked")).toBeNull();
    expect(ui.find("menu-check-ctx:supa")).toBeNull();
    expect(ui.find("switcher-context-ada")!.textContent).toContain("yours");
  });

  test("pressing a workspace switches to it and closes the card", () => {
    const opened: string[] = [];
    const ui = mount(
      createElement(SwitcherMenu, {
        data: data([ada, supa], "ada"),
        label: "@ada",
        onOpenContext: (slug: string) => opened.push(slug),
      }),
    );
    ui.press("account-switcher");
    ui.press("switcher-context-supa");
    expect(opened).toEqual(["supa"]);
    expect(ui.find("menu-root")).toBeNull();
  });

  test("activity in another workspace is said in the button's name, with no dot", () => {
    const quiet = mount(
      createElement(SwitcherMenu, { data: data([ada, supa], "ada"), label: "@ada", onOpenContext: () => {} }),
    );
    expect(quiet.find("account-switcher")!.getAttribute("aria-label")).not.toContain("has changed");
    expect(quiet.find("account-switcher-activity")).toBeNull();
    live.pop()!();

    const busy = mount(
      createElement(SwitcherMenu, {
        data: data([ada, supa, worship], "ada"),
        label: "@ada",
        onOpenContext: () => {},
      }),
    );
    expect(busy.find("account-switcher")!.getAttribute("aria-label")).toContain("another workspace has changed");
    expect(busy.find("account-switcher-activity")).toBeNull();
    live.pop()!();

    // Activity where you already are is not news.
    const here = mount(
      createElement(SwitcherMenu, {
        data: data([ada, worship], "harbor-choir"),
        label: "@harbor-choir",
        onOpenContext: () => {},
      }),
    );
    expect(here.find("account-switcher")!.getAttribute("aria-label")).not.toContain("has changed");
  });

  test("somebody with no name yet gets the faceless figure, not a question mark", () => {
    const visitor = {
      ...data([supa], "supa"),
      viewer: { name: "Visitor", detail: "Not signed in", initial: "?" },
    } as ConsoleData;
    const ui = mount(createElement(SwitcherMenu, { data: visitor, label: "@supa", onOpenContext: () => {} }));
    expect(ui.find("account-switcher")!.querySelector('[data-testid="avatar-anonymous"]')).not.toBeNull();
    ui.press("account-switcher");
    const card = ui.find("menu-root")!;
    expect(card.textContent).not.toContain("?");

    live.pop()!();
    const named = mount(
      createElement(SwitcherMenu, { data: data([ada], "ada"), label: "@ada", onOpenContext: () => {} }),
    );
    // A named person is their face (drawn, when they chose none), never a letter.
    expect(named.find("avatar-anonymous")).toBeNull();
    expect(named.find("avatar-face")).not.toBeNull();
  });
});
