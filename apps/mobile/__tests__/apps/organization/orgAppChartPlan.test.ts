/**
 * Where the Organization chart puts its cards, with no screen: nothing overlaps, nothing falls off the paper, a manager
 * is always over their team, and a window that can show it all at a readable size does.
 *
 * SABOTAGE: leave the fold button's room out of a row, hang a small team at the wrong height, or skip the seats already
 * met in `forestOf`, and these fail. Settle a card's lines by the numbers themselves, and the still chart's test fails.
 */
import { describe, expect, test } from "@jest/globals";
import { applyEdits } from "../../../../../packages/organization/screens/app/edits";
import { areaName, areasRunBy, metricIn, type OrgModel, type OrgSeat } from "../../../../../packages/organization/screens/app/model";
import { SHOW_FIRST, type OrgShow } from "../../../../../packages/organization/screens/app/orgUi";
import { areaRows, cardTall, type CardRow, type RowsInput } from "../../../../../packages/organization/screens/app/chart/cardRows";
import { canLift, dropOf } from "../../../../../packages/organization/screens/app/chart/drops";
import { forestOf, type Branch, type ChartCard } from "../../../../../packages/organization/screens/app/chart/forest";
import { planChart, type Placed, type Plan } from "../../../../../packages/organization/screens/app/chart/plan";
import { EDGE, LEAST, SUB } from "../../../../../packages/organization/screens/app/chart/sizes";
import { fitView, keepInSight, openView, showRect, wholeView, zoomView } from "../../../../../packages/organization/screens/app/chart/view";
import { COMPANY, companyReading } from "../../../features/e2e/organization/orgAppCompany";

const NONE: ReadonlySet<string> = new Set();
/** The chart's own room beside the list and the rail, in a window 1440 and 1100 wide. */
const ROOMY = { width: 1120, height: 844 };
const TIGHT = { width: 788, height: 744 };
const textWidth = (text: string) => text.length * 6.4;

interface Asked {
  model?: OrgModel;
  team?: string;
  show?: Partial<OrgShow>;
  folded?: ReadonlySet<string>;
  rest?: ReadonlySet<string>;
  look?: "rings" | "color";
  box?: { width: number; height: number };
  reading?: RowsInput["reading"];
}
function planned({ model = COMPANY, team = "pos-1", show: more = {}, folded = NONE, rest = NONE, look = "rings", box = ROOMY, reading = companyReading }: Asked = {}): { plan: Plan; forest: Branch[] } {
  const show = { ...SHOW_FIRST, ...more };
  const everyone = team === "pos-1";
  const input: RowsInput = { show, look, nameOf: (area) => areaName(model, area, "Lumio"), reading, textWidth };
  const loose = model.areas.filter((area) => area.seat === null);
  const rows = (card: ChartCard, wide: number): CardRow[] => (card.kind === "seat" ? areaRows(areasRunBy(model, card.id), wide, input) : areaRows(loose, wide, input));
  const tallOf = (card: ChartCard, wide: number) => cardTall(rows(card, wide)) + (show.waiting && card.kind === "seat" && card.seat.holder !== null ? SUB : 0);
  const forest = forestOf({ model, team, everyone, folded, rest, foldRest: show.areas && !show.unheld });
  return { forest, plan: planChart({ forest, loose: everyone && show.areas && loose.length > 0, tallOf, look, box }) };
}

const seat = (id: string, parent: string | null): OrgSeat => ({ id, title: `Position ${id}`, holder: null, parent, order: null, path: null, etag: null, writable: true });
const company = (seats: OrgSeat[]): OrgModel => ({ seats, areas: [], root: "areas", folders: [], unread: [] });
const overlap = (a: Placed, b: Placed) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function holds({ plan, forest }: { plan: Plan; forest: readonly Branch[] }) {
  const clashes = plan.nodes.flatMap((a, i) => plan.nodes.slice(i + 1).filter((b) => overlap(a, b)).map((b) => `${a.key} over ${b.key}`));
  expect(clashes).toEqual([]);
  expect(plan.nodes.filter((node) => node.x < 0 || node.y < 0 || node.x + node.w > plan.w + 0.01 || node.y + node.h > plan.h + 0.01).map((node) => node.key)).toEqual([]);
  const at = new Map(plan.nodes.map((node) => [node.key, node]));
  expect(at.size).toBe(plan.nodes.length);
  const walk = (branch: Branch): void =>
    branch.kids.forEach((kid) => {
      if (branch.card.kind === "seat" && kid.card.kind === "seat") expect(at.get(`seat:${kid.card.id}`)!.y).toBeGreaterThanOrEqual(at.get(`seat:${branch.card.id}`)!.y + at.get(`seat:${branch.card.id}`)!.h);
      walk(kid);
    });
  forest.forEach(walk);
  // Every line stays on the paper too.
  expect(plan.lines.flat().every(([x, y]) => x >= 0 && y >= 0 && x <= plan.w + 0.01 && y <= plan.h + 0.01)).toBe(true);
}

describe("the arrangement", () => {
  test("fits the company across both windows at a readable size, with nothing on top of anything", () => {
    for (const box of [ROOMY, TIGHT])
      for (const look of ["rings", "color"] as const)
        for (const show of [{}, { every: true, waiting: true }, { areas: false }, { unheld: true }, { numbers: false }]) {
          const made = planned({ box, look, show });
          holds(made);
          expect((box.width - EDGE) / made.plan.w).toBeGreaterThanOrEqual(LEAST);
        }
  });

  test("is the same before the numbers come, once they have, and whatever they turn out to be", () => {
    const long: RowsInput["reading"] = (metric) => ({ ...companyReading(metric)!, value: "1,234,567.89" });
    for (const box of [ROOMY, TIGHT])
      for (const show of [{}, { every: true, waiting: true }]) {
        const still = planned({ box, show }).plan;
        expect(planned({ box, show, reading: () => null }).plan).toEqual(still);
        expect(planned({ box, show, reading: long }).plan).toEqual(still);
        // What a metric is called for short is read after the chart as well.
        const unnamed = { ...COMPANY, areas: COMPANY.areas.map((area) => ({ ...area, metrics: area.metrics.map((metric) => ({ ...metric, short: "" })) })) };
        expect(planned({ box, show, model: unnamed }).plan).toEqual(still);
      }
  });

  test("two areas that share a line still share it when their metrics' short names come", () => {
    const [from] = COMPANY.areas.filter((area) => area.metrics.length > 0);
    const pair = (short: string) => ["QA", "Web"].map((name) => ({ ...from!, id: name, name, metrics: [{ ...from!.metrics[0]!, short, target: "at least 9" }] }));
    const lines = (short: string) => areaRows(pair(short), 238, { show: SHOW_FIRST, look: "rings", nameOf: (area) => area.name, reading: () => null, textWidth }).length;
    expect(lines("Open bugs in the app")).toBe(lines(""));
    expect(lines("Up")).toBe(lines(""));
  });

  test("what a number is called gives way before the area's own name does, however narrow its digits are measured", () => {
    const [from] = COMPANY.areas.filter((area) => area.metrics.length > 0);
    const area = { ...from!, name: "Garden", metrics: [{ ...from!.metrics[0]!, short: "Visits", target: "at least 111" }] };
    // A 1 is measured at half the width it is drawn at.
    const narrow = (text: string) => [...text].reduce((sum, each) => sum + (each === "1" ? 4 : 8), 0);
    const short = (wide: number) => {
      const [row] = areaRows([area], wide, { show: SHOW_FIRST, look: "rings", nameOf: () => "Garden", reading: (metric) => ({ ...companyReading(metric)!, value: "111" }), textWidth: narrow });
      return row!.kind === "areas" && row!.pills[0]!.short;
    };
    // Drawn, it needs 36 for its ring and sides, 48 its name, 18 the dot, 56 the number, 58 what it is called, and the card's 16.
    expect(short(232)).toBe(true);
    expect(short(228)).toBe(false);
  });

  test("shows the whole company at once in a laptop's window", () => {
    const { plan } = planned();
    expect(fitView(plan, ROOMY).k).toBeGreaterThan(0.95);
  });

  test("one position, one team, and a hundred and fifty positions quickly", () => {
    const alone = planned({ model: company([seat("pos-1", null)]) });
    holds(alone);
    expect(alone.plan.nodes).toHaveLength(1);
    holds(planned({ team: "pos-3" }));
    const many = company(Array.from({ length: 150 }, (_, i) => seat(`pos-${i + 1}`, i === 0 ? null : `pos-${Math.floor((i - 1) / 4) + 1}`)));
    planned({ model: many, show: { unheld: true } });
    const from = performance.now();
    const big = planned({ model: many, show: { unheld: true } });
    const took = performance.now() - from;
    expect(took).toBeLessThan(400);
    holds(big);
    expect(big.plan.nodes).toHaveLength(150);
  });

  test("nobody is lost: a second top, and a ring of positions that report to each other", () => {
    const made = planned({ model: company([seat("pos-1", null), seat("a", "pos-1"), seat("b", null), seat("c", "b"), seat("d", null), seat("x", "y"), seat("y", "x")]), show: { unheld: true } });
    holds(made);
    expect(made.plan.nodes.map((node) => node.key).sort()).toEqual(["a", "b", "c", "d", "pos-1", "x", "y"].map((id) => `seat:${id}`));
  });
});

describe("who is drawn", () => {
  const kids = (forest: readonly Branch[], id: string) => {
    const find = (branches: readonly Branch[]): Branch | undefined => branches.map((branch) => (branch.card.kind === "seat" && branch.card.id === id ? branch : find(branch.kids))).find(Boolean);
    return find(forest)!.kids.map(({ card }) => (card.kind === "rest" ? `${card.seats.length} others${card.open ? ", open" : ""}` : card.kind === "seat" ? card.id : card.kind));
  };
  test("positions with no area share a line until it is opened, or everybody is asked for", () => {
    expect(kids(planned().forest, "pos-3")).toEqual(["pos-19", "pos-5", "pos-6", "pos-16", "6 others"]);
    expect(kids(planned({ rest: new Set(["pos-3"]) }).forest, "pos-3")).toHaveLength(11);
    expect(kids(planned({ show: { unheld: true } }).forest, "pos-3")).toHaveLength(10);
    expect(kids(planned({ show: { areas: false } }).forest, "pos-3")).toHaveLength(10);
  });
  test("a folded team is put away, but never the one being looked at", () => {
    const folded = new Set(["pos-3"]);
    expect(kids(planned({ folded }).forest, "pos-3")).toEqual([]);
    expect(kids(planned({ folded, team: "pos-3" }).forest, "pos-3")).toHaveLength(5);
  });
  test("areas nobody runs have a card of their own, only for the whole company", () => {
    expect(planned().plan.nodes.some((node) => node.key === "loose")).toBe(true);
    expect(planned({ team: "pos-3" }).plan.nodes.some((node) => node.key === "loose")).toBe(false);
  });
});

describe("the view", () => {
  const plan = { w: 1000, h: 600 };
  const box = { width: 1024, height: 684 };
  test("fits it all, and never smaller than can be read unless asked", () => {
    expect(fitView(plan, box).k).toBe(1);
    expect(fitView({ w: 5000, h: 600 }, box).k).toBe(LEAST);
    expect(fitView({ w: 2000, h: 600 }, box, 0.4).k).toBe(0.5);
  });
  test("zooms round the pointer", () => {
    const to = zoomView({ x: 10, y: 20, k: 1 }, 1.5, 110, 220);
    expect([(110 - to.x) / to.k, (220 - to.y) / to.k]).toEqual([100, 200]);
  });
  test("moves for a card out of sight, by no more than it needs, and not at all for one in sight", () => {
    const view = { x: 0, y: 0, k: 1 };
    expect(showRect(view, { x: 0, y: 0, w: 200, h: 100 }, box)).toBe(view);
    expect(showRect(view, { x: 900, y: 0, w: 200, h: 100 }, box)).toMatchObject({ x: 1000 - 1100 });
    expect(showRect(view, { x: 100, y: -50, w: 200, h: 100 }, box)).toMatchObject({ x: 0, y: 74 });
  });
  test("can't be pushed out of the window", () => {
    const lost = keepInSight({ x: 9000, y: -9000, k: 1 }, plan, box);
    expect(lost.x).toBeLessThan(box.width);
    expect(lost.y + plan.h).toBeGreaterThan(0);
  });
  describe("on a phone", () => {
    const phone = { width: 390, height: 740, foot: 168 };
    const top = { x: 900, y: 0, w: 199, h: 72 };
    test("begins on the top position, in the middle, large enough to read", () => {
      const view = openView({ w: 2000, h: 900 }, top, phone);
      expect(view.k).toBeGreaterThan(LEAST);
      expect(view.x + (top.x + top.w / 2) * view.k).toBeCloseTo(phone.width / 2);
      expect(view.y).toBeGreaterThan(0);
      expect(view.y + top.h * view.k).toBeLessThan(phone.height / 3);
    });
    test("begins on all of a team small enough to read whole", () => {
      const small = { w: 420, h: 300 };
      const view = openView(small, { x: 110, y: 0, w: 199, h: 72 }, phone);
      expect(view.x).toBeGreaterThan(0);
      expect(view.x + small.w * view.k).toBeLessThan(phone.width);
    });
    test("Fit it all shows all of it, over the key and the bar, as far out as a pinch goes", () => {
      const view = wholeView({ w: 1500, h: 900 }, phone);
      expect(view.x).toBeGreaterThan(0);
      expect(view.x + 1500 * view.k).toBeLessThan(phone.width);
      expect(view.y + 900 * view.k).toBeLessThan(phone.height - phone.foot);
      expect(wholeView({ w: 9000, h: 900 }, phone).k).toBe(0.2);
    });
    test("can't be pushed under the bar, and a card brought into sight stands over it", () => {
      expect(keepInSight({ x: 0, y: 9000, k: 1 }, plan, phone).y).toBeLessThan(phone.height - phone.foot);
      const to = showRect({ x: 0, y: 0, k: 1 }, { x: 40, y: 800, w: 199, h: 72 }, phone);
      expect(to.y + 872).toBeLessThanOrEqual(phone.height - phone.foot);
    });
  });
});

describe("carrying things", () => {
  const drop = (kind: "seat" | "area" | "metric", id: string, onto: string) => dropOf(COMPANY, { kind, id }, onto, "Lumio");
  test("a card goes to a new manager, never to its own team or where it already is", () => {
    expect(drop("seat", "pos-13", "pos-11")).toEqual({ edit: { kind: "seat.set", id: "pos-13", parent: "pos-11" }, said: "Growth lead now reports to CFO." });
    for (const onto of ["pos-13", "pos-7", "pos-18"]) expect(drop("seat", "pos-13", onto)).toBeNull();
    expect(canLift(COMPANY, { kind: "seat", id: "pos-1" }, "Lumio")).toBe(false);
    expect(canLift({ ...COMPANY, seats: COMPANY.seats.map((each) => ({ ...each, writable: false })) }, { kind: "seat", id: "pos-13" }, "Lumio")).toBe(false);
  });
  test("an area goes to whoever should run it, a metric to another area", () => {
    expect(drop("area", "areas/support", "pos-8")?.said).toBe("Support is now run by Evaluations lead.");
    expect(drop("area", "areas/growth", "pos-18")).toBeNull();
    const metric = "areas/finance#Cost per active person";
    const made = drop("metric", metric, "areas/growth")!;
    expect(metricIn(applyEdits(COMPANY, [made.edit]), metric)?.area.id).toBe("areas/growth");
    expect(drop("metric", metric, "areas/finance")).toBeNull();
  });
});
