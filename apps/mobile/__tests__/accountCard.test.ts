/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

/**
 * The account button at the foot of the sidebar, and the card it opens.
 *
 * Discord's shape, asked for by the owner on 2026-09-26 in place of the title
 * bar's workspace chip and the recent-workspace marks at the tree's foot. The
 * list behind it is unchanged — `routeReachability` and `meetingsEntry` hold
 * each row's destination — so this holds what is new: the button carries *you*,
 * the card says who you are before it lists anything, the workspace you are in
 * is the checked one, activity elsewhere shows with the card closed, and the
 * card stays inside the window.
 */

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { SwitcherMenu } =
  require("../features/console/SwitcherMenu") as typeof import("../features/console/SwitcherMenu");
const { cardPlacement, CARD_MIN_WIDTH } =
  require("../features/console/AccountCard") as typeof import("../features/console/AccountCard");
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
    files: {},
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

  test("the card opens with who you are, then the workspaces, then the way out", () => {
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
    expect(ui.find("account-card")).toBeNull();
    ui.press("account-switcher");
    const card = ui.find("account-card")!;
    const text = card.textContent ?? "";
    // No per-account email address under the name (Dev, 2026-12-01).
    expect(text).not.toContain("@context.lc");
    expect(text.indexOf("@supa")).toBeLessThan(text.indexOf("Settings"));
    expect(text.indexOf("Settings")).toBeLessThan(text.indexOf("Sign out"));

    ui.press("switcher-sign-out");
    expect(signedOut).toEqual(["out"]);
    expect(ui.find("account-card")).toBeNull();
  });

  test("the workspace you are in is the checked one, and yours is marked", () => {
    const ui = mount(
      createElement(SwitcherMenu, { data: data([ada, supa], "supa"), label: "@supa", onOpenContext: () => {} }),
    );
    ui.press("account-switcher");
    expect(ui.find("switcher-context-supa")!.getAttribute("aria-checked")).toBe("true");
    expect(ui.find("switcher-context-ada")!.getAttribute("aria-checked")).toBe("false");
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
    expect(ui.find("account-card")).toBeNull();
  });

  test("activity in another workspace is said on the closed button; there is no dot", () => {
    const quiet = mount(
      createElement(SwitcherMenu, { data: data([ada, supa], "ada"), label: "@ada", onOpenContext: () => {} }),
    );
    expect(quiet.find("account-switcher-activity")).toBeNull();
    live.pop()!();

    const busy = mount(
      createElement(SwitcherMenu, {
        data: data([ada, supa, worship], "ada"),
        label: "@ada",
        onOpenContext: () => {},
      }),
    );
    expect(busy.find("account-switcher-activity")).toBeNull();
    expect(busy.find("account-switcher")!.getAttribute("aria-label")).toContain("another workspace has changed");
    live.pop()!();

    // Activity where you already are is not news.
    const here = mount(
      createElement(SwitcherMenu, {
        data: data([ada, worship], "harbor-choir"),
        label: "@harbor-choir",
        onOpenContext: () => {},
      }),
    );
    expect(here.find("account-switcher-activity")).toBeNull();
  });

  test("somebody with no name yet gets the faceless figure, not a question mark", () => {
    const visitor = {
      ...data([supa], "supa"),
      viewer: { name: "Visitor", detail: "Not signed in", initial: "?" },
    } as ConsoleData;
    const ui = mount(createElement(SwitcherMenu, { data: visitor, label: "@supa", onOpenContext: () => {} }));
    expect(ui.find("account-switcher")!.querySelector('[data-testid="avatar-anonymous"]')).not.toBeNull();
    ui.press("account-switcher");
    // The card has no header block now: the workspaces list says who you are.
    const card = ui.find("account-card")!;
    expect(card.querySelector('[data-testid="avatar-anonymous"]')).toBeNull();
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

describe("cardPlacement: the card stays inside the window", () => {
  const view = { width: 1440, height: 900 };

  test("from the bottom left it rises, at least as wide as the button", () => {
    const box = cardPlacement({ x: 0, y: 840, width: 300, height: 52 }, view);
    expect(box).toEqual({ left: 8, width: 300, maxHeight: 826, bottom: 66 });
  });

  test("a narrow sidebar still gets a card wide enough to read", () => {
    const box = cardPlacement({ x: 12, y: 840, width: 180, height: 52 }, view);
    expect(box.width).toBe(CARD_MIN_WIDTH);
  });

  test("near the right edge it is pulled back in", () => {
    const box = cardPlacement({ x: 1400, y: 840, width: 0, height: 0 }, view);
    expect(box.left + box.width).toBeLessThanOrEqual(view.width - 8);
  });

  test("on the computer a long list stops below the window's own buttons", () => {
    const box = cardPlacement({ x: 0, y: 700, width: 260, height: 52 }, view, 45);
    expect("bottom" in box && view.height - box.bottom - box.maxHeight).toBe(45 + 8);
  });

  test("from the top of the window it opens downward", () => {
    const box = cardPlacement({ x: 0, y: 10, width: 260, height: 40 }, view);
    expect("top" in box && box.top).toBe(56);
  });
});

describe("the card is the shared menu's box", () => {
  const { AccountCard } = require("../features/console/AccountCard") as typeof import("../features/console/AccountCard");
  const { radii } = require("../features/design/tokens") as typeof import("../features/design/tokens");
  const drawn = (width: number) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
    act(() => void window.dispatchEvent(new Event("resize")));
    mount(createElement(AccountCard, { anchor: { x: 8, y: 600, width: 200, height: 40 }, sections: [], onSelect: () => {}, onDismiss: () => {} }));
    const find = (id: string) => getComputedStyle(document.querySelector(`[data-testid="${id}"]`)!);
    return { card: find("account-card"), scrim: find("account-card-scrim") };
  };

  test("its corner is the menu's and it has no edge", () => {
    const { card } = drawn(1440);
    expect(card.borderTopLeftRadius).toBe(`${radii.popup}px`);
    expect(parseFloat(card.borderTopWidth) || 0).toBe(0);
  });

  test("the page behind it fades on a phone and not on a computer", () => {
    expect(["", "rgba(0, 0, 0, 0)"]).toContain(drawn(1440).scrim.backgroundColor);
    while (live.length > 0) live.pop()!();
    expect(["", "rgba(0, 0, 0, 0)"]).not.toContain(drawn(390).scrim.backgroundColor);
  });
});

describe("where each workspace lives", () => {
  const open = (contexts: ConsoleContext[]) => {
    const ui = mount(createElement(SwitcherMenu, { data: data(contexts, "supa"), label: "@supa", onOpenContext: () => {} }));
    ui.press("account-switcher");
    const row = (slug: string) => ui.find(`switcher-context-${slug}`)!;
    return { row, icon: (slug: string) => row(slug).querySelector<HTMLElement>('[data-icon="cloud"], [data-icon="laptop"]') };
  };

  test("is a cloud or a laptop on the row, with the words only said and shown on hover", () => {
    const { row, icon } = open([ada, supa, ctx("cabin", { role: "owner", hosting: "local", hasNewActivity: true })]);
    expect(icon("supa")!.dataset.icon).toBe("cloud");
    expect(icon("cabin")!.dataset.icon).toBe("laptop");
    expect(row("supa").textContent).toBe("@supa");
    expect(row("cabin").textContent).toBe("@cabin");
    expect(row("supa").getAttribute("aria-label")).toBe("@supa, Context Cloud");
    expect(row("cabin").getAttribute("aria-label")).toBe("@cabin, which has changed, On your computer");
    expect(icon("cabin")!.parentElement!.dataset.hoverName).toBe("On your computer");
  });

  test("is not drawn while every one is in the cloud", () => {
    const { row, icon } = open([ada, supa]);
    expect(icon("supa")).toBeNull();
    expect(row("supa").getAttribute("aria-label")).toBe("@supa");
  });
});

describe("the card's keys (SUPA-337)", () => {
  const open = () => {
    const opened: string[] = [];
    const ui = mount(
      createElement(SwitcherMenu, {
        data: data([ada, supa], "supa"),
        label: "@supa",
        onOpenContext: (slug: string) => opened.push(slug),
        onOpenSettings: () => opened.push("settings"),
        onSignOut: () => opened.push("out"),
      }),
    );
    ui.press("account-switcher");
    const key = (name: string) =>
      act(() => {
        (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
      });
    const at = () => document.activeElement?.getAttribute("data-testid");
    return { ui, opened, key, at };
  };

  test("the arrows go from row to row and round, Home and End to the ends", () => {
    const { ui, key, at } = open();
    const rows = [...ui.find("account-card")!.querySelectorAll('[role^="menuitem"]')].map((row) => row.getAttribute("data-testid"));
    expect(rows).toEqual(["switcher-context-ada", "switcher-context-supa", "switcher-settings", "switcher-sign-out"]);
    key("Home");
    expect(at()).toBe(rows[0]);
    key("ArrowDown");
    expect(at()).toBe(rows[1]);
    key("End");
    expect(at()).toBe(rows[3]);
    key("ArrowDown");
    expect(at()).toBe(rows[0]);
    key("ArrowUp");
    expect(at()).toBe(rows[3]);
  });

  test("Space takes the row the focus is on", () => {
    const { key, opened } = open();
    key("Home");
    key(" ");
    expect(opened).toEqual(["ada"]);
  });
});
