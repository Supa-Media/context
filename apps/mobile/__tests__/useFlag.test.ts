/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

let mockAnswer: unknown = undefined;
/** The client's own copy of the answer, for the hooks that watch it. */
let mockHeard: () => void = () => {};
const mockClient = { watchQuery: () => ({ localQueryResult: () => mockAnswer, onUpdate: (hear: () => void) => ((mockHeard = hear), () => {}) }) };
let mockConnected: unknown = mockClient;
jest.mock("convex/react", () => ({ useQuery: () => mockAnswer, useConvex: () => mockConnected }));
jest.mock("@context/shared/src/flags.cjs", () => ({
  isFlagId: (id: string) => id === "tex.sample" || id === "app.other",
}));

import { FLAG_WAIT_MS, useFlag, useFlagAnswer, useFlagOnceKnown } from "../features/flags/useFlag";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** `useFlag` reads the person's live set: off while loading, off for an id not in code. */

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function Probe() {
  const sample = useFlag("tex.sample");
  const other = useFlag("app.other");
  const retired = useFlag("tex.retired");
  return createElement("span", null, `tex.sample=${sample} app.other=${other} tex.retired=${retired}`);
}

test("on only for the flags in the person's set that are still in code", () => {
  mockAnswer = ["tex.sample", "tex.retired"];
  act(() => root.render(createElement(Probe)));
  expect(container.textContent).toBe("tex.sample=true app.other=false tex.retired=false");
});

test("off for everything while the first answer is on its way", () => {
  mockAnswer = undefined;
  act(() => root.render(createElement(Probe)));
  expect(container.textContent).toBe("tex.sample=false app.other=false tex.retired=false");
});

test("once known: undefined until the first answer, off where there is no client, and off when none comes", () => {
  const seen: (boolean | undefined)[] = [];
  const Once = () => (seen.push(useFlagOnceKnown("tex.sample")), null);
  jest.useFakeTimers();
  mockAnswer = undefined;
  act(() => root.render(createElement(Once)));
  expect(new Set(seen)).toEqual(new Set([undefined]));
  act(() => void jest.advanceTimersByTime(FLAG_WAIT_MS));
  expect(seen.at(-1)).toBe(false);
  // A late answer still counts.
  mockAnswer = ["tex.sample"];
  act(() => mockHeard());
  expect(seen.at(-1)).toBe(true);
  // Already here: known on the first render.
  seen.length = 0;
  act(() => root.render(createElement(Once, { key: "again" })));
  expect(new Set(seen)).toEqual(new Set([true]));
  mockConnected = undefined;
  seen.length = 0;
  act(() => root.render(createElement(Once, { key: "alone" })));
  expect(new Set(seen)).toEqual(new Set([false]));
  mockConnected = mockClient;
  jest.useRealTimers();
});

test("answer: undefined until the flags answer, however long, then on or off", () => {
  const seen: (boolean | undefined)[] = [];
  const Answer = () => (seen.push(useFlagAnswer("tex.sample")), null);
  jest.useFakeTimers();
  mockAnswer = undefined;
  act(() => root.render(createElement(Answer)));
  act(() => void jest.advanceTimersByTime(FLAG_WAIT_MS * 10));
  expect(new Set(seen)).toEqual(new Set([undefined]));
  mockAnswer = [];
  act(() => mockHeard());
  expect(seen.at(-1)).toBe(false);
  mockAnswer = ["tex.sample"];
  act(() => mockHeard());
  expect(seen.at(-1)).toBe(true);
  jest.useRealTimers();
});
