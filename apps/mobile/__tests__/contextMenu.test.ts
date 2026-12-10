/**
 * @jest-environment jsdom
 */

import { describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { contextMenuItems } from "../features/console/contextMenu";
import { ContextRowMenu } from "../features/console/ContextRowMenu";
import type { ConsoleRoute } from "../features/console/nav";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The per-context menu — a long press on the phone's context strip.
 *
 * Two layers, tested at their own levels. The *contents* are a pure function
 * (`contextMenuItems`) — every item must lead to a destination that exists
 * today, because a menu item pointing nowhere is the "undefined" pill again.
 * The *behavior* is mounted for real, because dismissal and the two-press
 * Leave are wiring rather than data.
 *
 * ## It used to be a right-click on a rail row, and that is the half that went
 *
 * The rail folded into `SwitcherMenu` (`docs/decisions/app-and-console.md`), so
 * its rows — and `RightClickTarget`, the wrapper that reached the real DOM node
 * to attach a `contextmenu` listener react-native-web would otherwise strip —
 * are gone with it. A menu row has no second menu behind it. What a pointer
 * layout has instead is the two verbs this menu offers, as rows in the
 * switcher's own menu: Settings for the context you are in, and Leave where
 * the server would allow it.
 *
 * So this mounts `ContextRowMenu` itself rather than a surface that opens it.
 * That is weaker than what it replaced in exactly one way — nothing here
 * proves a *gesture* reaches it — and `ContextStrip` is where that belongs;
 * the whole of what this file can still hold is what the menu does once it is
 * open. It is drawn by the shared `Menu`, which portals to the page, so its
 * rows are looked for on `document`. Dismissal (outside press, Escape) is the
 * shared `Menu`'s own behaviour and is not repeated here.
 */

describe("what the menu offers", () => {
  test("every item is a real destination", () => {
    const items = contextMenuItems("agent");
    expect(items.map((item) => item.key)).toEqual(["open", "settings"]);
    expect(items[0].route).toEqual({ kind: "context", slug: "agent", view: "browse" });
    expect(items[1].route).toEqual({ kind: "context", slug: "agent", view: "settings" });
  });

  test("nothing sends anybody out of the context they right-clicked", () => {
    /*
      "Manage sharing…" pointed at the app-level Connections pane. Sharing has
      since moved into the context's own settings — `MembersSection` is mounted
      under Settings → People — so the row answered a per-context question by
      navigating away from the context, and the owner took it off.

      Pinned as a property rather than as a missing key: every route this menu
      offers is *this context's*, which is the rule the removed row broke and
      the one a re-added app-level row would break again.
    */
    for (const item of contextMenuItems("agent", { canLeave: true })) {
      if (!item.route) continue;
      expect(`${item.key}: ${item.route.kind}`).toBe(`${item.key}: context`);
    }
  });

  test("a shared context also offers Leave; an owned one never does", () => {
    // The server refuses an owner leaving (OWNER_CANNOT_LEAVE), so offering
    // it would be a menu item whose only outcome is an error.
    expect(contextMenuItems("agent", { canLeave: false }).map((i) => i.key)).not.toContain(
      "leave",
    );
    const shared = contextMenuItems("friend", { canLeave: true });
    expect(shared.map((i) => i.key)).toContain("leave");
    expect(shared.find((i) => i.key === "leave")!.label).toBe("Leave @friend…");
  });
});

function mountMenu(
  options: {
    slug?: string;
    canLeave?: boolean;
    pinned?: boolean;
    onSelect?: (route: ConsoleRoute) => void;
    onLeave?: () => void;
    onDismiss?: () => void;
  } = {},
): { host: HTMLElement; root: Root } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(
      createElement(ContextRowMenu as never, {
        slug: options.slug ?? "agent",
        canLeave: options.canLeave ?? false,
        pinned: options.pinned ?? false,
        // The pill's rect in the real strip; a point is enough to mount here.
        anchor: { x: 0, y: 0 },
        onSelect: options.onSelect ?? (() => {}),
        onLeave: options.onLeave,
        onDismiss: options.onDismiss ?? (() => {}),
      } as never),
    );
  });
  return { host, root };
}

function click(node: Element) {
  act(() => {
    node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

/** The shared `Menu` portals to `document.body`, so its rows are looked for there. */
function row(testID: string): Element | null {
  return document.body.querySelector(`[data-testid="${testID}"]`);
}

describe("the menu, mounted for real", () => {
  test("it opens as the shared menu, with the context's rows", () => {
    const { host, root } = mountMenu();
    try {
      expect(row("menu-root")).not.toBeNull();
      expect(row("context-menu-open")).not.toBeNull();
      expect(row("context-menu-settings")).not.toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  test("choosing Settings navigates there", () => {
    const seen: ConsoleRoute[] = [];
    const { host, root } = mountMenu({ onSelect: (route) => seen.push(route) });
    try {
      click(row("context-menu-settings")!);
      expect(seen).toEqual([{ kind: "context", slug: "agent", view: "settings" }]);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  /**
   * A workspace you own offers no Leave: the role, not the row, decides it. The
   * server refuses an owner leaving, so the row would only ever answer with an
   * error.
   */
  test("a workspace you own offers no Leave", () => {
    const left: number[] = [];
    const { host, root } = mountMenu({ canLeave: false, onLeave: () => left.push(1) });
    try {
      expect(row("menu-root")).not.toBeNull();
      expect(row("context-menu-leave")).toBeNull();
      expect(left).toEqual([]);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  /**
   * Leave takes two presses, as it always has. The first press on Leave opens
   * its page, whose only other row is the confirmation; the shared menu closes
   * on every leaf, so the confirmation is a row of its own rather than a label
   * that changes in place.
   */
  test("Leave appears on a shared context, and takes two presses", () => {
    const left: number[] = [];
    const { host, root } = mountMenu({
      slug: "friend",
      canLeave: true,
      onLeave: () => left.push(1),
    });
    try {
      expect(row("context-menu-leave")).not.toBeNull();
      click(row("context-menu-leave")!);
      expect(left).toEqual([]);
      expect(row("context-menu-leave-confirm")!.textContent).toContain("Press again to leave");
      click(row("context-menu-leave-confirm")!);
      expect(left).toEqual([1]);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  /**
   * The gesture that opens it, asserted where it can be: in the source.
   *
   * `ContextStrip` is the only surface that draws this menu, and it opens it
   * on a long press from the pill's own measured rect. A mounted long press is
   * a test about `Pressable` rather than about either of these components, so
   * what is held here is that the strip still wires the gesture to the menu
   * with that rect.
   */
  test("the context strip is what opens it, on a long press, from the pill's rect", () => {
    const source = readFileSync(
      join(__dirname, "..", "features", "console", "ContextStrip.tsx"),
      "utf8",
    );
    expect(source).toContain("onLongPress={(anchor) => setMenu({ slug: context.slug, anchor })}");
    expect(source).toContain("<ContextRowMenu");
  });
});
