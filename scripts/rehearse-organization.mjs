// Local preview. Inputs remain on disk and the only output is stdout.
import { readFileSync } from "node:fs";
import { parseAreaMap, rehearseOrganization } from "./lib/organization-rehearsal.mjs";

const [areaMapPath, chartPath, ...extra] = process.argv.slice(2);
if (!areaMapPath || !chartPath || extra.length) {
  console.error("Usage: node scripts/rehearse-organization.mjs <area-map.csv> <proposed-chart.json>");
  process.exitCode = 1;
} else {
  try {
    const rows = parseAreaMap(readFileSync(areaMapPath, "utf8"));
    const chart = JSON.parse(readFileSync(chartPath, "utf8"));
    const { counts, rollback } = rehearseOrganization(rows, chart);
    console.log(JSON.stringify({ counts, rollback }, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
