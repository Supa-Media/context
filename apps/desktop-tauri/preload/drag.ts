/**
 * Dragging the window by the console's own top bar.
 *
 * The page marks that bar with `-webkit-app-region: drag`, which is Chromium's.
 * WebKit throws the property away while parsing, so nothing on the element says
 * it was ever there. What is left is what the mark means: the top 45 points of
 * the page, except the things in it that are for pressing. An element marked
 * `data-tauri-drag-region="false"` is kept out too.
 *
 * Tauri has a script of its own for that attribute. It needs a permission this
 * app gives no page, so a press handled here goes no further.
 */

import { SHELL_TITLE_BAND_PX } from "../../../packages/desktop-bridge/src/index.ts";

const PRESSABLE = [
  "a",
  "button",
  "input",
  "textarea",
  "select",
  "label",
  "summary",
  "iframe",
  "video",
  "[contenteditable]:not([contenteditable=false])",
  "[draggable=true]",
  "[role]:not([role=presentation]):not([role=none]):not([role=banner]):not([role=heading]):not([role=main]):not([role=navigation]):not([role=status]):not([role=region])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

export interface PressLike {
  button: number;
  clientY: number;
  defaultPrevented: boolean;
  ctrlKey: boolean;
  target: unknown;
}

export function dragsWindow(press: PressLike): boolean {
  if (press.button !== 0 || press.ctrlKey || press.defaultPrevented) return false;
  if (press.clientY >= SHELL_TITLE_BAND_PX) return false;
  const target = press.target as { closest?: (selector: string) => unknown } | null;
  if (typeof target?.closest !== "function" || target.closest(PRESSABLE) !== null) return false;
  return target.closest("[data-tauri-drag-region=false]") === null;
}

export function startWindowDrag(scope: Window, drag: (doubled: boolean) => void): void {
  scope.addEventListener("mousedown", (event) => {
    if (!dragsWindow(event)) return;
    // Otherwise the press also selects the words under it.
    event.preventDefault();
    event.stopImmediatePropagation();
    drag(event.detail === 2);
  }, { capture: true });
}
