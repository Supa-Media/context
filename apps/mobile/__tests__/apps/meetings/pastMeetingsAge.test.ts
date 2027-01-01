/**
 * @jest-environment jsdom
 */

/**
 * How old a list of meetings `usePastMeetings` may answer with. A link's page looks for a meeting that ended seconds ago,
 * which a list kept for a minute doesn't have.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

const mockRead = jest.fn(async () => ({ rows: [], complete: true }));
const mockGrant = () => {};
jest.mock("convex/react", () => ({ useConvex: () => mockConvex }));
const mockConvex = {};
jest.mock("@context/sdk/noteDirectory", () => ({ readNoteDirectory: () => mockRead() }));
jest.mock("../../../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));

import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { usePastMeetings } from "../../../features/meetings/usePastMeetings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const FROM = [{ id: "w", slug: "harbor" }];

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

test("a caller that needs it fresh is never given an older list, and the others keep theirs for a minute", async () => {
  const first: unknown[] = [];
  const shown = async (within?: number) => {
    const given: unknown[] = [];
    const root = createRoot(document.createElement("div"));
    const Part = () => (given.push(usePastMeetings(FROM, within)), null);
    await act(async () => root.render(h(Part)));
    act(() => root.unmount());
    first.push(given[0]);
  };
  await shown();
  await jest.advanceTimersByTimeAsync(6_000);
  await shown();
  expect(mockRead).toHaveBeenCalledTimes(1);
  await shown(5_000);
  expect(mockRead).toHaveBeenCalledTimes(2);
  await shown(5_000);
  expect(mockRead).toHaveBeenCalledTimes(2);
  expect(first).toEqual([null, [], null, []]);
});

test("a server that didn't answer is never taken for no meetings, and is asked again", async () => {
  mockRead.mockRejectedValueOnce(new Error("offline"));
  const given: unknown[] = [];
  const root = createRoot(document.createElement("div"));
  const from = [{ id: "new", slug: "new" }];
  const Part = () => (given.push(usePastMeetings(from)), null);
  await act(async () => root.render(h(Part)));
  await act(async () => void (await jest.advanceTimersByTimeAsync(10_000)));
  expect(given.at(-1)).toBeNull();
  await act(async () => void (await jest.advanceTimersByTimeAsync(6_000)));
  expect(given.at(-1)).toEqual([]);
  act(() => root.unmount());
});
