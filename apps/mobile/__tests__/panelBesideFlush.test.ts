/**
 * @jest-environment jsdom
 */

/**
 * The ranked Projects List's panel beside the list is a column of the page,
 * split from it by a rule, not a floating card (the approved mock; Mock
 * Verifier on #418, 2026-12-07). Lying over the list it stays a card.
 *
 * Sabotage: drop `flush` from `PanelBeside` and "beside, flush" fails.
 */

import { afterEach, describe, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Text } from "react-native";
import { PanelBeside } from "../features/console/files/folderPage/panel/PanelBeside";

let roots: Root[] = [];
afterEach(() => {
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
});

async function draw(pageWidth: number, flush: boolean): Promise<HTMLElement> {
  Object.defineProperty(document.documentElement, "clientWidth", { value: pageWidth, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 900, configurable: true });
  window.dispatchEvent(new Event("resize"));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(PanelBeside, {
        panel: () => createElement(Text, null, "panel"),
        pageWidth,
        wide: true,
        mainWidth: 820,
        panelWidth: 380,
        keepMain: true,
        flush,
        style: {},
        children: createElement(Text, null, "list"),
      }),
    );
  });
  return container.querySelector<HTMLElement>('[data-testid="task-panel-peek"]')!;
}

describe("the ranked List's panel", () => {
  test("beside, flush: no card's corners or box, one rule at its left", async () => {
    const peek = await draw(1440, true);
    expect(peek.getAttribute("data-mode")).toBe("beside");
    const style = getComputedStyle(peek);
    expect(style.borderTopWidth).toBe("0px");
    expect(style.borderRightWidth).toBe("0px");
    expect(style.borderLeftWidth).not.toBe("0px");
    expect(style.borderTopLeftRadius === "" || style.borderTopLeftRadius === "0px").toBe(true);
  });

  test("without flush, the card it always was", async () => {
    const peek = await draw(1440, false);
    expect(getComputedStyle(peek).borderTopWidth).toBe("1px");
  });
});
