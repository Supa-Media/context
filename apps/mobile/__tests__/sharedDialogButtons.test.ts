/**
 * @jest-environment jsdom
 */

/**
 * ONE DIALOG, ONE BUTTON (Standardized UI step 3, Dec 5, 2026).
 *
 * Urkel's component audit found buttons at eight heights between 26 and 44
 * and 35 dialogs with corners at 10, 14, 16, 18 and 22. These hold the fix:
 * Button draws three sizes (28, 36, 44) in three kinds, the older dialog
 * names land on the same box, and Dialog is a 16-corner card on desktop and a
 * sheet on a phone whose actions grow to 44 and share the row.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "../features/design/components/Button";
import { Dialog, DialogActions } from "../features/design/components/Dialog";
import { radii } from "../features/design/tokens";
import { PlacePicker } from "../features/console/files/PlacePicker";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: (() => void)[] = [];
afterEach(() => {
  for (const unmount of roots.splice(0)) act(unmount);
  document.body.innerHTML = "";
});

function mount(element: ReactElement): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  roots.push(() => root.unmount());
  return container;
}

function box(label: string): HTMLElement {
  const node = document.querySelector(`[aria-label='${label}'][role='button']`) as HTMLElement | null;
  if (node === null) throw new Error(`no button ${label}`);
  return node;
}

const css = (node: HTMLElement) => getComputedStyle(node);
const px = (n: number) => `${n}px`;

describe("Button", () => {
  test.each<["sm" | "md" | "lg", number, number]>([
    ["sm", 28, radii.control],
    ["md", 36, radii.control],
    ["lg", 44, radii.control],
  ])("size %s is %ipt tall with the %ipt corner", (size, height, radius) => {
    mount(createElement(Button, { label: "Save", kind: "primary", size }));
    expect(css(box("Save")).height).toBe(px(height));
    expect(css(box("Save")).borderTopLeftRadius).toBe(px(radius));
  });

  test("an icon button is a square of its size", () => {
    mount(createElement(Button, { label: "More", kind: "icon", size: "md", icon: () => null }));
    expect(css(box("More")).height).toBe("36px");
    expect(css(box("More")).width).toBe("36px");
  });

  test("the older names land on the three sizes: the dialog trio is medium and one box, and mini is small", () => {
    mount(
      createElement("div", null, [
        createElement(Button, { key: "a", label: "Copy", variant: "mini" }),
        createElement(Button, { key: "b", label: "Cancel", variant: "dialog" }),
        createElement(Button, { key: "c", label: "Rename", variant: "dialogPrimary" }),
        createElement(Button, { key: "d", label: "Delete", variant: "dialogDanger" }),
      ]),
    );
    expect(css(box("Copy")).height).toBe("28px");
    for (const label of ["Cancel", "Rename", "Delete"]) {
      expect(css(box(label)).height).toBe("36px");
      expect(css(box(label)).borderTopWidth).toBe("1px");
    }
  });
});

describe("Dialog", () => {
  function dialog(sheet: boolean) {
    return createElement(Dialog, {
      title: "Rename note",
      onClose: () => {},
      sheet,
      children: createElement(DialogActions, null, [
        createElement(Button, { key: "a", label: "Cancel", variant: "dialog" }),
        createElement(Button, { key: "b", label: "Rename", variant: "dialogPrimary" }),
      ]),
    });
  }

  test("on desktop it is a centred card with the menus' 14 corner, and its actions are 36", () => {
    mount(dialog(false));
    const card = document.querySelector("[data-testid='dialog-card']") as HTMLElement;
    expect(css(card).borderTopLeftRadius).toBe(px(radii.popup));
    expect(css(card).borderBottomLeftRadius).toBe(px(radii.popup));
    expect(css(box("Cancel")).height).toBe("36px");
    expect(css(box("Rename")).height).toBe("36px");
  });

  test("on a phone it is the same card, in the middle, with actions of 44 sharing the row", () => {
    mount(dialog(true));
    const sheet = document.querySelector("[data-testid='dialog-sheet']") as HTMLElement;
    expect(css(sheet).borderTopLeftRadius).toBe(px(radii.popup));
    expect(css(sheet).borderBottomLeftRadius).toBe(px(radii.popup));
    expect(css(sheet.parentElement!).justifyContent).toBe("center");
    for (const label of ["Cancel", "Rename"]) {
      expect(css(box(label)).height).toBe("44px");
      expect(css(box(label)).flexGrow).toBe("1");
    }
  });

  test("a dialog button laid out by its caller on a phone is still 44, and a mini in the body stays small", () => {
    mount(
      createElement(Dialog, {
        title: "Move",
        onClose: () => {},
        sheet: true,
        children: [
          createElement(Button, { key: "a", label: "Copy", variant: "mini" }),
          createElement(Button, { key: "b", label: "Move here", variant: "dialogPrimary" }),
        ],
      }),
    );
    expect(css(box("Copy")).height).toBe("28px");
    expect(css(box("Move here")).height).toBe("44px");
  });

  test("a place picker's Cancel on a phone is the quiet half of the action row, not a link", () => {
    mount(
      createElement(Dialog, {
        title: "Move Privacy",
        onClose: () => {},
        sheet: true,
        children: createElement(PlacePicker, {
          folders: ["legal"],
          rootLabel: "@context",
          initial: "",
          here: "legal",
          backLabel: "Cancel",
          onBack: () => {},
          confirmLabel: (name: string) => `Move to ${name}`,
          onPick: () => {},
        }),
      }),
    );
    const cancel = document.querySelectorAll("[aria-label='Cancel'][role='button']");
    expect(cancel).toHaveLength(1);
    expect(css(cancel[0] as HTMLElement).height).toBe("44px");
    expect(css(box("Move to @context")).height).toBe("44px");
  });

  test("a closable dialog's × is the small icon button", () => {
    mount(createElement(Dialog, { title: "GitHub", onClose: () => {}, sheet: false, closable: true, children: null }));
    const close = document.querySelector("[data-testid='dialog-close']") as HTMLElement;
    expect(css(close).height).toBe("28px");
    expect(css(close).width).toBe("28px");
  });
});
