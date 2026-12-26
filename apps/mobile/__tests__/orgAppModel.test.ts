/**
 * The Organization app's rules with no screen: what it reads out of the notes, what each change does to it, and exactly
 * what Publish writes. A wrong line here is a wrong line in somebody's notes.
 *
 * SABOTAGE: let `area.remove` trash the folder, give a seat its new holder without its `holder:` line, or order a
 * parent's folder move before its child's, and the publish tests fail.
 */
import { describe, expect, test } from "@jest/globals";
import { applyEdits, newSeatId, problemWith, shifted, type OrgEdit } from "../features/console/orgApp/edits";
import { areaIn, areasInside, areasRunBy, isBusy, loads, reports, seatIn, topSeat, under, usualLoad } from "../features/console/orgApp/model";
import { orgAddressFrom, orgHref, orgSlugFrom, ORG_HOME } from "../features/console/orgApp/orgAddress";
import { publishPlan } from "../features/console/orgApp/publishPlan";
import { along, numberWords, shortName, standingOf, waitedWords } from "../features/console/orgApp/readingWords";
import { runSteps } from "../features/console/orgApp/usePublish";
import { COMPANY, COMPANY_LIVE, companyReading } from "../features/e2e/orgAppCompany";

const after = (...edits: OrgEdit[]) => applyEdits(COMPANY, edits);
const plan = (...edits: OrgEdit[]) => publishPlan(COMPANY, after(...edits)).map(({ says: _, ...step }) => step);
const metric = (area: string, at = 0) => areaIn(COMPANY, area)!.metrics[at]!;

describe("what is read", () => {
  test("positions by who they report to, areas under the position that runs them", () => {
    expect(topSeat(COMPANY)?.id).toBe("pos-1");
    expect(under(COMPANY, "pos-1")).toHaveLength(25);
    expect(reports(COMPANY, "pos-13").map((seat) => seat.title)).toEqual(["Brand socials", "Community socials", "Discovery lead", "Founder socials"]);
    expect(areasRunBy(COMPANY, "pos-6").map((area) => area.id)).toEqual(["areas/devops", "areas/devops/quality"]);
    expect(areasInside(COMPANY, null).map((area) => area.name)).toContain("Support");
    // The whole workspace's own area is the top position's.
    expect(areaIn(COMPANY, "areas")?.seat).toBe("pos-1");
    expect(areaIn(COMPANY, "areas/support")?.seat).toBeNull();
  });

  test("one pile per holder, and busy is twice the usual", () => {
    const load = loads(COMPANY_LIVE);
    expect(load.get("pipeline")).toMatchObject({ open: 33, closed7d: 1246 });
    const usual = usualLoad(load);
    expect(usual).toBe(9);
    expect(isBusy(load.get("pipeline"), usual)).toBe(true);
    expect(isBusy(load.get("quill"), usual)).toBe(false);
  });

  test("a metric's number beside its target, short", () => {
    const words = (area: string, at = 0) => numberWords(companyReading(metric(area, at)), metric(area, at)).join("");
    expect(words("areas")).toBe("20/100");
    expect(words("areas/devops/checks")).toBe("14.1/4 h");
    expect(words("areas/finance")).toBe("$919/600");
    expect(words("areas/finance/filings")).toBe("");
    expect(shortName(metric("areas"))).toBe("Active");
    expect(standingOf(companyReading(metric("areas")))).toBe("off");
    expect(standingOf(companyReading(metric("areas/devops")))).toBe("good");
    expect(standingOf(companyReading(metric("areas/finance/filings")))).toBe("none");
    expect(along(companyReading(metric("areas")), metric("areas"))).toBeCloseTo(0.2);
    expect(along(companyReading(metric("areas/devops")), metric("areas/devops"))).toBe(1);
    expect(along(companyReading(metric("areas/devops/checks")), metric("areas/devops/checks"))).toBeCloseTo(4 / 14.1);
  });

  test("how long something has waited", () => {
    expect(waitedWords(0, 33.4 * 3_600_000)).toBe("33 hours");
    expect(waitedWords(0, 163 * 3_600_000)).toBe("7 days");
    expect(waitedWords(0, 60_000)).toBe("under an hour");
  });
});

describe("a change", () => {
  test("nobody can report to their own team, and an area can't go inside itself", () => {
    expect(problemWith(COMPANY, { kind: "seat.set", id: "pos-3", parent: "pos-6" })).not.toBeNull();
    expect(problemWith(COMPANY, { kind: "area.set", id: "areas/devops", parent: "areas/devops/checks" })).not.toBeNull();
    expect(problemWith(COMPANY, { kind: "area.set", id: "areas/devops", name: "a/b" })).not.toBeNull();
    expect(problemWith(COMPANY, { kind: "seat.remove", id: "pos-1" })).not.toBeNull();
    // A refused change changes nothing.
    expect(after({ kind: "seat.set", id: "pos-3", parent: "pos-6" })).toBe(COMPANY);
  });

  test("a position's note nobody here may write can't be changed", () => {
    const model = { ...COMPANY, seats: COMPANY.seats.map((seat) => (seat.id === "pos-10" ? { ...seat, writable: false } : seat)) };
    expect(problemWith(model, { kind: "seat.set", id: "pos-10", title: "X" })).not.toBeNull();
    // Nor the one above it removed, which would have to write it.
    expect(problemWith(model, { kind: "seat.remove", id: "pos-11" })).not.toBeNull();
  });

  test("a removed position leaves its team and its areas to whoever it reported to", () => {
    const model = after({ kind: "seat.remove", id: "pos-13" });
    expect(seatIn(model, "pos-7")?.parent).toBe("pos-18");
    expect(areaIn(model, "areas/growth/signups")?.seat).toBe("pos-18");
  });

  test("a deleted area leaves what is inside a level up, or takes it along", () => {
    const kept = after({ kind: "area.remove", id: "areas/finance", whole: false });
    expect(areaIn(kept, "areas/finance/filings")?.parent).toBeNull();
    expect(areaIn(kept, "areas")?.metrics.map((each) => each.name)).toEqual(["Active people", "Net burn this month", "Cost per active person"]);
    const whole = after({ kind: "area.remove", id: "areas/finance", whole: true });
    expect(areaIn(whole, "areas/finance/filings")).toBeNull();
  });

  test("order, main metric and new ids", () => {
    expect(shifted(reports(COMPANY, "pos-13"), "pos-7", -1)).toEqual(["pos-2", "pos-7", "pos-21", "pos-22"]);
    expect(shifted(reports(COMPANY, "pos-13"), "pos-2", -1)).toBeNull();
    expect(areaIn(after({ kind: "metric.main", id: metric("areas/devops", 1).id }), "areas/devops")!.metrics[0]!.name).toBe("Median time to live");
    expect(newSeatId(COMPANY, "Support Lead!")).toBe("support-lead");
    expect(newSeatId(after({ kind: "seat.add", id: "support-lead", title: "Support lead", parent: "pos-1", holder: null }), "Support lead")).toBe("support-lead-2");
  });
});

describe("what Publish writes", () => {
  test("nothing for nothing, and nothing for a change made and unmade", () => {
    expect(plan()).toEqual([]);
    expect(plan({ kind: "seat.set", id: "pos-6", parent: "pos-1" }, { kind: "seat.set", id: "pos-6", parent: "pos-3" })).toEqual([]);
  });

  test("one write per position note, however many edits touched it", () => {
    expect(plan({ kind: "seat.set", id: "pos-6", title: "Platform lead" }, { kind: "seat.set", id: "pos-6", parent: "pos-1" })).toEqual([
      { kind: "seat.write", path: "organization/positions/seat-6/about.md", etag: "v6", fields: { title: "Platform lead", reports_to: "pos-1" } },
    ]);
  });

  test("a person takes a seat with their handle; the last person's handle never names the next holder", () => {
    const ada = COMPANY.seats[0]!.holder!;
    expect(plan({ kind: "seat.set", id: "pos-15", holder: ada })).toMatchObject([{ fields: { actor: "acct-ada", kind: "human", holder: "@ada" } }]);
    const scout = seatIn(COMPANY, "pos-24")!.holder!;
    expect(plan({ kind: "seat.set", id: "pos-18", holder: scout })).toMatchObject([{ fields: { actor: "scout", kind: "bot", holder: null } }]);
    expect(plan({ kind: "seat.set", id: "pos-18", holder: null })).toMatchObject([{ fields: { actor: null, holder: null } }]);
  });

  test("a new position is written before what names it, and a removed one goes last", () => {
    const steps = plan(
      { kind: "seat.add", id: "support-lead", title: "Support lead", parent: "pos-1", holder: null },
      { kind: "area.set", id: "areas/support", seat: "support-lead" },
      { kind: "seat.remove", id: "pos-15" },
    );
    expect(steps).toEqual([
      { kind: "seat.create", path: "organization/positions/support-lead/about.md", fields: { id: "support-lead", kind: "bot", title: "Support lead", reports_to: "pos-1" } },
      { kind: "props", path: "areas/support/about.md", changes: [["position", "support-lead"]], create: true },
      { kind: "trash", path: "organization/positions/seat-15" },
    ]);
  });

  test("a deleted area keeps its folder and its notes", () => {
    const steps = plan({ kind: "area.remove", id: "areas/finance", whole: true });
    expect(steps.every((step) => step.kind === "props")).toBe(true);
    expect(steps).toContainEqual({ kind: "props", path: "areas/finance/about.md", changes: [["area", "false"], ["position", null]], create: true });
    // What was inside it moves up by itself: its folder stays where it is.
    expect(plan({ kind: "area.remove", id: "areas/finance", whole: false }).filter((step) => step.kind === "move")).toEqual([]);
  });

  test("an area inside a renamed one is moved first, from where it was", () => {
    const steps = plan({ kind: "area.set", id: "areas/growth", name: "Reach" }, { kind: "area.set", id: "areas/growth/discovery", name: "Search" });
    expect(steps).toEqual([
      { kind: "move", from: "areas/growth/discovery", to: "areas/growth/Search" },
      { kind: "move", from: "areas/growth", to: "areas/Reach" },
    ]);
  });

  test("an area moved into another keeps its folder's name", () => {
    expect(plan({ kind: "area.set", id: "areas/growth/brand-socials", parent: "areas/product" })).toEqual([{ kind: "move", from: "areas/growth/brand-socials", to: "areas/product/brand-socials" }]);
  });

  test("an area inside a new one waits for it", () => {
    const steps = plan(
      { kind: "area.add", id: "new:1", name: "Care", parent: null, seat: "pos-18" },
      { kind: "area.set", id: "areas/support", parent: "new:1" },
      { kind: "area.add", id: "new:2", name: "Chat", parent: "new:1", seat: "pos-13" },
    );
    expect(steps).toEqual([
      { kind: "props", path: "areas/Care/about.md", changes: [["area", "true"], ["position", "pos-18"]], create: true },
      { kind: "props", path: "areas/Care/Chat/about.md", changes: [["area", "true"], ["position", "pos-13"]], create: true },
      { kind: "move", from: "areas/support", to: "areas/Care/support" },
    ]);
  });

  test("a metric's target is its area's line, its name and short name its note's", () => {
    const first = metric("areas/devops/checks");
    expect(plan({ kind: "metric.set", id: first.id, target: "at most 6 h" })).toEqual([
      { kind: "props", path: "areas/devops/checks/about.md", changes: [["metrics", ["Hours main was red · target at most 6 h"]], ["metric", null], ["target", null]], create: true },
    ]);
    expect(plan({ kind: "metric.set", id: first.id, short: "Down" })).toEqual([{ kind: "props", path: "data/metrics/hours-main-was-red.md", changes: [["short", "Down"]], create: false }]);
    expect(plan({ kind: "metric.set", id: first.id, name: "Red hours" })).toHaveLength(2);
  });

  test("a metric moved to another area is taken from one line and added to the other", () => {
    const steps = plan({ kind: "metric.move", id: metric("areas/devops", 2).id, to: "areas/reliability" });
    expect(steps.map((step) => ("path" in step ? step.path : ""))).toEqual(expect.arrayContaining(["areas/devops/about.md", "areas/reliability/about.md"]));
    expect(steps).toHaveLength(2);
  });
});

describe("publishing", () => {
  test("stops at the first step that fails, says which, and leaves the rest", async () => {
    const steps = publishPlan(COMPANY, after({ kind: "seat.set", id: "pos-6", title: "A" }, { kind: "seat.set", id: "pos-7", title: "B" }, { kind: "seat.set", id: "pos-8", title: "C" }));
    const ran: string[] = [];
    let broken = true;
    const io = {
      run: async (step: (typeof steps)[number], over: boolean) => {
        if (step.says === "Change B" && broken) throw new Error("The note changed.");
        ran.push(`${step.says}${over ? " over" : ""}`);
      },
    };
    const first = await runSteps(steps, io, false);
    expect(first.left).toHaveLength(steps.length - ran.length);
    expect(first.said).toContain("Change B");
    broken = false;
    // Going on starts at the one that failed, and only that one may write over a change.
    expect((await runSteps(first.left, io, true)).left).toEqual([]);
    expect(ran.filter((each) => each.endsWith("over"))).toEqual(["Change B over"]);
    expect(new Set(ran).size).toBe(steps.length);
  });
});

describe("the address", () => {
  test("round trips, and drops what it can't be", () => {
    expect(orgSlugFrom("/org/lumio")).toBe("lumio");
    expect(orgSlugFrom("/mail/lumio")).toBeNull();
    expect(orgHref("lumio")).toBe("/org/lumio");
    const at = { view: "office", team: "pos-3", seat: null, area: "areas/dev ops" } as const;
    const params = Object.fromEntries(new URLSearchParams(orgHref("lumio", at).split("?")[1]));
    expect(orgAddressFrom(params)).toEqual(at);
    expect(orgAddressFrom({ view: "x", team: "../a", seat: "A B", area: "../../secret" })).toEqual(ORG_HOME);
  });
});
