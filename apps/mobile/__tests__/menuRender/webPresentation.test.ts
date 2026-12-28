/**
 * @jest-environment jsdom
 */

/**
 * The web build picks its presentation on the window, not the bundle — the
 * same `Menu.web` module serves a phone-width popover and a desktop-width
 * popover, and there is no bottom sheet on the web at either width.
 *
 * Split out of `menuRender.test.ts`; see `fixtures.ts` in this folder for the
 * module-level rationale and the mounting harness these tests share.
 */

import { describe, expect, test } from "@jest/globals";
import { act } from "react";
import { DESKTOP, PHONE, darkColors, layout, mountWeb, mounted, styleOf } from "./fixtures";

describe("the web build opens a menu from its button, at every width", () => {
  /**
   * The rule (UI guide 3-components, row "Menu"): a menu opens from the button
   * you pressed, on desktop and on a phone, and is never a sheet from the
   * bottom. The window decides how big the rows are, not what shape the menu is.
   */
  test("a phone-width viewport gets the compact popover, not a sheet", () => {
    const menu = mountWeb(PHONE, "touch");

    expect(menu.find("menu-root")).not.toBeNull();
    expect(menu.find("menu-sheet")).toBeNull();
    // No Cancel row and no scrim: the popover closes on an outside press.
    expect(menu.find("menu-item-cancel")).toBeNull();
    expect(menu.find("menu-title")?.textContent).toBe("plan.md");
  });

  test("its rows are thumb targets — 44pt, from the web bundle", () => {
    const menu = mountWeb(PHONE, "touch");

    // The row that must not be mis-tapped, and the one directly under it.
    expect(styleOf(menu.find("menu-item-delete")!, "min-height")).toBe("44px");
    expect(styleOf(menu.find("menu-item-open")!, "min-height")).toBe("44px");
    // And nothing is pinned to the pointer height that caused this.
    expect(styleOf(menu.find("menu-item-delete")!, "height")).not.toBe("28px");
  });

  test("a compact popover is at least 240 wide and never wider than the window less its margins", () => {
    const menu = mountWeb(PHONE, "touch");
    const width = Number.parseFloat(styleOf(menu.find("menu-root")!, "width"));
    expect(width).toBeGreaterThanOrEqual(240);
    expect(width).toBeLessThanOrEqual(PHONE.width - 16);
  });

  test("a long label is held inside its row, so it can end in an ellipsis", () => {
    const menu = mountWeb(PHONE, "touch");
    expect(styleOf(menu.find("menu-label-open")!.parentElement!, "max-width")).toBe("100%");
  });

  test("a compact popover opens from the button's rect: below it, left-aligned to it", () => {
    const button = { x: 40, y: 60, width: 90, height: 32 };
    const menu = mountWeb(PHONE, "touch", button);

    expect(styleOf(menu.find("menu-root")!, "left")).toBe("40px");
    // The button's bottom edge plus the 4px gap.
    expect(styleOf(menu.find("menu-root")!, "top")).toBe("96px");
  });

  test("a desktop-width viewport gets the compact popover, with its chords", () => {
    const menu = mountWeb(DESKTOP, "web");

    expect(menu.find("menu-root")).not.toBeNull();
    expect(menu.find("menu-sheet")).toBeNull();
    expect(styleOf(menu.find("menu-item-delete")!, "height")).toBe("30px");
    expect(menu.text()).toContain("⌘D");
  });

  test("the switch is the layout token, not a number typed into the component", () => {
    const narrow = mountWeb({ width: layout.narrowBreakpoint - 1, height: 844 }, "touch");
    expect(narrow.find("menu-root")).not.toBeNull();
    expect(styleOf(narrow.find("menu-item-delete")!, "min-height")).toBe("44px");
    while (mounted.length > 0) mounted.pop()?.();

    const wide = mountWeb({ width: layout.narrowBreakpoint, height: 844 }, "web");
    expect(wide.find("menu-root")).not.toBeNull();
    expect(styleOf(wide.find("menu-item-delete")!, "height")).toBe("30px");
  });

  /**
   * `menu.ts` omits `shortcut` at compact density, so normally there is nothing
   * to draw. This is the other end of that promise: handed the *pointer* list
   * at a phone width, the compact popover still prints no chord, because a
   * column of chords nobody can type costs a fifth of the width of a phone.
   */
  test("the compact popover prints no chords even when handed some", () => {
    const menu = mountWeb(PHONE, "web");

    expect(menu.find("menu-root")).not.toBeNull();
    for (const glyph of ["⌘", "⇧", "⌫", "Ctrl+"]) expect(menu.text()).not.toContain(glyph);
  });

  /**
   * A submenu on a phone is a second page inside the same popover, not a second
   * panel: there is nowhere to hang one and no hover to open it.
   */
  test("a submenu on the compact popover pushes a page with a back row", () => {
    const menu = mountWeb(PHONE, "touch");

    const parent = menu.find("menu-item-visibility");
    expect(parent).not.toBeNull();
    act(() => {
      parent!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      parent!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      parent!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(menu.find("menu-sub")).toBeNull();
    expect(menu.find("menu-root")).not.toBeNull();
    expect(menu.find("menu-back")).not.toBeNull();
    expect(menu.labels()).toEqual([
      "Visibility",
      "Make private",
      "Share with the team",
      "Use the folder's setting",
    ]);
  });

  /** A narrow window can have a keyboard too: Tab goes round the menu's own rows, not the page behind. */
  test("Tab goes round the rows of the compact popover, both ways", () => {
    const menu = mountWeb(PHONE, "touch");
    const tab = (shiftKey = false) => {
      const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
      act(() => {
        document.body.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(true);
    };
    const rows = [...menu.find("menu-root")!.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
    tab();
    expect(document.activeElement).toBe(rows[0]);
    tab();
    expect(document.activeElement).toBe(rows[1]);
    tab(true);
    tab(true);
    expect(document.activeElement).toBe(rows[rows.length - 1]);
    tab();
    expect(document.activeElement).toBe(rows[0]);
  });

  /** The same danger promise the native menu makes, from the web bundle. */
  test("a destructive row on the compact popover keeps the critical colour", () => {
    const menu = mountWeb(PHONE, "touch");
    const danger = menu.find("menu-label-delete");
    const ordinary = menu.find("menu-label-open");

    expect(styleOf(danger!, "color")).not.toBe(styleOf(ordinary!, "color"));
    expect(styleOf(danger!, "color").replace(/\s/g, "")).toBe(
      `rgb(${[1, 3, 5].map((at) => parseInt(darkColors.crit.slice(at, at + 2), 16)).join(",")})`,
    );
  });
});
