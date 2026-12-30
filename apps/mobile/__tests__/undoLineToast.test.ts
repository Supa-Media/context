/**
 * @jest-environment jsdom
 */

/**
 * THE UNDO IS A LINE, NOT A CARD (the owner's pick, Dec 8, 2026).
 *
 * "Undo message: a quiet line of text with Undo after it. No
 * floating box." The guide asks for an action that stays eight seconds, where
 * the person acted, and a success that never opens a dialog. The toast carries
 * no surface, border, shadow or radius of its own; its one fill is the page's
 * own sheet, so the words stay legible over whatever is beneath them, and the
 * action is a bold word in full ink, with no underline and no box around it (Dev,
 * 2026-12-22).
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { ToastHost, TOAST_MS, type ToastSpec } from "../features/design/components/Toast";
import { useColors } from "../features/design/theme";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function widthIs(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

const roots: (() => void)[] = [];
beforeEach(() => widthIs(1440));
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

const byTestId = (id: string) => {
  const node = document.querySelector(`[data-testid='${id}']`) as HTMLElement | null;
  if (node === null) throw new Error(`no ${id}`);
  return node;
};
const css = (node: HTMLElement) => getComputedStyle(node);

/** Reads the real sheet token from the theme, so the test does not hard-code a hex. */
function SheetProbe() {
  const colors = useColors();
  return createElement("div", { "data-testid": "sheet-ref", style: { backgroundColor: colors.noteSheet } });
}

const undoable: ToastSpec = { id: "moved", message: "Moved note.md", undo: () => {} };
const plain: ToastSpec = { id: "saved", message: "Saved" };

describe("Toast as a line of text", () => {
  test("the container has no border, radius or shadow, and its only fill is the page's sheet", () => {
    mount(createElement(SheetProbe));
    mount(createElement(ToastHost, { toasts: [undoable], onDismiss: () => {} }));
    const toast = byTestId("toast-moved");
    const style = css(toast);
    expect(style.borderTopWidth).toBe("0px");
    // jsdom reports an unset radius as "", a zero one as "0px"; both are square.
    expect(["", "0px"]).toContain(style.borderTopLeftRadius);
    expect(style.boxShadow).toBe("");
    expect(style.backgroundColor).toBe(css(byTestId("sheet-ref")).backgroundColor);
  });

  test("the action is a bold word, not underlined and not a button box", () => {
    mount(createElement(ToastHost, { toasts: [undoable], onDismiss: () => {} }));
    const undo = byTestId("toast-undo-moved");
    expect(undo.textContent).toBe("Undo");
    expect(css(undo).textDecoration).not.toContain("underline");
    expect(css(undo).fontWeight).toBe("600");
    expect(css(undo).borderTopWidth).toBe("0px");
    expect(["", "rgba(0, 0, 0, 0)", "transparent"]).toContain(css(undo).backgroundColor);
    expect(undo.getAttribute("role")).toBe("button");
  });

  test("on a phone Undo is 44 tall for a thumb, whatever size the word is", () => {
    mount(createElement(ToastHost, { toasts: [undoable], strip: true, onDismiss: () => {} }));
    const { lineHeight, paddingTop, paddingBottom } = css(byTestId("toast-undo-moved"));
    expect(Math.floor(parseFloat(lineHeight)) + parseFloat(paddingTop) + parseFloat(paddingBottom)).toBeGreaterThanOrEqual(44);
  });

  test("a line leads with its brush drawing, and the action can be another word", () => {
    const failed: ToastSpec = { id: "failed", message: "Couldn't move plan to trash", icon: "bang", action: "Try again", undo: () => {} };
    mount(createElement(ToastHost, { toasts: [failed, { ...undoable, icon: "trash" }, { ...plain, icon: "offline" }], onDismiss: () => {} }));
    expect(byTestId("toast-undo-failed").textContent).toBe("Try again");
    const stroke = (name: string) => byTestId(`quiet-icon-${name}`).querySelector("g")!.getAttribute("stroke");
    // One blue for what happened, the failure's own colour for what did not; the words stay muted.
    expect(stroke("trash")).toBe(stroke("offline"));
    expect(stroke("bang")).not.toBe(stroke("trash"));
    expect(byTestId("quiet-icon-trash").querySelectorAll("path").length).toBeGreaterThan(1);
  });

  test("a short notice fits the window even beside the open explorer", () => {
    widthIs(390);
    const message = "Copied. Only owners can open the copy, because some people there can't open the original.";
    mount(createElement(ToastHost, { toasts: [{ id: "copy", message }], onDismiss: () => {} }));
    expect(css(byTestId("toast-host")).position).toBe("fixed");
    const line = byTestId("toast-copy").querySelector('[dir="auto"]');
    expect(line?.textContent).toBe(message);
    expect(css(line as HTMLElement).getPropertyValue("-webkit-line-clamp")).not.toBe("2");
  });

  test("with no action there is no Undo at all", () => {
    mount(createElement(ToastHost, { toasts: [plain], onDismiss: () => {} }));
    expect(document.querySelector("[data-testid='toast-undo-saved']")).toBeNull();
    expect(byTestId("toast-saved").textContent).toBe("Saved");
  });

  test("the message is announced politely, as a status", () => {
    mount(createElement(ToastHost, { toasts: [undoable], onDismiss: () => {} }));
    const toast = byTestId("toast-moved");
    expect(toast.getAttribute("role")).toBe("status");
    expect(toast.getAttribute("aria-live")).toBe("polite");
  });

  test("the undo runs its callback and dismisses the toast", () => {
    const undo = jest.fn();
    const onDismiss = jest.fn();
    mount(createElement(ToastHost, { toasts: [{ ...undoable, undo }], onDismiss }));
    act(() => byTestId("toast-undo-moved").click());
    expect(undo).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith("moved");
  });

  test("an action keeps the eight-second budget", () => {
    expect(TOAST_MS).toBe(8000);
  });

  test("a line that stays is not taken down by the clock, nor by its own press", () => {
    jest.useFakeTimers();
    const undo = jest.fn();
    const onDismiss = jest.fn();
    mount(createElement(ToastHost, { toasts: [{ ...undoable, undo, stays: true }], onDismiss }));
    act(() => { jest.advanceTimersByTime(TOAST_MS * 10); });
    act(() => byTestId("toast-undo-moved").click());
    expect(undo).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  test("new words in the same line have their own eight seconds", () => {
    jest.useFakeTimers();
    const onDismiss = jest.fn();
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    const say = (message: string) => act(() => root.render(createElement(ToastHost, { toasts: [{ id: "down", message }], onDismiss })));
    say("Downloading 1 of 9");
    act(() => { jest.advanceTimersByTime(TOAST_MS - 1); });
    say("Downloading 2 of 9");
    act(() => { jest.advanceTimersByTime(TOAST_MS - 1); });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(1); });
    expect(onDismiss).toHaveBeenCalledWith("down");
    act(() => root.unmount());
    jest.useRealTimers();
  });

  test("a line said while the window is hidden has its eight seconds once it is seen", () => {
    jest.useFakeTimers();
    const visible = (state: string) => act(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    visible("hidden");
    const onDismiss = jest.fn();
    mount(createElement(ToastHost, { toasts: [plain], onDismiss }));
    act(() => { jest.advanceTimersByTime(TOAST_MS * 10); });
    expect(onDismiss).not.toHaveBeenCalled();
    visible("visible");
    act(() => { jest.advanceTimersByTime(TOAST_MS - 1); });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(1); });
    expect(onDismiss).toHaveBeenCalledWith("saved");
    jest.useRealTimers();
  });
});
