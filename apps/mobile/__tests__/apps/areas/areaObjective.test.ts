/**
 * THE AREAS CHART LEADS WITH ITS OBJECTIVE.
 *
 * Dev2, 2026-11-29, on a customer's objective-led area chart spec: the top box
 * shows the objective's number with a progress bar; the area cards stay as
 * they were; how an area helps the objective ("drives", "protects") is an
 * optional detail in the side panel; a target nobody has agreed yet is drawn
 * grey with no verdict. Nothing is ever summed from sub-areas.
 */

import { describe, expect, test } from "@jest/globals";
import { headlineOf } from "../../../features/console/files/folderPage/areas/headline";
import { CONTRIBUTIONS } from "../../../features/console/files/folderPage/areaSeat";
import { metricLine, parseMetric } from "../../../features/console/files/data/metricLines";
import { contributionOf, isArea, seatChanges, seatOf } from "../../../features/console/files/folderPage/areas/seat";
import { progressOf } from "../../../features/console/files/data/verdict";
import type { ListNote } from "../../../features/console/files/listBlock/model";

const NOW = Date.UTC(2026, 10, 29, 12);
const note = (path: string, properties: Record<string, string | readonly string[]> = {}): ListNote => ({ path, properties, updatedAt: 1_000 });

describe("the objective's progress bar", () => {
  test("a goal to reach fills by the share reached, never past full", () => {
    expect(progressOf("12 customers", "100", NOW)).toBeCloseTo(0.12);
    expect(progressOf("12", "at least 100 by Dec 31", NOW)).toBeCloseTo(0.12);
    expect(progressOf("150", "100", NOW)).toBe(1);
    expect(progressOf("0", "100", NOW)).toBe(0);
  });

  test("a limit, a missing number or a missing target has no bar", () => {
    expect(progressOf("4", "at most 2", NOW)).toBeNull();
    expect(progressOf("4", "0", NOW)).toBeNull();
    expect(progressOf("4", "under $500", NOW)).toBeNull();
    expect(progressOf(null, "100", NOW)).toBeNull();
    expect(progressOf("12", null, NOW)).toBeNull();
    expect(progressOf("lots", "100", NOW)).toBeNull();
  });
});

describe("a proposed target", () => {
  test("is read from the metric line and written back the same way", () => {
    const metric = parseMetric("Weekly engagements · proposed target 200");
    expect(metric).toEqual({ name: "Weekly engagements", target: "200", proposed: true });
    expect(metricLine(metric)).toBe("Weekly engagements · proposed target 200");
    expect(parseMetric("Weekly engagements, proposed target 200").proposed).toBe(true);
  });

  test("an agreed target is unchanged", () => {
    expect(parseMetric("Failed deploys · target at most 2")).toEqual({ name: "Failed deploys", target: "at most 2" });
    expect(metricLine({ name: "Failed deploys", target: "at most 2" })).toBe("Failed deploys · target at most 2");
  });

  test("gets no verdict, so it is drawn grey, while its goal is still shown", () => {
    const seat = seatOf("areas/marketing", "areas", [note("areas/marketing/about.md", { owner: "@maya", metrics: ["Weekly engagements · proposed target 200"] })]);
    const headline = headlineOf(seat, { value: "146", date: "2026-11-28", series: [120, 146] }, NOW);
    expect(headline?.proposed).toBe(true);
    expect(headline?.verdict).toBeNull();
    expect(headline?.state).toBe("unknown");
    expect(headline?.goal).toBe("of 200");
  });

  test("the same reading against the agreed target gets its verdict", () => {
    const seat = seatOf("areas/marketing", "areas", [note("areas/marketing/about.md", { owner: "@maya", metrics: ["Weekly engagements · target 200"] })]);
    const headline = headlineOf(seat, { value: "146", date: "2026-11-28", series: [120, 146] }, NOW);
    expect(headline?.proposed).toBe(false);
    expect(headline?.verdict?.kind).toBe("under");
  });
});

describe("how an area helps the objective", () => {
  test("is one of five words, read in any case, and nothing else", () => {
    expect(CONTRIBUTIONS.map((c) => c.word)).toEqual(["adds up", "converts", "drives", "protects", "comes first"]);
    expect(contributionOf("Drives")).toBe("drives");
    expect(contributionOf("comes first")).toBe("comes first");
    expect(contributionOf("revenue")).toBeNull();
    expect(contributionOf(undefined)).toBeNull();
  });

  test("is read from the area's about.md", () => {
    const seat = seatOf("areas/ops", "areas", [note("areas/ops/about.md", { owner: "@lola", contributes: "protects" })]);
    expect(seat.contributes).toBe("protects");
    expect(seatOf("areas/ops", "areas", [note("areas/ops/about.md", { owner: "@lola" })]).contributes).toBeNull();
  });

  test("a seat edit leaves it alone unless it names it, and can clear it", () => {
    const base = { owner: "@lola", delegate: null, modes: [], metrics: [], approvals: [] };
    expect(seatChanges(base).some(([key]) => key === "contributes")).toBe(false);
    expect(seatChanges({ ...base, contributes: "drives" })).toContainEqual(["contributes", "drives"]);
    expect(seatChanges({ ...base, contributes: null })).toContainEqual(["contributes", null]);
  });

  test("alone, it does not make a deeper folder an area", () => {
    const notes = [note("areas/ops/about.md", { owner: "@lola" }), note("areas/ops/stock/about.md", { contributes: "protects" })];
    expect(isArea("areas/ops/stock", "areas", notes)).toBe(false);
  });
});
