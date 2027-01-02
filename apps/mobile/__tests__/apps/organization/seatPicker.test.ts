/**
 * @jest-environment jsdom
 */

/**
 * WHO HOLDS AN AREA IS PICKED FROM A SEARCHABLE LIST INSIDE THE PANEL.
 *
 * Sayo, 2026-12-08, of the menu this replaces: "this dropdown ui to pick bots is terrible". The pick was A: a find
 * field and a short list under the row it changes, the area owner's bots first, each with its face and what it holds,
 * and the plain agents folded. Nothing covers the panel.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../../../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No fixture gateway session");
  },
}));

import { cardOf } from "../../../features/console/files/folderPage/cards";
import { findInGroups, pickerGroups, type PickerInput } from "../../../../../packages/organization/screens/folder/seatPickerRows";
import type { ListNote } from "../../../features/console/files/listBlock/model";
import type { FolderListing } from "../../../features/console/files/types";
import { forgetViews } from "../../../features/console/files/folderPage/viewMemory";
import { all, entry, host, mount, one, press, strip, unmountAll, windowOf, type Write } from "../../projectPage/fixtures";

const WHOSE: Record<string, [string, string]> = { Finance: ["@ada", "grok"], quill: ["@Lin", "grok"], Ledger: ["@ada", "claude"], Juno: ["@lin", "muse"], Stray: ["", "grok"] };
const input = (over: Partial<PickerInput> = {}): PickerInput => ({
  which: "delegate",
  owner: "@lin",
  people: [],
  bots: Object.keys(WHOSE),
  plain: ["Speed", "Architect"],
  cardFor: (holder, kind) => ({ ...cardOf(holder, kind, "areas", []), belongsTo: WHOSE[holder]?.[0] ?? "", bot: WHOSE[holder]?.[1] ?? "" }),
  label: (word) => word.toLowerCase(),
  faceOf: () => ({ kind: "nobody" }),
  ownedAreas: (holder) => (holder === "Juno" ? [{ folder: "areas/design", title: "Design", modes: [] }] : []),
  ...over,
});
const shape = (query = "", over: Partial<PickerInput> = {}) => findInGroups(pickerGroups(input(over)), query).map((group) => [group.title, group.rows.map((row) => row.name)]);

describe("what the list says", () => {
  test("with an executive assistant on the owner's card, no pick says so instead of Nobody; an owner's list never does", () => {
    const cardFor: PickerInput["cardFor"] = (holder, kind) => ({ ...input().cardFor(holder, kind), ...(holder === "@lin" ? { kind: "person" as const, assistant: "Juno" } : {}) });
    const first = (over: Partial<PickerInput>) => pickerGroups(input({ cardFor, ...over }))[0]!.rows[0]!;
    expect(first({})).toMatchObject({ id: "__nobody__", name: "No other bot", role: "Juno is @lin's executive assistant" });
    // Enter picks the first row found, so the assistant's name finds the assistant, not the row that names no bot.
    expect(findInGroups(pickerGroups(input({ cardFor })), "juno")[0]!.rows[0]!.id).toBe("Juno");
    expect(first({ owner: "@ada" }).name).toBe("Nobody");
    expect(first({ which: "owner" }).name).toBe("Nobody");
  });

  test("a delegate: Nobody and Tex, the owner's bots, everybody else's, then the plain agents", () => {
    expect(shape()).toEqual([
      ["", ["Nobody", "Tex"]],
      ["Lin's bots", ["Juno", "Quill"]],
      ["Ada's bots", ["Finance", "Ledger"]],
      ["Other bots", ["Stray"]],
      ["Other agents", ["Architect", "Speed"]],
    ]);
  });

  test("an owner: people before bots, and Tex is not offered", () => {
    expect(shape("", { which: "owner", people: ["@ada", "@lin"] }).slice(0, 3)).toEqual([
      ["", ["Nobody"]],
      ["People", ["@ada", "@lin"]],
      ["Lin's bots", ["Juno", "Quill"]],
    ]);
  });

  test("a search reads names, what a bot is and the areas it holds, and never the words for holding none", () => {
    expect(shape("ju")).toEqual([["Lin's bots", ["Juno"]]]);
    expect(shape("design")).toEqual([["Lin's bots", ["Juno"]]]);
    expect(shape("lin")).toEqual([["Lin's bots", ["Juno", "Quill"]]]);
    expect(shape("ada's bots")).toEqual([["Ada's bots", ["Finance", "Ledger"]]]);
    expect(shape("no area")).toEqual([]);
    expect(shape("speed")).toEqual([["Other agents", ["Speed"]]]);
  });
});

const AREAS: ListNote[] = [
  { path: "areas/about.md", properties: { agents: ["Juno", "Finance", "Architect"] } },
  { path: "areas/growth/about.md", properties: { owner: "@tess" } },
  { path: "areas/design/about.md", properties: { owner: "@nora" } },
  { path: "areas/people/juno.md", properties: { kind: "agent", bot: "grok", belongs_to: "@tess" } },
  { path: "areas/people/finance.md", properties: { kind: "agent", bot: "grok", belongs_to: "@nora" } },
];
const LISTING: FolderListing = {
  path: "areas",
  folderDefault: "team",
  entries: [entry("folder", "areas/growth"), entry("folder", "areas/design")],
  truncated: false,
  manifestUsable: true,
};
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
const type = (value: string) =>
  act(async () => {
    const field = one("seat-picker-find");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const key = (name: string) => act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));

describe("the list in the panel", () => {
  beforeEach(() => {
    forgetViews();
    localStorage.clear();
    windowOf(1440);
  });
  afterEach(unmountAll);

  async function openDelegate(writes: Write[] = []) {
    await mount(host(writes, { notes: AREAS }), LISTING);
    await press(one("area-row-areas/growth"));
    await press(one("area-panel-delegate"));
    await settle();
  }

  test("it is drawn inside the panel, not over it, and a pick is saved and closes it", async () => {
    const writes: Write[] = [];
    await openDelegate(writes);
    expect(one("area-panel").contains(one("seat-picker"))).toBe(true);
    expect(all("seat-pick-Architect")).toHaveLength(0);
    await type("jun");
    expect(all("seat-pick-Finance")).toHaveLength(0);
    await press(one("seat-pick-Juno"));
    expect(writes.filter(([path, name]) => path === "areas/growth/about.md" && name === "delegate").map(([, , value]) => value)).toEqual(["Juno"]);
    expect(all("seat-picker")).toHaveLength(0);
    expect(strip(one("area-panel-delegate").textContent)).toContain("Juno");
    expect(document.activeElement).toBe(one("area-panel-delegate"));
  });

  test("the keyboard alone: arrows from the field, Enter opens the folded agents, Space picks", async () => {
    const writes: Write[] = [];
    await openDelegate(writes);
    await act(async () => one("seat-picker-find").focus());
    await key("ArrowDown");
    expect(document.activeElement).toBe(one("seat-pick-__nobody__"));
    await key("ArrowUp");
    expect(document.activeElement).toBe(one("seat-picker-find"));
    await act(async () => one("seat-picker-more").focus());
    await key("Enter");
    expect(document.activeElement).toBe(one("seat-pick-Architect"));
    await key(" ");
    expect(writes.filter(([path, name]) => path === "areas/growth/about.md" && name === "delegate").map(([, , value]) => value)).toEqual(["Architect"]);
  });

  test("Escape closes the list, keeps the panel, and puts focus back on the value", async () => {
    await openDelegate();
    await key("Escape");
    expect(all("seat-picker")).toHaveLength(0);
    expect(all("area-panel")).toHaveLength(1);
    expect(document.activeElement).toBe(one("area-panel-delegate"));
  });

  test("a name nobody has says so, and showing another area closes the list", async () => {
    await openDelegate();
    await type("zzz");
    expect(strip(one("seat-picker").textContent)).toContain("No bot or agent by that name.");
    await press(one("seat-picker-clear"));
    expect(document.activeElement).toBe(one("seat-picker-find"));
    expect(all("seat-pick-Juno")).toHaveLength(1);
    await press(one("area-row-areas/design"));
    expect(all("seat-picker")).toHaveLength(0);
  });
});
