/**
 * @jest-environment jsdom
 */
/**
 * The Org chart page (`?org=1`, Supa HQ part 1, Dev2 2026-12-16): a full page above the rail's rule that draws the
 * workspace's positions as a tree, read-only.
 *
 * SABOTAGE:
 *  - drop `org: undefined` from Agent Mail's, the map's or the trash's open and two pages are open at once;
 *  - drop `mail: undefined` from the chart's open, the same;
 *  - let `orgTrees` place a reporting loop twice, or follow it forever, and "a loop draws once" fails or hangs;
 *  - draw an empty seat with no words and "an empty seat says Vacant" fails;
 *  - give an area with no `position:` to its owner's seat and "an area no position names is held by nobody" fails;
 *  - keep an area's metrics after the first off the box and "further metrics fold" fails;
 *  - ask the gateway for the first 40 metrics only and "every metric is asked for" (`areasGatewayReadings`) fails.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { orgFromQuery, routeOrg } from "../../../../../packages/organization/screens/page/OrgRouteContext";
import { holderOf } from "../../../features/approvals/chart/people";
import { orgTrees, seatCounts, seatLabel, type OrgNode } from "../../../../../packages/organization/screens/page/orgTree";
import { positionsFrom } from "../../../features/approvals/chart/positionsFrom";
import type { OrgChartState } from "../../../../../packages/organization/screens/page/useOrgChart";
import { areasByPosition } from "../../../../../packages/organization/screens/page/orgAreas";
import type { Seat } from "../../../features/console/files/folderPage/areaSeat";
import { AREA_CHART } from "../../../features/console/files/folderPage/areaChartHere";
import { headlineOf } from "../../../features/e2e/areaPieces";
import { forgetFolds } from "../../../features/console/files/folderPage/foldMemory";
import type { ListNote, ListSource } from "../../../features/console/files/listBlock/model";
import type { FolderPageHost } from "../../../features/console/files/folderPage/useFolderPage";
import { OrgPage } from "../../../../../packages/organization/screens/page/OrgPage";
import { routeMap } from "../../../features/console/map/live/route";
import { routeTrash } from "../../../features/console/trash/TrashRouteContext";
import { leaveFullPages } from "../../../features/console/layout/leaveFullPage";
import type { Position } from "../../../features/approvals/chart/projectAuthority";

jest.mock("../../../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => jest.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const seat = (id: string, title: string, parent: string | null, actor: string | null, kind = "human"): Position => ({
  id,
  title,
  parent,
  actor,
  kind,
  areas: [],
});

const ORG: Position[] = [
  seat("pos-1", "CEO", null, "@nora"),
  seat("pos-2", "Head of product", "pos-1", "@tess"),
  seat("pos-3", "Devops lead", "pos-1", "Ledger", "bot"),
  seat("pos-4", "Design lead", "pos-2", null, "bot"),
  seat("pos-5", "Designer", "pos-4", "Quill", "bot"),
  seat("pos-6", "Product lead", "pos-2", "Scout", "bot"),
];

describe("the address", () => {
  test("only ?org=1 opens the page", () => {
    expect(orgFromQuery("1")).toBe(true);
    expect(orgFromQuery(["1"])).toBe(true);
    expect(orgFromQuery("yes")).toBe(false);
    expect(orgFromQuery(undefined)).toBe(false);
  });

  test("the app opens at its own address, and an address of the map or trash drops the old ?org=1", () => {
    const router = { push: jest.fn(), replace: jest.fn() };
    const route = routeOrg(router, false, "ws", "lumio");
    route.openOrg();
    expect(router.push).toHaveBeenLastCalledWith("/org/lumio");
    route.go!({ view: "office", team: "pos-3", seat: null, area: null }, "replace");
    expect(router.replace).toHaveBeenLastCalledWith("/org/lumio?view=office&team=pos-3");
    const setParams = jest.fn();
    routeMap({ setParams, push: jest.fn() }, false).openMap();
    expect(Object.keys(setParams.mock.lastCall![0] as object)).toContain("org");
    routeTrash({ setParams }, false, "ws").openTrash();
    expect(Object.keys(setParams.mock.lastCall![0] as object)).toContain("org");
  });

  test("the rail's button toggles, and closing goes back to the note behind it", () => {
    const router = { push: jest.fn(), replace: jest.fn() };
    routeOrg(router, false, "ws", "lumio").toggle();
    expect(router.push).toHaveBeenLastCalledWith("/org/lumio");
    routeOrg(router, true, "ws", "lumio", { behind: "projects/a.md", cleanUrls: true }).toggle();
    expect(router.push).toHaveBeenLastCalledWith(expect.stringMatching(/^\/console\/lumio\/projects\/a/));
  });

  test("a click in the tree leaves the chart", () => {
    const closeOrg = jest.fn();
    leaveFullPages({ org: { open: true, closeOrg } });
    expect(closeOrg).toHaveBeenCalledTimes(1);
  });
});

describe("the tree", () => {
  test("the top seat, one column per direct report, and everyone under a head by depth", () => {
    const [top, ...rest] = orgTrees(ORG);
    expect(rest).toEqual([]);
    const shape = (node: OrgNode): unknown => [node.position.id, ...node.reports.map(shape)];
    // Devops lead before Head of product, by name.
    expect(shape(top!)).toEqual(["pos-1", ["pos-3"], ["pos-2", ["pos-4", ["pos-5"]], ["pos-6"]]]);
  });

  test("a seat whose manager is not on the chart is a top seat of its own", () => {
    const blocks = orgTrees([seat("pos-1", "CEO", null, "@a"), seat("pos-9", "Orphan", "pos-404", "@b")]);
    expect(blocks.map((b) => b.position.id)).toEqual(["pos-1", "pos-9"]);
  });

  test("a loop draws once and ends", () => {
    const loop = [seat("pos-1", "A", "pos-2", "@a"), seat("pos-2", "B", "pos-1", "@b"), seat("pos-3", "C", "pos-2", null)];
    const blocks = orgTrees(loop);
    const drawn = blocks.flatMap(function ids(node: OrgNode): string[] { return [node.position.id, ...node.reports.flatMap(ids)]; });
    expect(drawn.sort()).toEqual(["pos-1", "pos-2", "pos-3"]);
  });

  test("an empty seat says so", () => {
    expect(holderOf(ORG[3])).toBeNull();
    expect(seatLabel(ORG[3])).toBe("Design lead, vacant");
    expect(seatLabel(ORG[0])).toBe("CEO, held by @nora");
    expect(seatCounts(ORG)).toEqual({ seats: 6, vacant: 1 });
  });
});

describe("the gateway's answer", () => {
  test("no chart is an empty chart; an answer that is not one is refused", () => {
    expect(positionsFrom({ chart: null, version: 0 })).toEqual({ positions: [], version: 0 });
    expect(positionsFrom({ chart: { positions: "x" }, version: 1 })).toBeNull();
    expect(positionsFrom({ chart: { positions: [] } })).toBeNull();
    expect(positionsFrom(null)).toBeNull();
  });

  test("positions keep their ID, title, holder and manager, and junk rows are dropped", () => {
    const read = positionsFrom({
      version: 3,
      chart: { positions: [{ id: "pos-1", title: "CEO", actor: "@nora", parent: null, kind: "human", areas: ["company"] }, { title: "no id" }, 7] },
    });
    expect(read).toEqual({
      version: 3,
      positions: [{ id: "pos-1", title: "CEO", actor: "@nora", parent: null, kind: "human", areas: ["company"] }],
    });
  });
});

const AREA_NOTES: ListNote[] = [
  { path: "areas/about.md", properties: { owner: "@nora", metrics: ["Active people · target 100"] } },
  { path: "areas/devops/about.md", properties: { owner: "Ledger", metrics: ["Weekly deploys · target at least 500", "Old bugs · target 0"] } },
  { path: "areas/devops/Deploys/about.md", properties: { area: "true", metrics: ["Failed deploys · target at most 2"] } },
  { path: "areas/devops/Folded/about.md", properties: { area: "false", metrics: ["Folded · target 1"] } },
  { path: "areas/growth/about.md", properties: { owner: "@tess", metrics: ["New actives · target 10"] } },
];
const HELD = ORG.map((position) => (position.id === "pos-3" ? { ...position, areas: ["devops", "devops/Deploys", "devops/Folded"] } : position));

describe("the areas under each position", () => {
  test("a position holds the areas the chart gives it, and a folder that is not an area is on neither", () => {
    const { heldBy } = areasByPosition(HELD, "areas", AREA_NOTES, AREA_CHART);
    expect(heldBy.get("pos-3")!.map((area) => area.folder)).toEqual(["areas/devops", "areas/devops/Deploys"]);
  });

  test("an area below a folder marked `area: false`, and one with only a `position:` line, still reach their position", () => {
    const notes: ListNote[] = [
      { path: "areas/product/about.md", properties: { metrics: ["Returning · target 20"] } },
      { path: "areas/product/bot/about.md", properties: { area: "false" } },
      { path: "areas/product/bot/Search/about.md", properties: { area: "true", position: "pos-6" } },
      { path: "areas/product/bot/New/about.md", properties: { position: "pos-6" } },
    ];
    const scout = ORG.map((position) => (position.id === "pos-6" ? { ...position, areas: ["product/bot", "product/bot/New", "product/bot/Search"] } : position));
    const { heldBy, unheld } = areasByPosition(scout, "areas", notes, AREA_CHART);
    expect(heldBy.get("pos-6")!.map((area) => area.folder)).toEqual(["areas/product/bot/New", "areas/product/bot/Search"]);
    expect(unheld.map((area) => area.folder)).toEqual(["areas/product"]);
  });

  test("an area no position names is held by nobody, whoever its owner line says", () => {
    const { heldBy, unheld } = areasByPosition(HELD, "areas", AREA_NOTES, AREA_CHART);
    expect(unheld.map((area) => area.folder)).toEqual(["areas/growth"]);
    expect(heldBy.get("pos-2")).toBeUndefined();
  });

  test("the workspace's own metric is the one top position's, and nobody's when there are two", () => {
    expect(areasByPosition(HELD, "areas", AREA_NOTES, AREA_CHART).heldBy.get("pos-1")!.map((area) => area.folder)).toEqual(["areas"]);
    const two = areasByPosition([...HELD, seat("pos-9", "Another top", null, "@b")], "areas", AREA_NOTES, AREA_CHART);
    expect(two.unheld.map((area) => area.folder)).toEqual(["areas", "areas/growth"]);
  });
});

const unmounts: (() => void)[] = [];
afterEach(() => {
  while (unmounts.length > 0) unmounts.pop()!();
  document.body.innerHTML = "";
  localStorage.clear();
  forgetFolds();
});

function page(state: OrgChartState, onSeat = jest.fn<(position: Position) => void>(), more: Partial<ComponentProps<typeof OrgPage>> = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const onClose = jest.fn();
  act(() => root.render(createElement(OrgPage, { workspaceId: "w1", slug: "supa", compact: false, onClose, onSeat, state, ...more })));
  unmounts.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = (id: string) => act(() => void find(id)!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  return { container, find, press, onClose, onSeat };
}

describe("the page", () => {
  test("draws every seat, says who holds it, and an empty seat says Vacant", () => {
    const p = page({ kind: "ready", positions: ORG, version: 1 });
    for (const position of ORG) expect(p.find(`org-seat-${position.id}`)).not.toBeNull();
    expect(p.find("org-seat-pos-1")!.textContent).toContain("@nora");
    expect(p.find("org-seat-pos-4-vacant")!.textContent).toBe("Vacant");
    expect(p.find("org-counts")!.textContent).toContain("6 seats, 1 vacant");
  });

  test("pressing a seat selects it and hands it to the hook", () => {
    const p = page({ kind: "ready", positions: ORG, version: 1 });
    p.press("org-seat-pos-6");
    expect(p.onSeat).toHaveBeenCalledWith(ORG[5]);
    expect(p.find("org-seat-pos-6")!.getAttribute("aria-pressed")).toBe("true");
    p.press("org-close");
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  test("no positions is the empty page, and a failure says why with Try again", () => {
    expect(page({ kind: "ready", positions: [], version: 0 }).find("org-empty")).not.toBeNull();
    const failed = page({ kind: "failed", said: "Ask a workspace owner or eligible reviewer for access." });
    expect(failed.find("org-failed")!.textContent).toContain("Ask a workspace owner");
    expect(failed.find("org-retry")).not.toBeNull();
  });

  test("loading never claims the chart is empty", () => {
    const p = page({ kind: "loading" });
    expect(p.find("org-empty")).toBeNull();
    expect(p.find("org-chart")).toBeNull();
  });

  test("an area draws its metric under its position, opens its page, and further metrics fold", () => {
    const onArea = jest.fn<(folder: string) => void>();
    const areas = {
      ...AREA_CHART!,
      ...areasByPosition(HELD, "areas", AREA_NOTES, AREA_CHART),
      headline: (area: Seat, metric: Seat["metrics"][number]) => headlineOf({ ...area, metrics: [metric] }, { value: "486", date: "", series: [486] }),
    };
    const p = page({ kind: "ready", positions: HELD, version: 1 }, undefined, { areas, onArea });
    const devops = p.find("org-area-areas/devops")!;
    expect(p.find("org-column-pos-3")!.contains(devops)).toBe(true);
    expect(devops.textContent).toContain("Weekly deploys");
    expect(devops.textContent).toContain("486");
    expect(devops.textContent).not.toContain("Old bugs");
    p.press("org-area-more-areas/devops");
    expect(devops.textContent).toContain("Old bugs");
    act(() => void devops.querySelector<HTMLElement>('[role="link"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onArea).toHaveBeenCalledWith("areas/devops");
    expect(p.onSeat).not.toHaveBeenCalled();
    expect(p.find("org-unheld")!.textContent).toContain("Growth");
  });

  test("a position's reports fold away and stay folded for this viewer", () => {
    const p = page({ kind: "ready", positions: ORG, version: 1 });
    p.press("org-fold-pos-2");
    expect(p.find("org-seat-pos-6")).toBeNull();
    expect(page({ kind: "ready", positions: ORG, version: 1 }).find("org-seat-pos-6")).toBeNull();
  });

  test("on a phone only the top position starts open, and opening another is kept", () => {
    const phone = { compact: true };
    const p = page({ kind: "ready", positions: ORG, version: 1 }, undefined, phone);
    expect(p.find("org-seat-pos-2")).not.toBeNull();
    expect(p.find("org-seat-pos-6")).toBeNull();
    p.press("org-fold-pos-2");
    expect(p.find("org-seat-pos-6")).not.toBeNull();
    expect(page({ kind: "ready", positions: ORG, version: 1 }, undefined, phone).find("org-seat-pos-6")).not.toBeNull();
    // The phone's folds are its own: the wide chart keeps its default.
    expect(page({ kind: "ready", positions: ORG, version: 1 }).find("org-seat-pos-6")).not.toBeNull();
  });

  test("the live page draws an area however deep it sits, waits for the areas, and says when they cannot be read", async () => {
    const deep: ListNote = { path: "areas/a/b/c/d/about.md", properties: { position: "devops-lead", metrics: "Reply speed" }, heading: null, lede: null };
    const positions = HELD.map((each) => (each.id === "pos-3" ? { ...each, areas: ["a/b/c/d"] } : each));
    let answer: (list: ListSource | null) => void = () => {};
    const load = jest.fn(async () => null);
    const host = (loadAbouts: () => Promise<ListSource | null>) => ({ source: { load, loadAbouts }, workspaceId: "w1" }) as unknown as FolderPageHost;
    const p = page({ kind: "ready", positions, version: 1 }, undefined, { host: host(() => new Promise((resolve) => (answer = resolve))) });
    expect(p.find("org-chart")).toBeNull();
    await act(async () => answer({ notes: [deep], complete: true }));
    expect(p.find("org-column-pos-3")!.contains(p.find("org-area-areas/a/b/c/d"))).toBe(true);
    expect(load).not.toHaveBeenCalled();

    const failed = page({ kind: "ready", positions, version: 1 }, undefined, { host: host(async () => Promise.reject(new Error("busy"))) });
    await act(async () => {});
    expect(failed.find("org-areas-failed")).not.toBeNull();
    expect(failed.find("org-seat-pos-3")).not.toBeNull();
  });
});
