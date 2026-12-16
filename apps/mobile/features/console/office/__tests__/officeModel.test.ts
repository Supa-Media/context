import { describe, expect, test } from "@jest/globals";
import { bottleneck, loadWords, mostLoaded, rateWords, recentMail, planOffice, zoneFor, ZONES, type OrgLivePosition, type OrgLiveSnapshot } from "../officeModel";
import { iso, mailArc, placeTags, VIEW_H, VIEW_W } from "../officeGeometry";

const NOW = 1_800_000_000_000;
const MIN = 60_000;

function seat(id: string, over: Partial<OrgLivePosition> = {}): OrgLivePosition {
  return {
    id,
    title: `Seat ${id}`,
    areas: ["engineering"],
    parent: "pos-1",
    holder: { handle: `@${id}`, kind: "bot", status: "online" },
    obligations: { open: 0, working: 0, waiting: 0, overdue: 0 },
    ...over,
  };
}

const snap = (positions: OrgLivePosition[], mail: OrgLiveSnapshot["mail"] = []): OrgLiveSnapshot => ({ at: NOW, positions, mail });
const inside = (zone: keyof typeof ZONES, [i, j]: readonly [number, number]) => {
  const [i0, j0, i1, j1] = ZONES[zone];
  return i >= i0 && i < i1 && j >= j0 && j < j1;
};

describe("where each holder is drawn", () => {
  test("an online bot and a person sit at their desks", () => {
    const plan = planOffice(snap([seat("pos-2"), seat("pos-3", { holder: { handle: "@lin", kind: "human" } })]));
    for (const desk of plan.desks) {
      expect(desk.presence).toBe("desk");
      expect(desk.figure).not.toBeNull();
      expect(desk.tone).toBe("plain");
    }
    expect(plan.desks[1].tag).toBe("lin");
  });

  test("idle and paused bots take a break in the break room, and their desks stay empty", () => {
    const plan = planOffice(
      snap([seat("pos-2", { holder: { handle: "@a", kind: "bot", status: "idle" } }), seat("pos-3", { holder: { handle: "@b", kind: "bot", status: "paused" } })]),
    );
    for (const desk of plan.desks) {
      expect(desk.presence).toBe("break");
      expect(inside("brk", desk.figure!)).toBe(true);
    }
    expect(plan.desks[0].figure).not.toEqual(plan.desks[1].figure);
    expect(plan.desks[1].tag).toBe("b, paused");
    expect(plan.desks[1].tone).toBe("paused");
  });

  test("an offline bot stays at a dark desk with its tag marked offline", () => {
    const [desk] = planOffice(snap([seat("pos-2", { holder: { handle: "@ledger", kind: "bot", status: "offline" } })])).desks;
    expect(desk.presence).toBe("offline");
    expect(desk.figure).not.toBeNull();
    expect(desk.tag).toBe("ledger, offline");
    expect(desk.tone).toBe("offline");
  });

  test("a vacant seat and a bot never started are empty desks in plain words", () => {
    const plan = planOffice(snap([seat("pos-2", { holder: null, title: "DevOps" }), seat("pos-3", { holder: { handle: "@x", kind: "bot", status: "never" } })]));
    expect(plan.desks.map((d) => [d.presence, d.figure, d.tag, d.tone])).toEqual([
      ["empty", null, "DevOps, vacant", "quiet"],
      ["empty", null, "x, not started", "quiet"],
    ]);
  });

  test("a seat without a title on the chart is named by its id", () => {
    const [desk] = planOffice(snap([seat("pos-12", { title: null, holder: null })])).desks;
    expect(desk.tag).toBe("pos-12, vacant");
    expect(desk.label).toContain("pos-12: vacant");
  });
});

describe("which floor a position works on", () => {
  test.each([
    [["engineering"], "eng"],
    [["devops"], "eng"],
    [["product"], "product"],
    [["growth"], "product"],
    [["operations"], "ops"],
    [["finance"], "ops"],
    [["company"], "exec"],
    [[], "exec"],
  ])("%j goes to %s", (areas, zone) => {
    expect(zoneFor({ areas: areas as string[], parent: "pos-1" })).toBe(zone);
  });

  test("the top of the chart sits in the exec suite whatever its area says", () => {
    expect(zoneFor({ areas: ["unknown thing"], parent: null })).toBe("exec");
  });

  test("every desk lands inside its own floor, in chart order", () => {
    const positions = Array.from({ length: 10 }, (_, k) => seat(`pos-${10 - k}`));
    const plan = planOffice(snap(positions));
    expect(plan.desks.map((d) => d.position.id)).toEqual(Array.from({ length: 10 }, (_, k) => `pos-${k + 1}`));
    for (const desk of plan.desks) expect(inside(desk.zone, desk.at)).toBe(true);
    const spots = new Set(plan.desks.map((d) => d.at.join(",")));
    expect(spots.size).toBe(plan.desks.length);
  });

  test("seats that do not fit on a floor are listed as overflow, never dropped", () => {
    const positions = Array.from({ length: 15 }, (_, k) => seat(`pos-${k + 1}`));
    const plan = planOffice(snap(positions));
    expect(plan.desks.length + plan.overflow.length).toBe(15);
    expect(plan.overflow.map((p) => p.id)).toEqual(["pos-13", "pos-14", "pos-15"]);
  });
});

describe("mail in the air", () => {
  test("flies only the last hour's mail between two desks on the floor, newest first, capped", () => {
    const positions = [seat("pos-1"), seat("pos-2"), seat("pos-3")];
    const mail = [
      { from: "pos-1", to: "pos-2", at: NOW - 5 * MIN },
      { from: "pos-2", to: "pos-3", at: NOW - 2 * MIN },
      { from: "pos-1", to: "pos-3", at: NOW - 61 * MIN },
      { from: null, to: "pos-3", at: NOW - MIN },
      { from: "pos-1", to: "pos-99", at: NOW - MIN },
      { from: "pos-2", to: "pos-2", at: NOW - MIN },
    ];
    const plan = planOffice(snap(positions, mail));
    expect(plan.mail.map((m) => m.key)).toEqual([`pos-2>pos-3@${NOW - 2 * MIN}`, `pos-1>pos-2@${NOW - 5 * MIN}`]);
    const many = Array.from({ length: 20 }, (_, k) => ({ from: "pos-1", to: "pos-2", at: NOW - k * MIN }));
    expect(planOffice(snap(positions, many)).mail).toHaveLength(8);
  });

  test("an envelope rides above both desks, inside the drawing", () => {
    const arc = mailArc([1, 7], [16, 12]);
    const a = iso(1, 7, 24);
    const b = iso(16, 12, 24);
    expect(arc.mid[1]).toBeLessThan((a[1] + b[1]) / 2 - 20);
    expect(arc.mid[0]).toBeGreaterThan(0);
    expect(arc.mid[0]).toBeLessThan(VIEW_W);
  });
});

describe("load", () => {
  test("words for a meter", () => {
    expect(loadWords({ open: 5, working: 2, waiting: 3, overdue: 0 })).toBe("2 working, 3 waiting");
    expect(loadWords({ open: 0, working: 0, waiting: 0, overdue: 0 })).toBe("Nothing owed");
  });

  test("the most loaded list puts the busiest first, more waiting first on a tie, and leaves out who owes nothing", () => {
    const owe = (working: number, waiting: number) => ({ open: working + waiting, working, waiting, overdue: 0 });
    const list = mostLoaded(snap([seat("pos-1", { obligations: owe(1, 1) }), seat("pos-2", { obligations: owe(0, 5) }), seat("pos-3"), seat("pos-4", { obligations: owe(3, 2) }), seat("pos-5", { obligations: owe(4, 3) })]));
    expect(list.map((p) => p.id)).toEqual(["pos-5", "pos-2", "pos-4", "pos-1"]);
  });

  test("a screen reader hears who holds the desk, where they are and their load", () => {
    const [desk] = planOffice(snap([seat("pos-4", { title: "Product manager", holder: { handle: "@quill", kind: "bot", status: "paused" }, obligations: { open: 3, working: 0, waiting: 3, overdue: 0 } })])).desks;
    expect(desk.label).toBe("Product manager: quill, paused, in the break room. 0 working, 3 waiting.");
  });
});

test("the whole floor fits the drawing's box", () => {
  for (const [i, j] of [[0, 0], [18, 0], [0, 14], [18, 14]] as const) {
    const [x, y] = iso(i, j);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThanOrEqual(VIEW_W);
    expect(y).toBeLessThanOrEqual(VIEW_H);
  }
  expect(iso(0, 0, 80)[1]).toBeGreaterThanOrEqual(0);
});

describe("the bottleneck", () => {
  const owe = (working: number, waiting: number, closed7d?: number) => ({ open: working + waiting, working, waiting, overdue: 0, ...(closed7d === undefined ? {} : { closed7d }) });

  test("is the held seat with the most waiting, working breaking a tie, never a vacant one", () => {
    const found = bottleneck(
      snap([
        seat("pos-1", { obligations: owe(0, 4) }),
        seat("pos-2", { obligations: owe(2, 4, 84) }),
        seat("pos-3", { holder: null, obligations: owe(0, 9) }),
      ]),
    );
    expect(found?.position.id).toBe("pos-2");
    expect(found?.waiting).toBe(4);
    expect(found?.perHour).toBeCloseTo(0.5);
  });

  test("is nobody when nothing waits", () => {
    expect(bottleneck(snap([seat("pos-1", { obligations: owe(3, 0) })]))).toBeNull();
  });

  test("says its rate in words, and says so when the read does not carry one", () => {
    expect(rateWords(null)).toBe("Done per hour not known yet");
    expect(rateWords(0)).toBe("None done this week");
    expect(rateWords(0.05)).toBe("Under 0.1 done an hour this week");
    expect(rateWords(1.25)).toBe("About 1.3 done an hour this week");
  });
});

describe("name tags never cover one another", () => {
  const boxes = (tags: { key: string; x: number; w: number; h: number }[], tops: Map<string, number>) =>
    tags.map((t) => ({ l: t.x - t.w / 2, r: t.x + t.w / 2, t: tops.get(t.key)!, b: tops.get(t.key)! + t.h }));
  const overlaps = (list: ReturnType<typeof boxes>) =>
    list.some((a, i) => list.some((b, j) => i < j && a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t));

  test("a tag that would cover another slides below it and keeps its x", () => {
    const tags = [
      { key: "a", x: 100, y: 100, w: 80, h: 27 },
      { key: "b", x: 130, y: 110, w: 80, h: 27 },
      { key: "c", x: 400, y: 105, w: 80, h: 27 },
    ];
    const tops = placeTags(tags);
    expect(tops.get("a")).toBe(100);
    expect(tops.get("b")).toBe(129);
    expect(tops.get("c")).toBe(105);
    expect(overlaps(boxes(tags, tops))).toBe(false);
  });

  test("a crowded floor of twelve stacked tags comes out with no overlap", () => {
    const tags = Array.from({ length: 12 }, (_, k) => ({ key: `k${k}`, x: 200 + (k % 3) * 30, y: 100 + k * 3, w: 90, h: 27 }));
    expect(overlaps(boxes(tags, placeTags(tags)))).toBe(false);
  });
});

test("the office feed names who mailed whom, newest first, in plain time words", () => {
  const positions = [seat("pos-1", { holder: { handle: "@ada", kind: "human" } }), seat("pos-2", { holder: null, title: "DevOps" })];
  const lines = recentMail(snap(positions, [
    { from: "pos-1", to: "pos-2", at: NOW - 30 * 1000 },
    { from: null, to: "pos-1", at: NOW - 3 * 60 * MIN },
    { from: "pos-2", to: "pos-1", at: NOW - 4 * MIN },
  ]));
  expect(lines.map((l) => `${l.words} · ${l.ago}`)).toEqual(["ada to DevOps · Just now", "DevOps to ada · 4 min ago", "Someone outside to ada · 3 h ago"]);
});
