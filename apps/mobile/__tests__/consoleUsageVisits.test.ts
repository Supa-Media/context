/**
 * @jest-environment jsdom
 */
/** The Usage page's sections on visits: what each says, what it admits it does not know, and the graph's points. */
import { beforeEach, describe, expect, test } from "@jest/globals";
import type { UsageAudience } from "@context/convex/functions/lib/adminFns/usageAnalyticsShape";
import { axis, drawGraphs, graph } from "../features/admin/console/graph";
import { renderUsage } from "../features/admin/console/pages/Usage.web";
import { hostedSection, visitSections } from "../features/admin/console/pages/visits";
import { recordedSince, sourceRows, visitTimes } from "../features/admin/console/pages/visitsData";
import { S } from "../features/admin/console/state";

const NOW = Date.UTC(2026, 11, 22, 17, 20); // Tuesday 12:20 PM in New York
const DAY = 86_400_000;

function audience(over: Partial<UsageAudience> = {}, cells: [number, number, number][] = [[6, 21, 8], [0, 9, 3]]): UsageAudience {
  const hours = Array.from({ length: 168 }, () => 0);
  for (const [day, hour, visits] of cells) hours[day * 24 + hour] = visits;
  const site = (name: string) => ({
    site: name,
    people: { visits: 1234, unique: 9 },
    signedIn: { visits: 4, unique: 2 },
    unclear: { visits: 3, unique: 3 },
    bots: 5,
    hours,
    sources: [{ source: "other", visits: 9 }, { source: "direct", visits: 2 }, { source: "google", visits: 9 }],
  });
  return { from: Date.UTC(2026, 10, 23), until: NOW, since: NOW - 90 * DAY, sites: ["both", "context.lc", "tex.lc"].map(site), ...over };
}

beforeEach(() => {
  S.d = "30";
  S.f.site = "both";
});

describe("when people visit", () => {
  test("the hour and weekday that stand out are named", () => {
    const html = visitSections(audience(), null);
    expect(html).toContain("Busiest around <b>9 PM</b> and on <b>Sundays</b>.");
    expect(html).toContain("By hour, all 30 days");
    expect(html).toContain("Average by weekday");
  });

  test("a tie, or a handful of visits, names nothing", () => {
    const tie = audience({}, [[6, 21, 8], [0, 9, 8]]);
    expect(visitTimes(tie, tie.sites[0], "30")?.busiest.hour).toBeNull();
    const few = audience({}, [[6, 21, 4]]);
    expect(visitTimes(few, few.sites[0], "30")?.busiest).toEqual({ hour: null, day: null });
    expect(visitSections(few, null)).not.toContain("Busiest");
  });

  test("a weekday's average divides by how many of it the window held", () => {
    const a = audience();
    const days = visitTimes(a, a.sites[0], "30")!.days!;
    // Five Sundays, the first of which began on Sunday evening in New York.
    expect(days.points[6].value).toBeCloseTo(8 / (4 + 5 / 24), 5);
    expect(days.points[6].tip).toBe("Sunday · 1.9 visits on average");
  });

  test("seven days show counts, and one day no weekdays", () => {
    const a = audience();
    expect(visitTimes(a, a.sites[0], "7")?.days?.points[6].tip).toBe("Sunday · 8 visits");
    expect(visitTimes(a, a.sites[0], "7")?.busiest.day).toBe("Sunday");
    expect(visitTimes(a, a.sites[0], "1")?.days).toBeNull();
  });

  test("24 hours start yesterday at the next hour and end in this one", () => {
    // Monday 1 PM to Tuesday 12 PM.
    const a = audience({ from: Date.UTC(2026, 11, 21, 18) }, [[0, 13, 1], [1, 12, 6]]);
    const { hours } = visitTimes(a, a.sites[0], "1")!;
    expect(hours.points).toHaveLength(24);
    expect(hours.start).toBe("Yesterday 1 PM");
    expect(hours.points[0].tip).toBe("Yesterday 1 PM · 1 visit");
    expect(hours.points[11].tip).toBe("Today 12 AM · No visits");
    expect(hours.points[23].tip).toBe("Today 12 PM · 6 visits");
  });

  test("nobody is said in words, not drawn as a flat line", () => {
    const html = visitSections(audience({}, []), null);
    expect(html).toContain("No visits in these 30 days.");
    expect(html).not.toContain('class="graph"');
  });
});

describe("sources and who", () => {
  test("most first, with the ones we cannot name last", () => {
    expect(sourceRows(audience().sites[0]).map((r) => [r.label, r.visits, r.pct])).toEqual([["Google", 9, 45], ["Direct or unknown", 2, 10], ["Other", 9, 45]]);
  });

  test("each kind of visit, and no unique count for bots", () => {
    const html = visitSections(audience(), null);
    expect(html).toContain('<td class="r">1,234</td><td class="r">9</td>');
    expect(html).toContain('<td class="r">5</td><td class="r">—</td>');
    expect(html).not.toContain("not recorded");
  });

  test("a window older than the recording says so, and stops once it is not", () => {
    const partial = audience({ since: Date.UTC(2026, 11, 22, 3) });
    expect(recordedSince(partial)).toBe("Dec 21");
    const html = visitSections(partial, null);
    expect(html).toContain("likely people, since Dec 21");
    expect(html).toContain("Before Dec 21, scrolls and known bots were not recorded");
    expect(html).toContain("Before Dec 21, scrolls were not recorded, so some visits are missing here.");
    expect(recordedSince(audience())).toBeNull();
    const none = visitSections(audience({ since: null }), null);
    expect(none).toContain("Scrolls are not recorded yet, so some visits are missing here.");
    expect(none).toContain("Scrolls and known bots are not recorded yet");
  });

  test("the switch picks the site", () => {
    const a = audience();
    a.sites[2] = { ...a.sites[2], bots: 777 };
    expect(visitSections(a, null)).not.toContain("777");
    S.f.site = "tex";
    expect(visitSections(a, null)).toContain("777");
  });

  test("a count that failed is said, not shown as zero", () => {
    expect(visitSections(null, null).match(/PostHog could not count these visits/g)).toHaveLength(3);
    expect(visitSections(undefined, null).match(/PostHog could not count these visits/g)).toHaveLength(3);
  });
});

describe("the graph", () => {
  function drawn(width = 600) {
    document.body.innerHTML = graph("g", "Visits", [["a", 1], ["b", 4], ["c", 2]].map(([label, value]) => ({ label: String(label), value: Number(value), tip: `${label} <i>${value}</i>` })), { peak: 1 });
    const el = document.querySelector<HTMLElement>("#g")!;
    Object.defineProperty(el, "clientWidth", { configurable: true, value: width });
    drawGraphs(document);
    return el;
  }
  const press = (el: HTMLElement, key: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

  test("the axis is whole numbers in at most four steps", () => {
    expect(axis(0)).toEqual({ step: 1, top: 1 });
    expect(axis(4)).toEqual({ step: 1, top: 4 });
    expect(axis(25)).toEqual({ step: 10, top: 30 });
    expect(axis(4100)).toEqual({ step: 2000, top: 6000 });
  });

  test("a folded graph waits, and an unchanged one is left as it is", () => {
    expect(drawn(0).innerHTML).toBe("");
    const el = drawn();
    const svg = el.querySelector("svg");
    drawGraphs(document);
    expect(el.querySelector("svg")).toBe(svg);
  });

  test("the arrow keys read each point as text, stop at the ends, and Escape or leaving closes it", () => {
    const el = drawn();
    const tip = el.querySelector<HTMLElement>(".tip")!;
    expect(tip.hidden).toBe(true);
    press(el, "ArrowRight");
    expect(tip.textContent).toBe("a <i>1</i>");
    expect(tip.querySelector("i")).toBeNull();
    for (let i = 0; i < 5; i++) press(el, "ArrowRight");
    expect(tip.textContent).toBe("c <i>2</i>");
    press(el, "Escape");
    expect(tip.hidden).toBe(true);
    press(el, "ArrowLeft");
    expect(tip.hidden).toBe(false);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(tip.hidden).toBe(true);
  });
});

describe("hosted sites", () => {
  test("lists each site's visits and top page, escaped, and tells none from unknown", () => {
    S.d = "30";
    const html = hostedSection({ hosted: [{ site: "atlas", visits: 1240, topPage: "/<b>about" }] });
    expect(html).toContain("@atlas");
    expect(html).toContain("1,240");
    expect(html).toContain("/&lt;b&gt;about");
    expect(hostedSection({ hosted: [] })).toContain("No visits to hosted sites");
    expect(hostedSection({ hosted: null })).toContain("could not be counted");
    expect(hostedSection({})).toContain("could not be counted");
    expect(hostedSection(undefined)).not.toContain("could not be counted");
  });

  test("shows on a phone what the third column shows on a computer", () => {
    const html = hostedSection({ hosted: [{ site: "atlas", visits: 3, topPage: "/about" }] });
    expect(html).toMatch(/<div class="sub ponly">Most opened: \/about<\/div>/);
    expect(html).toMatch(/<td class="wrap hp"[^>]*>\/about<\/td>/);
  });

  test("says it is only the most visited when the list is full", () => {
    const sites = (n: number) => Array.from({ length: n }, (_, i) => ({ site: `s${i}`, visits: 1, topPage: "/" }));
    expect(hostedSection({ hosted: sites(3) })).not.toContain("most visited");
    expect(hostedSection({ hosted: sites(25) })).toContain("The 25 most visited.");
  });

  test("is there when PostHog is off or failing", () => {
    const hosted = [{ site: "atlas", visits: 3, topPage: "/about" }];
    for (const analytics of [{ connected: false as const, hosted }, { connected: true as const, error: "timeout", hosted }])
      expect(renderUsage({ analytics } as never)).toContain("@atlas");
  });
});
