/**
 * @jest-environment jsdom
 */
/**
 * One way back and one way to shut something (Dev, 2026-12-24: "why do we have
 * so many ways to go back? this needs to be standardized and needs to be it's
 * own component"; `docs/decisions/app-and-console/approved-kit.md`).
 *
 * SABOTAGE: typing "‹ Notes" into a label anywhere under `features/` fails the
 * last test.
 */
import { afterEach, describe, expect, test } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BackButton } from "../features/design/components/BackButton";
import { CloseButton } from "../features/design/components/CloseButton";
import { appScreens } from "./appScreens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let unmount: (() => void) | null = null;
afterEach(() => {
  unmount?.();
  unmount = null;
});

function mount(node: ReactNode): HTMLElement {
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  act(() => root.render(node));
  unmount = () => {
    act(() => root.unmount());
    box.remove();
  };
  return box.querySelector<HTMLElement>('[role="button"], button')!;
}

const height = (node: HTMLElement) => Math.max(...[getComputedStyle(node).minHeight, getComputedStyle(node).height].map((size) => Number.parseFloat(size) || 0));

describe("Back", () => {
  test("shows a drawn chevron and the place, and says it out loud", () => {
    let went = 0;
    const back = mount(createElement(BackButton, { to: "Projects", onPress: () => (went += 1) }));
    expect(back.textContent).toBe("Projects");
    expect(back.querySelector("svg")).not.toBeNull();
    expect(back.getAttribute("aria-label")).toBe("Back to Projects");
    act(() => back.click());
    expect(went).toBe(1);
  });

  test("bare, it draws the chevron alone and still says where it goes", () => {
    const back = mount(createElement(BackButton, { to: "chats", bare: true, onPress: () => undefined }));
    expect(back.textContent).toBe("");
    expect(back.getAttribute("aria-label")).toBe("Back to chats");
  });

  test("is a thumb's height on a phone", () => {
    expect(height(mount(createElement(BackButton, { to: "Notes", touch: true, onPress: () => undefined })))).toBeGreaterThanOrEqual(44);
  });
});

test("Close is a drawn mark with a name, a thumb's height on a phone", () => {
  const close = mount(createElement(CloseButton, { touch: true, onPress: () => undefined }));
  expect(close.textContent).toBe("");
  expect(close.querySelector("svg")).not.toBeNull();
  expect(close.getAttribute("aria-label")).toBe("Close");
  expect(height(close)).toBeGreaterThanOrEqual(44);
});

test("no screen types its own ‹ for a way back", () => {
  const typed: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".tsx")) {
        // Drawn, not written about: a comment may say "‹ Notes".
        const code = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
        if (code.includes("‹")) typed.push(path);
      }
    }
  };
  walk(join(__dirname, "../features"));
  appScreens.forEach(walk);
  expect(typed).toEqual([]);
});
