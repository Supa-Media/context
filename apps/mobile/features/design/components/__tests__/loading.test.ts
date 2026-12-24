/**
 * @jest-environment jsdom
 */

/**
 * ONE LOADING STATE (UI/UX guide, section 7, "States every screen designs"; section 3, row Loading). A wait stays
 * quiet for its first second, then the # writes itself; its box is there from the start so nothing jumps; a waiting
 * pane centres it with no words on screen, and a screen reader still hears them; under reduced motion it stands still
 * beside its words.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { EmptyState } from "../EmptyState";
import { Loading } from "../Loading";
import { motion } from "../../tokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The viewer's reduced-motion setting, as the hook reads it.
const mockReduced = { on: false };
jest.mock("../../useReducedMotion", () => ({ useReducedMotion: () => mockReduced.on }));
// The rollback flag, on for everyone unless staff turn it off.
const mockFlag = { on: true };
jest.mock("../../../flags/useFlag", () => ({ useFlagOrDefaultWhereConnected: () => mockFlag.on }));
const roots: (() => void)[] = [];

beforeEach(() => {
  jest.useFakeTimers();
  mockReduced.on = false;
  mockFlag.on = true;
});

afterEach(() => {
  for (const unmount of roots.splice(0)) act(unmount);
  document.body.innerHTML = "";
  jest.useRealTimers();
});

async function mount(element: ReactElement): Promise<void> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  roots.push(() => root.unmount());
}

const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid='${id}']`);

async function wait(ms: number): Promise<void> {
  await act(async () => void jest.advanceTimersByTime(ms));
}

/** Whether the words are drawn, rather than only there to be heard. */
const onScreen = (id: string) => getComputedStyle(find(id)!.querySelector("[dir='auto']")!).opacity !== "0";

describe("Loading", () => {
  test("a pane stays quiet for its first second, then shows the # alone and says what is happening", async () => {
    await mount(createElement(Loading, { words: "Loading this thread", place: "pane", testID: "wait" }));
    const box = find("wait")!;
    expect(box).not.toBeNull();
    expect(box.getAttribute("role")).toBe("status");
    expect(box.textContent).toBe("");
    expect(find("wait-spinner")).toBeNull();
    await wait(motion.loadingQuietMs - 1);
    expect(find("wait")!.textContent).toBe("");
    await wait(1);
    // In the live region's text, which is what gets announced, and off the screen.
    expect(find("wait")!.textContent).toBe("Loading this thread");
    expect(onScreen("wait")).toBe(false);
    expect(find("wait-spinner")!.querySelectorAll("svg path")).toHaveLength(4);
  });

  test("a waiting pane centres its words instead of pinning them to one side", async () => {
    await mount(createElement(Loading, { words: "Loading", place: "pane", testID: "pane" }));
    const style = getComputedStyle(find("pane")!);
    expect(style.alignItems).toBe("center");
    expect(style.justifyContent).toBe("center");
  });

  test("its box holds its height before the words arrive, so nothing jumps", async () => {
    await mount(createElement(Loading, { words: "Loading more", testID: "line" }));
    const before = getComputedStyle(find("line")!).minHeight;
    expect(before).not.toBe("");
    expect(before).not.toBe("0px");
    await wait(motion.loadingQuietMs);
    expect(getComputedStyle(find("line")!).minHeight).toBe(before);
  });

  test("under reduced motion the # stands still beside its words, even where it would be wordless", async () => {
    mockReduced.on = true;
    await mount(createElement(Loading, { words: "Loading your mail", wordless: true, testID: "still" }));
    await wait(motion.loadingQuietMs);
    const strokes = [...find("still-spinner")!.querySelectorAll("svg path")];
    expect(strokes).toHaveLength(4);
    for (const stroke of strokes) expect(stroke.getAttribute("stroke-dasharray")).toBeNull();
    expect(onScreen("still")).toBe(true);
  });

  test("wordless shows the # alone and still names the wait for a screen reader", async () => {
    await mount(createElement(Loading, { words: "Loading your mail", wordless: true, testID: "strip" }));
    await wait(motion.loadingQuietMs);
    expect(find("strip-spinner")).not.toBeNull();
    expect(onScreen("strip")).toBe(false);
    expect(find("strip")!.getAttribute("aria-label")).toBe("Loading your mail");
  });

  test("with its flag rolled back it shows at once, at the side, as before", async () => {
    mockFlag.on = false;
    await mount(createElement(Loading, { words: "Loading", place: "pane", testID: "old" }));
    expect(find("old")!.textContent).toBe("Loading");
    expect(getComputedStyle(find("old")!).alignItems).not.toBe("center");
  });
});

describe("EmptyState", () => {
  test("leads with the feature's own icon, and with the # where there is none", async () => {
    await mount(createElement(EmptyState, { headline: "Nothing here yet", testID: "bare" }));
    expect(find("bare")!.querySelectorAll("svg path")).toHaveLength(4);
    await mount(createElement(EmptyState, { headline: "Nothing here yet", icon: "folder", testID: "folder" }));
    expect(find("folder")!.querySelectorAll("svg")).toHaveLength(1);
    expect(find("folder")!.innerHTML).not.toBe(find("bare")!.innerHTML);
    expect(find("folder")!.querySelector("[role='heading']")!.textContent).toBe("Nothing here yet");
  });
});
