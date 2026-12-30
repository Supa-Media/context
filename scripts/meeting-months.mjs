import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

// The repository is public. Never forward Convex output, errors, or cursors.
const totals = { changed: 0, files: 0, skipped: 0, review: 0, failed: 0 };
const dryRun = process.env.DRY_RUN !== "false";
let cursor;
for (let page = 0; ; page++) {
  if (page >= 2000) throw new Error("Page limit reached");
  const reply = spawnSync("npx", ["convex", "run", "functions/folderNumbers:run", JSON.stringify({ meetingMonths: true, dryRun, cursor })], { encoding: "utf8" });
  if (reply.status !== 0) throw new Error("Could not process page " + page);
  let data;
  try { data = JSON.parse(reply.stdout); } catch { throw new Error("Expected a page of counts"); }
  for (const key of Object.keys(totals)) {
    if (!Number.isSafeInteger(data?.[key]) || data[key] < 0) throw new Error("Missing count");
    totals[key] += data[key];
  }
  if (data.done === true || data.failed > 0) break;
  if (data.done !== false || !data.cursor || typeof data.cursor !== "string" || data.cursor === cursor) throw new Error("Invalid continuation");
  cursor = data.cursor;
}
const counts = Object.entries(totals).map(([key, n]) => key + " " + n).join(", ");
console.log(counts);
appendFileSync(process.env.GITHUB_OUTPUT, "counts=" + counts + "\n");
if (totals.failed) process.exitCode = 1;
