/**
 * @jest-environment jsdom
 */

/**
 * THE DELIVERY LINE, ON THE GLASS.
 *
 * Mounts it and proves what a person sees and presses: a failed send with its retry, a queued line, a delivered line.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TexDeliveryLine } from "../features/tex/chat/TexDeliveryLine";
import { QUEUED_SENTENCE } from "../features/tex/chat/appChatRun";

let mounted: { root: Root; container: HTMLElement } | null = null;

function mount(element: ReactElement): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  mounted = { root, container };
  return container;
}

function find(container: HTMLElement, testId: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

function press(el: HTMLElement | null) {
  if (el === null) throw new Error("nothing to press");
  act(() => {
    el.click();
  });
}

afterEach(() => {
  if (mounted) {
    act(() => {
      mounted?.root.unmount();
    });
    mounted.container.remove();
    mounted = null;
  }
});

describe("TexDeliveryLine", () => {
  test("failed: the sentence names the time, and Try again asks for a retry", () => {
    const onRetry = jest.fn();
    const c = mount(
      createElement(TexDeliveryLine, { state: "failed", at: "8:25 AM", onRetry, testID: "line-1" }),
    );
    expect(c.textContent).toContain("Tex didn't answer this. It hit an error at 8:25 AM.");
    press(find(c, "line-1-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(c.textContent).not.toContain("Delivered");
  });

  test("queued: the queued sentence and the time with Delivered", () => {
    const c = mount(
      createElement(TexDeliveryLine, { state: "queued", at: "8:25 AM", onRetry: () => {}, testID: "line-2" }),
    );
    expect(c.textContent).toContain(QUEUED_SENTENCE);
    expect(c.textContent).toContain("8:25 AM · Delivered");
    expect(find(c, "line-2-retry")).toBeNull();
  });

  test("sent: the time and Delivered on one line", () => {
    const c = mount(
      createElement(TexDeliveryLine, { state: "sent", at: "8:25 AM", onRetry: () => {}, testID: "line-3" }),
    );
    expect(find(c, "line-3")?.textContent).toBe("8:25 AM · Delivered");
  });

  test("failed with a different failure time uses that time", () => {
    const c = mount(
      createElement(TexDeliveryLine, {
        state: "failed",
        at: "8:25 AM",
        failedAt: "8:27 AM",
        onRetry: () => {},
        testID: "line-4",
      }),
    );
    expect(c.textContent).toContain("hit an error at 8:27 AM.");
  });
});
