/** @jest-environment jsdom */

import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SeatSettingsPanel } from "../../../../../packages/organization/screens/settings/SeatSettingsPanel";
import {
  assistantLinks,
  heldBack,
  linksAfterSeats,
  pauseChange,
  resolveSelection,
  runModeChange,
  runModeOf,
  seatChange,
  seatChoices,
  withPower,
  type PowerLink,
  type SeatChart,
  type SeatPosition,
} from "../../../../../packages/organization/screens/settings/seatSettings";

jest.mock("../../../features/agent/useConsoleGrant", () => {
  const mint = async () => ({ accessToken: "token" });
  return { useConsoleGrant: () => mint };
});
const mockReadNote = jest.fn<(options: { path: string }) => Promise<unknown>>();
const mockWriteNote = jest.fn<(options: { path: string; text: string; expectedEtag?: string }) => Promise<unknown>>();
jest.mock("../../../features/console/files/useReadNote", () => ({ useReadNote: () => mockReadNote }));
jest.mock("../../../features/console/files/useWriteNote", () => ({ useWriteNote: () => mockWriteNote }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Fake org: a person (chief) with an assistant bot (aide, held by pip), a CTO bot, a vacant QA seat and a held-back
// subtree (growth, under "partner").
const seat = (id: string, kind: string, actor: string | null, parent: string | null, title = id): SeatPosition => ({
  id,
  title,
  kind,
  actor,
  parent,
  areas: [],
  path: `organization/positions/${id}.md`,
  etag: `e-${id}`,
  noteWritable: true,
});
const positions = [
  seat("chief", "human", "user-1", null, "Company lead"),
  seat("aide", "bot", "pip", "chief", "Executive assistant"),
  seat("cto", "bot", "atlas", "chief", "CTO"),
  seat("qa", "bot", null, "cto", "QA lead"),
  seat("partner", "human", "user-2", "chief", "Product and growth"),
  seat("growth", "bot", "wren", "partner", "Growth lead"),
];
const aideLink: PowerLink = { from: "aide", to: "chief", areas: [], actions: [], powers: ["mail"], grantedBy: "chief" };
const chart: SeatChart = { positions, links: [aideLink], rules: [], authorizedHumans: {} };
const name = (actor: string) => actor.toUpperCase();

test("the seat picker lists seats of the bot's kind, vacant first, says who loses one, and locks held-back seats", () => {
  const { vacant, held } = seatChoices(positions, "pip", "bot", "", ["partner"], name);
  expect(vacant.map((r) => r.id)).toEqual(["qa"]);
  expect(held.map((r) => [r.id, r.loses, r.locked])).toEqual([
    ["cto", "ATLAS", false],
    ["growth", "WREN", true],
  ]);
  expect(seatChoices(positions, "pip", "bot", "qa", [], name).held).toEqual([]);
  expect(heldBack(positions, "growth", ["partner"])).toBe(true);
  expect(heldBack(positions, "cto", ["partner"])).toBe(false);
  expect(seatChange(positions[2], "pip")).toMatchObject({ fields: { actor: "pip" }, loses: "atlas" });
  expect(seatChange(positions[2], null)).toMatchObject({ fields: { actor: null }, loses: "atlas" });
});

test("an office handle (@pip) selects the bare actor a position note names", () => {
  expect(resolveSelection(positions, { kind: "actor", id: "@pip" })).toMatchObject({ actor: "pip", kind: "bot" });
  expect(resolveSelection(positions, { kind: "position", id: "qa" })).toMatchObject({ actor: null, kind: null });
});

test("powers turn on and off one at a time, the person grants, and a link left with no power carries none", () => {
  expect(assistantLinks(chart, "pip").map((l) => [l.person.id, [...l.powers]])).toEqual([["chief", ["mail"]]]);
  expect(assistantLinks(chart, "atlas")).toEqual([]);
  const on = withPower([{ ...aideLink, powers: undefined, grantedBy: undefined }], 0, "routine", true);
  expect(on[0]).toMatchObject({ powers: ["routine"], grantedBy: "chief" });
  const both = withPower(on, 0, "mail", true);
  expect(both[0].powers).toEqual(["mail", "routine"]);
  const off = withPower(withPower(both, 0, "mail", false), 0, "routine", false);
  expect(off[0]).not.toHaveProperty("powers");
  expect(off[0]).not.toHaveProperty("grantedBy");
});

test("seats changing hands drop powers left with a vacant end, so the gateway accepts the chart", () => {
  const vacated = positions.map((p) => (p.id === "aide" ? { ...p, actor: null } : p));
  const { links, dropped } = linksAfterSeats(chart.links, vacated);
  expect(dropped).toEqual([{ from: "aide", to: "chief" }]);
  expect(links[0]).not.toHaveProperty("powers");
  expect(linksAfterSeats(chart.links, positions).dropped).toEqual([]);
});

test("run mode and pause are card lines, and a mode that needs setting up says where", () => {
  expect(runModeOf({ reach: "mail" })).toBe("loop");
  expect(runModeOf({ bot: "grok", reach: "webhook" })).toBe("webhook");
  expect(runModeOf({ harness: "claude-code", runs_on: "cloudflare" })).toBe("managed");
  // On a lent computer Context still starts each run, so it reads the same (botRunsOnComputer.test.ts).
  expect(runModeOf({ harness: "claude-code", runs_on: "computer" })).toBe("managed");
  expect(runModeChange({ reach: "mail" }, "managed")).toEqual({ problem: expect.stringContaining("Bots page") });
  expect(runModeChange({ reach: "mail" }, "webhook")).toEqual({ problem: expect.stringContaining("webhook") });
  expect(runModeChange({ harness: "claude-code" }, "managed")).toEqual({ fields: { runs_on: "cloudflare" } });
  expect(runModeChange({ harness: "claude-code", runs_on: "cloudflare" }, "loop")).toEqual({
    fields: { runs_on: "self-hosted", runtime: "loop" },
  });
  expect(pauseChange({}, true)).toEqual({ paused: "true" });
  expect(pauseChange({ status: "paused", paused: "true" }, false)).toEqual({ paused: null, status: null });
});

// The whole panel against a fake gateway: an owner gives the vacant QA seat to pip and the chart is republished with
// the grants read before the note changed; then turns on a power.
test("an owner takes a seat and the panel writes the note, then republishes the chart it read before", async () => {
  let live = positions.map((p) => ({ ...p }));
  let stale = false;
  const sent: Record<string, unknown>[] = [];
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    sent.push(body);
    if (body.action === "configure") stale = false;
    const view = { chart: { ...chart, positions: live, links: stale ? [] : chart.links }, version: 4, authorityStale: stale, held: ["partner"], cards: { pip: "bots/user/pip/about.md" } };
    return { status: 200, json: async () => view } as Response;
  }) as typeof fetch;
  const card = "---\nbot: grok\n---\n";
  mockReadNote.mockReset().mockImplementation(async ({ path }) => {
    if (path.startsWith("bots/")) return { text: card, etag: "card-1" };
    const p = live.find((x) => x.path === path);
    return { text: `---\nkind: ${p?.kind}\n${p?.actor ? `actor: ${p.actor}\n` : ""}---\n`, etag: p?.etag };
  });
  mockWriteNote.mockReset().mockImplementation(async ({ path, text }) => {
    const actor = /actor: "([^"]+)"/.exec(text)?.[1] ?? null;
    live = live.map((p) => (p.path === path ? { ...p, actor, etag: p.etag + "+" } : p));
    stale = true;
    return {};
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  const onChanged = jest.fn();
  const context = { id: "w", slug: "team", role: "owner" as const };
  const press = async (testID: string) => {
    const el = host.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
    if (!el) throw new Error(`Missing ${testID}`);
    await act(async () => el.click());
  };
  try {
    await act(async () =>
      root.render(createElement(SeatSettingsPanel, { context, selection: { kind: "actor", id: "pip" }, onClose: () => {}, onChanged })),
    );
    expect(host.textContent).toContain("Executive assistant");
    expect(host.textContent).toContain("Assistant powers for Company lead");
    expect(sent[0]).toMatchObject({ action: "chart", seats: true });
    await press("seat-settings-choice-qa");
    expect(host.textContent).toContain("Give QA lead to Pip?");
    await press("seat-settings-confirm-yes");
    expect(mockWriteNote).toHaveBeenCalledWith(expect.objectContaining({ path: "organization/positions/qa.md", expectedEtag: "e-qa" }));
    const configure = sent.find((b) => b.action === "configure") as { chart: SeatChart; expectedVersion: number };
    expect(configure.expectedVersion).toBe(4);
    // The grants are the ones read before the note changed, not the stale view's empty list.
    expect(configure.chart.links).toEqual([aideLink]);
    expect(configure.chart.positions.find((p) => p.id === "qa")?.actor).toBe("pip");
    expect(onChanged).toHaveBeenCalled();
    // Held-back seats are listed and locked.
    expect(host.querySelector('[data-testid="seat-settings-choice-growth"]')?.getAttribute("aria-disabled")).toBe("true");
  } finally {
    act(() => root.unmount());
    globalThis.fetch = fetchOriginal;
  }
});
