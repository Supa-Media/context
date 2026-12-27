/** @jest-environment jsdom */

/**
 * The Organization app's panel and menus, pressed: each question ends in the one change somebody asked for, and nothing
 * else. What Publish makes of a change is `orgAppModel.test.ts`.
 *
 * SABOTAGE: let Save skip the formula's check, send Ask for a plan without its guard, or swap Keep and Delete all, and
 * these fail.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, Fragment, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ORG_HOME, type OrgAddress } from "../features/console/orgApp/orgAddress";
import { OrgUiContext, useOrgUi, type OrgUi } from "../features/console/orgApp/orgUi";
import { areaIn } from "../features/console/orgApp/model";
import { targetWritten } from "../features/console/orgApp/panel/panelWords";
import { OrgOverlays } from "../features/console/orgApp/panel/OrgOverlays";
import { OrgPanel } from "../features/console/orgApp/panel/OrgPanel";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, COMPANY_PROJECTS, companyReading } from "../features/e2e/orgAppCompany";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let ui: OrgUi;
const mail = jest.fn<(seat: string, text: string) => Promise<string | null>>();
const burn = areaIn(COMPANY, "areas/finance")!.metrics[0]!;

function Page({ start, canEdit, workspace }: { start: Partial<OrgAddress>; canEdit: boolean; workspace: string }) {
  const [address, go] = useState<OrgAddress>({ ...ORG_HOME, ...start });
  ui = useOrgUi({
    model: COMPANY, live: COMPANY_LIVE, holders: COMPANY_HOLDERS, projects: COMPANY_PROJECTS, reading: companyReading, workspace: { id: workspace, name: "Lumio" }, me: null,
    metricNames: COMPANY.areas.flatMap((area) => area.metrics.map((metric) => metric.name)),
    address, go, canEdit, compact: false, now: COMPANY_NOW, mail,
  });
  return createElement(OrgUiContext.Provider, { value: ui }, createElement(Fragment, null, createElement(OrgPanel), createElement(OrgOverlays)));
}
/** Each test is a workspace of its own: what was asked is remembered by workspace. */
let made = 0;
const draw = (start: Partial<OrgAddress> = {}, canEdit = true) => act(async () => root.render(createElement(Page, { start, canEdit, workspace: `ws-${(made += 1)}` })));

const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = async (id: string) => {
  const at = find(id);
  if (at === null) throw new Error(`nothing to press: ${id}`);
  await act(async () => at.click());
};
const type = async (id: string, text: string) => {
  const field = find(id) as HTMLInputElement | HTMLTextAreaElement;
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const menu = (kind: "seat" | "area" | "metric", id: string) => act(async () => ui.askMenu({ kind, id }));

beforeEach(() => {
  mail.mockReset();
  mail.mockResolvedValue(null);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

describe("the menus", () => {
  test("renaming a position", async () => {
    await draw();
    await menu("seat", "pos-3");
    await press("org-menu-rename");
    await type("org-name-field", "Head of engineering");
    await press("org-name-done");
    expect(ui.edits).toEqual([{ kind: "seat.set", id: "pos-3", title: "Head of engineering" }]);
    expect(find("org-name-dialog")).toBeNull();
  });

  test("a folder's name is what an area can be called, and not one beside it already has", async () => {
    await draw();
    await menu("area", "areas/finance");
    await press("org-menu-rename");
    for (const bad of ["Money/out", "growth"]) {
      await type("org-name-field", bad);
      await press("org-name-done");
      expect(ui.edits).toEqual([]);
    }
    await type("org-name-field", "Money");
    await press("org-name-done");
    expect(ui.edits).toEqual([{ kind: "area.set", id: "areas/finance", name: "Money" }]);
  });

  test("moving an area into another, which can't be itself or one inside it", async () => {
    await draw();
    await menu("area", "areas/finance");
    await press("org-menu-into");
    expect(find("org-pick-areas/finance")).toBeNull();
    expect(find("org-pick-areas/finance/filings")).toBeNull();
    await press("org-pick-areas/growth");
    expect(ui.edits).toEqual([{ kind: "area.set", id: "areas/finance", parent: "areas/growth" }]);
    expect(ui.toasts[0]?.message).toBe("Finance is now part of Growth.");
  });

  test("a position moves under somebody, never under its own team", async () => {
    await draw();
    await menu("seat", "pos-13");
    await press("org-menu-parent");
    const team = COMPANY.seats.filter((seat) => seat.parent === "pos-13");
    expect(team.length).toBeGreaterThan(0);
    for (const seat of team) expect(find(`org-pick-${seat.id}`)).toBeNull();
    await press("org-pick-pos-3");
    expect(ui.edits).toEqual([{ kind: "seat.set", id: "pos-13", parent: "pos-3" }]);
  });

  test("deleting an area asks what happens to what is inside", async () => {
    await draw();
    for (const [button, whole] of [["org-delete-keep", false], ["org-delete-all", true]] as const) {
      await menu("area", "areas/finance");
      await press("org-menu-remove");
      expect(find("org-delete-dialog")?.textContent).toContain("It has 2 metrics and 1 area inside.");
      expect(find("org-delete-dialog")?.textContent).toContain("Its notes stay in the files.");
      await press(button);
      expect(ui.edits).toEqual([{ kind: "area.remove", id: "areas/finance", whole }]);
      await act(async () => ui.undo());
    }
  });

  test("removing a position says where its note goes, and what moved", async () => {
    await draw();
    await menu("seat", "pos-13");
    expect(find("org-menu-remove")?.textContent).toContain("Its note goes to the trash");
    await press("org-menu-remove");
    expect(ui.edits).toEqual([{ kind: "seat.remove", id: "pos-13" }]);
    expect(ui.toasts[0]?.message).toMatch(/^Removed Growth lead\. Its team and \d areas? moved to Product & Growth\.$/);
  });

  test("the workspace's own area is never renamed, moved or deleted, and a reader has no menu", async () => {
    await draw();
    await menu("area", COMPANY.root);
    expect(find("org-menu-metric")).not.toBeNull();
    for (const row of ["rename", "into", "remove", "before", "after"]) expect(find(`org-menu-${row}`)).toBeNull();
    await draw({ seat: "pos-3" }, false);
    await menu("seat", "pos-3");
    expect(find("org-menu-rename")).toBeNull();
    expect(find("org-panel-menu")).toBeNull();
  });
});

describe("a metric's setup", () => {
  const open = async () => {
    await draw({ area: "areas/finance" });
    await press("org-setup-open");
  };

  test("Save is one change, with only what is different in it", async () => {
    await open();
    await type("org-setup-short", "Net");
    await type("org-setup-target", "$700");
    await press("org-setup-save");
    expect(ui.edits).toEqual([{ kind: "metric.set", id: burn.id, short: "Net", target: "at most $700" }]);
    expect(find("org-setup")).toBeNull();
    expect(find("org-panel-target")?.textContent).toContain("$700");
  });

  test("a formula that can't be read is refused, and said", async () => {
    await open();
    await type("org-setup-formula", "count(rows in");
    await type("org-setup-target", "$700");
    await press("org-setup-save");
    expect(ui.edits).toEqual([]);
    expect(find("org-setup")?.textContent).toMatch(/Name the dataset first/);
  });

  test("Escape returns from setup to its invoking control and keeps the side panel open", async () => {
    await open();
    const field = find("org-setup-name")!;
    await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(find("org-setup")).toBeNull();
    expect(find("org-panel")).not.toBeNull();
    expect(ui.open).toMatchObject({ kind: "area", id: "areas/finance" });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(document.activeElement).toBe(find("org-setup-open"));
  });

  test("a metric with no note keeps to its target", async () => {
    await draw({ area: "areas/finance" });
    await menu("area", "areas/finance");
    await press("org-menu-metric");
    await type("org-name-field", "Runway");
    await press("org-name-done");
    await press("org-setup-open");
    expect(find("org-setup-formula")).toBeNull();
    expect(find("org-setup-no-note")).not.toBeNull();
    await type("org-setup-target", "18 months");
    await press("org-setup-save");
    expect(ui.edits[1]).toMatchObject({ kind: "metric.set", target: "at least 18 months" });
  });

  test("a date in the target stays, and one nobody touched is left as written", () => {
    expect(targetWritten("at least 20 by Dec 31", { way: "least", bar: "30", by: " by Dec 31" })).toBe("at least 30 by Dec 31");
    expect(targetWritten("under 2 days", { way: "most", bar: "2 days", by: "" })).toBeUndefined();
    expect(targetWritten("at least 20", { way: "least", bar: "", by: "" })).toBeNull();
  });
});

describe("Ask for a plan", () => {
  test("sends one message to the position, however often it is pressed", async () => {
    let sent = (_: string | null) => {};
    mail.mockReturnValue(new Promise((done) => (sent = done)));
    await draw({ area: "areas/finance" });
    const button = find("org-ask")!;
    await act(async () => (button.click(), button.click()));
    await act(async () => sent(null));
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail).toHaveBeenCalledWith(areaIn(COMPANY, "areas/finance")!.seat, expect.stringContaining("Net burn this month is off target."));
    expect(find("org-asked")?.textContent).toContain("Asked Ledger just now");
    // Shut and opened again, it still says so.
    await press("org-panel-close");
    await act(async () => ui.openPanel({ kind: "area", id: "areas/finance" }));
    expect(find("org-ask")).toBeNull();
  });

  test("what went wrong is said, and it can be pressed again", async () => {
    mail.mockResolvedValueOnce("Agent Mail didn’t answer.");
    await draw({ area: "areas/finance" });
    await press("org-ask");
    expect(find("org-ask-failed")?.textContent).toBe("Agent Mail didn’t answer.");
    await press("org-ask");
    expect(find("org-asked")).not.toBeNull();
  });

  test("isn't there for a metric on target", async () => {
    await draw({ seat: "pos-3" });
    await press(`org-panel-row-${areaIn(COMPANY, "areas/architecture")!.metrics[0]!.id}`);
    expect(find("org-setup-open")).not.toBeNull();
    expect(find("org-ask")).toBeNull();
  });
});

test("Back goes to what was open, and Escape shuts a menu before the panel", async () => {
  await draw({ seat: "pos-3" });
  await press(`org-panel-row-${areaIn(COMPANY, "areas/architecture")!.metrics[0]!.id}`);
  await press("org-panel-back");
  expect(ui.open).toEqual({ kind: "seat", id: "pos-3" });
  const escape = () => act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await press("org-panel-menu");
  await escape();
  expect([ui.menu, ui.open?.id]).toEqual([null, "pos-3"]);
  await escape();
  expect(ui.open).toBeNull();
});

test("a position is removed from its own panel", async () => {
  await draw({ seat: "pos-13" });
  expect(find("org-remove-says")?.textContent).toBe("Its note goes to the trash when you publish. Its team and 1 area will move to Product & Growth.");
  await press("org-remove-seat");
  expect(ui.model.seats.some((seat) => seat.id === "pos-13")).toBe(false);
  expect(find("org-panel")).toBeNull();
  act(() => ui.undo());
  expect(ui.model.seats.some((seat) => seat.id === "pos-13")).toBe(true);
});

test.each([["the top position", "pos-1", true], ["a reader", "pos-13", false]])("%s is never offered it", async (_who, seat, canEdit) => {
  await draw({ seat }, canEdit);
  expect(find("org-panel-title")).not.toBeNull();
  expect(find("org-remove-seat")).toBeNull();
});
