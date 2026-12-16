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
 *  - let `orgBlocks` place a reporting loop twice, or follow it forever, and "a loop draws once" fails or hangs;
 *  - draw an empty seat with no words and "an empty seat says Vacant" fails.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { orgFromQuery, routeOrg } from "../features/console/orgPage/OrgRouteContext";
import { holderOf, orgBlocks, seatCounts, seatLabel } from "../features/console/orgPage/orgTree";
import { positionsFrom, type OrgChartState } from "../features/console/orgPage/useOrgChart";
import { OrgPage } from "../features/console/orgPage/OrgPage";
import { routeMail } from "../features/console/mailPage/MailRouteContext";
import { routeMap } from "../features/console/map/live/route";
import { routeTrash } from "../features/console/trash/TrashRouteContext";
import { leaveFullPages } from "../features/console/layout/leaveFullPage";
import type { Position } from "../features/console/settings/organization/projectAuthority";

jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => jest.fn() }));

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
  seat("pos-1", "CEO", null, "@seyi"),
  seat("pos-2", "Head of product", "pos-1", "@sayo"),
  seat("pos-3", "Devops lead", "pos-1", "Antigravity", "bot"),
  seat("pos-4", "Design lead", "pos-2", null, "bot"),
  seat("pos-5", "Designer", "pos-4", "Urkel", "bot"),
  seat("pos-6", "Product lead", "pos-2", "Steve", "bot"),
];

describe("the address", () => {
  test("only ?org=1 opens the page", () => {
    expect(orgFromQuery("1")).toBe(true);
    expect(orgFromQuery(["1"])).toBe(true);
    expect(orgFromQuery("yes")).toBe(false);
    expect(orgFromQuery(undefined)).toBe(false);
  });

  test("one page in the slot at a time", () => {
    const setParams = jest.fn();
    routeOrg({ setParams }, false, "ws").openOrg();
    expect(setParams).toHaveBeenLastCalledWith(expect.objectContaining({ org: "1" }));
    expect(Object.keys(setParams.mock.lastCall![0] as object)).toEqual(
      expect.arrayContaining(["map", "mail", "trash", "settings", "vault"]),
    );
    routeMail({ setParams }, false, "ws").openMail();
    expect(Object.keys(setParams.mock.lastCall![0] as object)).toContain("org");
    routeMap({ setParams, push: jest.fn() }, false).openMap();
    expect(Object.keys(setParams.mock.lastCall![0] as object)).toContain("org");
    routeTrash({ setParams }, false, "ws").openTrash();
    expect(Object.keys(setParams.mock.lastCall![0] as object)).toContain("org");
  });

  test("the rail's button toggles, and closing clears only its own key", () => {
    const setParams = jest.fn();
    routeOrg({ setParams }, true, "ws").toggle();
    expect(setParams).toHaveBeenLastCalledWith({ org: undefined });
    routeOrg({ setParams }, false, "ws").toggle();
    expect(setParams).toHaveBeenLastCalledWith(expect.objectContaining({ org: "1" }));
  });

  test("a click in the tree leaves the chart", () => {
    const closeOrg = jest.fn();
    leaveFullPages({ org: { open: true, closeOrg } });
    expect(closeOrg).toHaveBeenCalledTimes(1);
  });
});

describe("the tree", () => {
  test("the top seat, one column per direct report, and everyone under a head by depth", () => {
    const [block, ...rest] = orgBlocks(ORG);
    expect(rest).toEqual([]);
    expect(block.top.id).toBe("pos-1");
    expect(block.columns.map((c) => c.head.id)).toEqual(["pos-3", "pos-2"]); // Devops lead, Head of product, by name
    const product = block.columns[1];
    expect(product.below.map((s) => [s.position.id, s.depth])).toEqual([
      ["pos-4", 1],
      ["pos-5", 2],
      ["pos-6", 1],
    ]);
  });

  test("a seat whose manager is not on the chart is a top seat of its own", () => {
    const blocks = orgBlocks([seat("pos-1", "CEO", null, "@a"), seat("pos-9", "Orphan", "pos-404", "@b")]);
    expect(blocks.map((b) => b.top.id)).toEqual(["pos-1", "pos-9"]);
  });

  test("a loop draws once and ends", () => {
    const loop = [seat("pos-1", "A", "pos-2", "@a"), seat("pos-2", "B", "pos-1", "@b"), seat("pos-3", "C", "pos-2", null)];
    const blocks = orgBlocks(loop);
    const drawn = blocks.flatMap((b) => [b.top.id, ...b.columns.flatMap((c) => [c.head.id, ...c.below.map((s) => s.position.id)])]);
    expect(drawn.sort()).toEqual(["pos-1", "pos-2", "pos-3"]);
  });

  test("an empty seat says so", () => {
    expect(holderOf(ORG[3])).toBeNull();
    expect(seatLabel(ORG[3])).toBe("Design lead, vacant");
    expect(seatLabel(ORG[0])).toBe("CEO, held by @seyi");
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
      chart: { positions: [{ id: "pos-1", title: "CEO", actor: "@seyi", parent: null, kind: "human", areas: ["company"] }, { title: "no id" }, 7] },
    });
    expect(read).toEqual({
      version: 3,
      positions: [{ id: "pos-1", title: "CEO", actor: "@seyi", parent: null, kind: "human", areas: ["company"] }],
    });
  });
});

const unmounts: (() => void)[] = [];
afterEach(() => {
  while (unmounts.length > 0) unmounts.pop()!();
  document.body.innerHTML = "";
});

function page(state: OrgChartState, onSeat = jest.fn<(position: Position) => void>()) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const onClose = jest.fn();
  act(() => root.render(createElement(OrgPage, { workspaceId: "w1", slug: "supa", compact: false, onClose, onSeat, state })));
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
    expect(p.find("org-seat-pos-1")!.textContent).toContain("@seyi");
    expect(p.find("org-seat-pos-4-vacant")!.textContent).toBe("Vacant");
    expect(p.find("org-counts")!.textContent).toContain("6 seats, 1 vacant");
  });

  test("pressing a seat selects it and hands it to the hook", () => {
    const p = page({ kind: "ready", positions: ORG, version: 1 });
    p.press("org-seat-pos-6");
    expect(p.onSeat).toHaveBeenCalledWith(ORG[5]);
    expect(p.find("org-seat-pos-6")!.getAttribute("aria-selected")).toBe("true");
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
});
