/**
 * @jest-environment jsdom
 */

/**
 * The Growth page's off switch (`console.growth-page`, SUPA-364) in the real shell: on shows the new page, off the one
 * before it, and until it is known neither is read. And in the new page one read failing leaves the others up, with a
 * Try again that asks for that one alone, and the low-numbers banner follows the server's answer.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Fake = { flag: boolean | undefined; asked: string[]; fail: Set<string>; old: number; totals: GrowthTotals | null };
const mockFake: Fake = { flag: true, asked: [], fail: new Set(), old: 0, totals: null };

jest.mock("convex/react", () => {
  const { getFunctionName } = jest.requireActual("convex/server") as typeof import("convex/server");
  const answer = async (ref: never, args: { totals?: boolean }) => {
    const name = `${getFunctionName(ref)}${args.totals ? ":totals" : ""}`;
    mockFake.asked.push(name);
    // The old page only has to be the one drawn: its reads wait, so it says it is loading.
    if (mockFake.flag === false) return new Promise(() => undefined);
    if (mockFake.fail.has(name)) throw new Error("made up");
    if (name.endsWith("censusReport")) return { growthFunnel: [{ step: "signed-up", count: 81, isFloor: false }] };
    if (name.endsWith("accountsPage")) return { page: [], isDone: true, continueCursor: "" };
    if (args.totals) return mockFake.totals === null ? new Promise(() => undefined) : { people: [], truncated: mockFake.totals.cut, totals: mockFake.totals };
    return { active: { people: [], from: "2026-11-25", wholeFrom: "2026-11-25" }, notesError: null };
  };
  const client = { query: answer, action: answer };
  return {
    useConvex: () => client,
    useQuery: () => undefined,
    useMutation: () => async () => undefined,
    useAction: () => async () => undefined,
    usePaginatedQuery: () => ((mockFake.old += 1), { status: "LoadingFirstPage", results: [], loadMore: () => undefined }),
  };
});
jest.mock("../features/flags/useFlag", () => ({ useFlagOnceKnown: (id: string) => (id === "console.growth-page" ? mockFake.flag : false), useFlag: () => false }));
jest.mock("../features/admin/AdminPane", () => ({ AdminChrome: ({ children }: { children: unknown }) => children }));
jest.mock("../features/admin/StaffFactorGate", () => ({ StaffFactorGate: () => null }));
jest.mock("../features/design/fonts.web", () => ({ ensureFontsLoaded: () => {} }));
jest.mock("../features/admin/console/pages/needs.web", () => ({ useNeeds: () => [] }));

import { Console } from "../features/admin/console/StaffConsole.web";
import type { GrowthTotals } from "../features/admin/console/pages/growthView";
import { render } from "../features/admin/console/state";

let root: Root;
let host: HTMLElement;
const show = async () => {
  await act(async () => root.render(createElement(Console, { offerFactor: null })));
  await act(async () => undefined);
};
const said = () => host.querySelector("#pgin")?.textContent ?? "";

beforeEach(() => {
  Object.assign(mockFake, { flag: true, asked: [], fail: new Set(), old: 0, totals: null });
  history.replaceState(null, "", "/admin#growth");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the Growth page's off switch", () => {
  test("on shows the new page and its own line, and never reads the old one", async () => {
    await show();
    expect(said()).toContain("Are we growing, where people come from, and whether they stay.");
    expect(said()).toContain("Who to follow up with");
    expect(mockFake.old).toBe(0);
  });

  test("off shows the page before it, and never reads the new one", async () => {
    mockFake.flag = false;
    await show();
    expect(said()).toContain("How far people get");
    expect(said()).not.toContain("Who to follow up with");
    expect(mockFake.asked.filter((name) => name.endsWith(":totals"))).toEqual([]);
  });

  test("until it is known nothing is read, and turning it off swaps the page in place", async () => {
    mockFake.flag = undefined;
    await show();
    expect(said()).toContain("Loading…");
    expect([mockFake.asked, mockFake.old]).toEqual([[], 0]);
    mockFake.flag = true;
    await act(async () => render());
    expect(mockFake.asked).toHaveLength(4);
    mockFake.flag = false;
    await act(async () => render());
    expect(said()).toContain("How far people get");
  });
});

test("one read failing is said in its panel, the rest stay, and Try again asks for it alone", async () => {
  mockFake.fail.add("functions/admin:censusReport");
  await show();
  expect(host.querySelectorAll("[data-act=retry]")).toHaveLength(1);
  expect(said()).toContain("Nobody to follow up with.");
  mockFake.fail.clear();
  mockFake.asked = [];
  await act(async () => host.querySelector<HTMLElement>("[data-act=retry]")!.click());
  expect(mockFake.asked).toEqual(["functions/admin:censusReport"]);
  expect(said()).toContain("Signed up81");
});

test.each([true, false])("the low-numbers banner follows the server's answer: a read cut short is %s", async (cut) => {
  const days = { from: "2026-12-17", to: "2026-12-23" };
  mockFake.totals = {
    week: { ...days, people: 22, before: 12, firstDay: null, firstDayBefore: null, cameBack: null, cameBackBefore: null },
    weeks: [{ ...days, people: 22 }],
    stay: [],
    sources: { ...days, people: 0, tex: 0, direct: 0, unknown: 0, other: 0, invited: 0, found: 0 },
    cut,
  };
  await show();
  // The answer is on the page either way, so a missing banner is not one still to come.
  expect(said()).toContain("New people22");
  expect(host.querySelectorAll("#pgin .banner")).toHaveLength(cut ? 1 : 0);
  expect(said().includes("so these numbers may be low.")).toBe(cut);
});
