/**
 * A finger has no hover, so nothing on a phone may be cut where hovering is the only way to read the rest
 * (UI guide, 7-patterns-and-states), and the keyboard stays in the metric's form it just opened (section 11).
 *
 * SABOTAGE: take `whole` off the move rows in `menuActs.ts`, or `autoFocus` off the name in `SetupPanel.tsx`.
 */
import { expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { menuActs } from "../features/console/orgApp/panel/menuActs";
import { planColumn, DESK } from "../features/console/orgApp/office/floorPlan";
import { COMPANY } from "../features/e2e/orgAppCompany";

const source = (path: string) => readFileSync(join(__dirname, "..", "features", path), "utf8");

test("the rows that name a neighbour wrap on touch, and only those", () => {
  const acts = menuActs(COMPANY, { kind: "seat", id: "pos-3" });
  expect(acts.filter((act) => act.whole).map((act) => act.id)).toEqual(["before", "after"]);
  expect(source("design/components/MenuRow.tsx")).toContain("numberOfLines={touch && whole ? 2 : 1}");
});

test("a phone's desk has room for a title's second line", () => {
  const room = { key: "cto", name: "CTO", lead: null, waiting: 0, rest: false, desks: [] };
  expect(planColumn([room], 390).desk.height).toBeGreaterThan(DESK.height);
});

test("the metric's form takes the keyboard, and gives it back to the button that opened it", () => {
  const setup = source("console/orgApp/panel/SetupPanel.tsx");
  expect(setup).toContain('label="Name" autoFocus={!ui.compact}');
  expect(setup).toContain('[data-testid="org-setup-open"]');
});
