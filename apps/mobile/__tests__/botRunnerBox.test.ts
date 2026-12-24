/**
 * @jest-environment jsdom
 */

/**
 * THE RUN PANEL'S BOX LINE FOLLOWS THE RUNNER'S OWN TABLE AND FLAG (SUPA-241, projects/bot-box-scaling/ui-spec.md).
 *
 * `boxFor` is the one function the runner starts a container from and the panel reads, so the flag-off state and the
 * box size can't disagree. A box above standard-1 adds the text badge "Larger than default" on the size's line.
 */

import { describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../features/design/clipboard", () => ({ writeClipboard: async () => true }));
jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No gateway in a test");
  },
}));
// As if the flag were on and the cap above six: this card's limit lands on the next box up.
jest.mock("@context/shared/src/botRunner.cjs", () => {
  const actual = jest.requireActual<typeof import("@context/shared/src/botRunner.cjs")>("@context/shared/src/botRunner.cjs");
  return { ...actual, boxFor: () => actual.BOXES[1] };
});

// The real table, past the mock above.
const { BOXES, BOX_SCALING, boxFor: realBoxFor, boxParts } = jest.requireActual<typeof import("@context/shared/src/botRunner.cjs")>("@context/shared/src/botRunner.cjs");
import { fakeIO, panel, status } from "./botRunner/fixtures";
import { all, one, strip } from "./projectPage/fixtures";

describe("the box table", () => {
  test("ships on (Seyi, 2026-12-23): a higher limit gets a bigger box, sized to fit beside one heavy command (SUPA-317)", () => {
    expect(BOX_SCALING).toBe(true);
    expect([1, 2, 3, 6, 7, 10, 11, 18, 20, 22, 99].map((limit) => realBoxFor(limit).instance)).toEqual([
      "standard-1", "standard-1", "standard-2", "standard-2", "standard-3", "standard-3", "standard-4", "standard-4", "standard-4", "standard-4", "standard-4",
    ]);
  });

  test("off, every limit gets standard-1", () => {
    for (const limit of [1, 6, 7, 22, 99]) expect(realBoxFor(limit, false).instance).toBe("standard-1");
  });

  test("with helper classes off, it picks the smallest box by the flat count of before", () => {
    expect([6, 7, 9, 10, 11, 14, 15, 22, 99, Number.NaN].map((limit) => realBoxFor(limit, true, false).instance)).toEqual([
      "standard-1", "standard-2", "standard-2", "standard-3", "standard-3", "standard-3", "standard-4", "standard-4", "standard-4", "standard-1",
    ]);
  });

  test("each box's beside-one-heavy count is (memory - 1 - 1.5) / 0.5 - 1 helpers, and its heavy slots follow its vCPU", () => {
    expect(BOXES.map((box) => [box.besideHeavy, box.heavySlots])).toEqual([[2, 1], [6, 1], [10, 2], [18, 4]]);
    for (const box of BOXES) expect(box.besideHeavy).toBe((box.memoryGiB - 1 - 1.5) / 0.5 - 1);
  });

  test("its words give each unit and the cost in dollars with two decimals", () => {
    expect(boxParts(BOXES[3]!, 22)).toEqual(["Standard-4", "12 GiB memory", "4 vCPU", "$0.40 per running hour", "22 helpers"]);
  });
});

test("a box above standard-1 says Larger than default in text, on the size's line", async () => {
  const { container } = await panel({ run: fakeIO(status("idle", 0)) });
  expect(strip(one("bot-run-box-larger", container).textContent).trim()).toBe("Larger than default");
  const line = strip(one("bot-run-value-box", container).textContent);
  expect(line.split(/\n/)[0]).toMatch(/^Standard-2 · Larger than default/);
  // Each item keeps its words together (no-break spaces), so a wrapped line never leaves "10" above "helpers".
  expect(line).toContain("6\u00a0GiB\u00a0memory");
  expect(line).toContain("$0.13\u00a0per\u00a0running\u00a0hour");
  expect(line.replace(/\u00a0/g, " ")).toContain("6 GiB memory");
  expect(all("bot-run-value-box", container)).toHaveLength(1);
});
