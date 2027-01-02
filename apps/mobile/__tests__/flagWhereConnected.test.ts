/**
 * @jest-environment jsdom
 */
/**
 * `useFlagWhereConnected` against a stand-in for the Convex client: an answer already in its copy is known on the first
 * render, and one that comes later is heard.
 *
 * Sabotage: start the hook from an empty list and the first expectation fails.
 */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

let mockAnswer: readonly string[] | undefined;
const mockHears = new Set<() => void>();
const mockClient = {
  watchQuery: () => ({
    localQueryResult: () => mockAnswer,
    onUpdate: (hear: () => void) => {
      mockHears.add(hear);
      return () => void mockHears.delete(hear);
    },
  }),
};
jest.mock("convex/react", () => ({ useConvex: () => mockClient, useQuery: () => undefined }));

import { FLAGS } from "@context/shared/src/flags.cjs";
import { useFlagWhereConnected } from "../features/flags/useFlag";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const FLAG = Object.keys(FLAGS)[0]!;
let root: Root | null = null;
afterEach(() => act(() => root?.unmount()));

test("an answer already here is known on the first render, and a late one is heard", () => {
  const seen: boolean[] = [];
  const Probe = () => {
    seen.push(useFlagWhereConnected(FLAG));
    return null;
  };
  const show = () => {
    act(() => root?.unmount());
    seen.length = 0;
    root = createRoot(document.createElement("div"));
    act(() => root!.render(createElement(Probe)));
  };
  mockAnswer = [FLAG];
  show();
  expect(seen[0]).toBe(true);
  mockAnswer = undefined;
  show();
  expect(seen[0]).toBe(false);
  mockAnswer = [FLAG];
  act(() => mockHears.forEach((hear) => hear()));
  expect(seen.at(-1)).toBe(true);
});
