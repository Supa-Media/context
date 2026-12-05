/**
 * The Areas and Bots pages read only the sheets their areas' metrics name (Dev, 2026-12-01: "some pages load super
 * slow, like the mail page, the area page, and the bots page"). Every sheet in the data folder was read for them, about
 * 7 MB in Supa's workspace, the GitHub workflow-runs sheet alone 2.3 MB, while its areas drew a handful of metrics.
 *
 * SABOTAGE: make `chosenMetrics` return every metric → "only the named metrics are worked out" fails; drop the
 * `reads.paths.has` filter in `useDataWorkspace` and `sheetsRead` stays right but the page reads all again, so the
 * check here is on `sheetsRead`: return every dataset there → "only the sheets their formulas name are read" fails.
 */

import { describe, expect, test } from "@jest/globals";
import type { ListNote } from "../features/console/files/listBlock/model";
import type { FileEntry, FolderListing } from "../features/console/files/types";
import { sourcesIn } from "../features/console/files/data/sources";
import { metricOf } from "../features/console/files/data/metrics";
import { chosenMetrics, sheetsRead, splitElsewhere } from "../features/console/files/data/useDataWorkspace";
import { metricKey } from "../features/console/files/folderPage/areas/seat";

function entry(path: string, kind: "file" | "folder" = "file"): FileEntry {
  return { kind, path, name: path.slice(path.lastIndexOf("/") + 1), visibility: "team", inherited: "team", exception: false, readOnly: false };
}
function listing(path: string, entries: FileEntry[]): FolderListing {
  return { path, folderDefault: "team", truncated: false, manifestUsable: true, entries } as unknown as FolderListing;
}

const LISTINGS: Record<string, FolderListing> = {
  data: listing("data", [entry("data/github", "folder"), entry("data/stripe", "folder"), entry("data/context", "folder"), entry("data/metrics", "folder")]),
  "data/github": listing("data/github", [entry("data/github/about.md"), entry("data/github/pull-requests.csv"), entry("data/github/workflow-runs.csv")]),
  "data/stripe": listing("data/stripe", [entry("data/stripe/about.md"), entry("data/stripe/revenue.csv")]),
  "data/context": listing("data/context", [entry("data/context/about.md")]),
};
const NOTES: ListNote[] = [
  { path: "data/github/about.md", properties: { source: "github" } },
  { path: "data/stripe/about.md", properties: { source: "stripe" } },
  { path: "data/context/about.md", properties: { source: "context", "notes-by-status": ["areas/ops"] } },
];
const sources = sourcesIn("data", (path) => LISTINGS[path], NOTES);
const metric = (slug: string, name: string, formula: string) => metricOf({ path: `data/metrics/${slug}.md`, properties: { metric: name, formula } } as ListNote);
const METRICS = [
  metric("merged", "Merged PRs", "count(github/pull-requests.id where state = merged)"),
  metric("check-time", "Check time", "median(github/workflow-runs.minutes)"),
  metric("revenue", "Revenue", "sum(stripe/revenue.amount)"),
  metric("open", "Open findings", "count(context/notes-by-status.count)"),
];

describe("the Areas and Bots pages read only what their areas track", () => {
  test("only the named metrics are worked out, every one when none are named", () => {
    const named = chosenMetrics(METRICS, new Set([metricKey("merged prs"), metricKey("Revenue")]), metricKey);
    expect(named.map((each) => each.slug)).toEqual(["merged", "revenue"]);
    expect(chosenMetrics(METRICS, null, metricKey)).toBe(METRICS);
  });

  test("only the sheets their formulas name are read, and the counted folders only when a metric counts them", () => {
    const named = chosenMetrics(METRICS, new Set([metricKey("Merged PRs"), metricKey("Revenue")]), metricKey);
    expect(sheetsRead(named, sources)).toEqual({ paths: new Set(["data/github/pull-requests.csv", "data/stripe/revenue.csv"]), counted: false });
    expect(sheetsRead(chosenMetrics(METRICS, new Set([metricKey("Open findings")]), metricKey), sources).counted).toBe(true);
  });

  test("a metric that reads only sheets is worked out elsewhere; one that counts notes, or cannot be read, here", () => {
    const broken = metric("broken", "Broken", "count(");
    const { chosen, elsewhere } = splitElsewhere([...METRICS, broken], sources);
    expect(elsewhere.map((each) => each.slug)).toEqual(["merged", "check-time", "revenue"]);
    expect(chosen.map((each) => each.slug)).toEqual(["open", "broken"]);
    expect(sheetsRead(chosen, sources).paths.size).toBe(0);
  });
});
