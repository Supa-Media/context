#!/usr/bin/env node
/**
 * How long projects take, by how bots hand work to each other (`handoffs.mjs`). Free, and about 2 seconds.
 *
 *   pnpm sim:handoffs                    every way of working, side by side
 *   pnpm sim:handoffs --repo ../main     with another checkout's work list
 *   pnpm sim:handoffs --fit              the habits that fit the real pull requests, best first
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { HABITS, LIMITS, LIVE, WAYS, fitHandoffs, handoffsOf, shownBy } from "./handoffs.mjs";

const { values: options } = parseArgs({
  options: { repo: { type: "string", default: fileURLToPath(new URL("../../../", import.meta.url)) }, seed: { type: "string", default: "1" }, fit: { type: "boolean" }, json: { type: "boolean" } },
});
const shown = await shownBy(resolve(options.repo));
const percent = (value) => `${Math.round(value * 100)}%`;
const hours = (value) => `${value.toFixed(0)} hours`;

if (options.fit) {
  for (const { habits, error } of fitHandoffs({ shown }).slice(0, 10)) console.log(error.toFixed(4), JSON.stringify(habits));
} else {
  const found = Object.fromEntries(Object.keys(WAYS).map((way) => [way, handoffsOf(way, { shown, seed: Number(options.seed) })]));
  if (options.json) console.log(JSON.stringify({ shown, habits: HABITS, found }));
  else {
    const lines = ["A project, start to last merge:"];
    for (const [way, { about }] of Object.entries(WAYS)) {
      const { projectHours, idleShare } = found[way];
      lines.push(`  ${way.padEnd(20)} ${hours(projectHours.mean)} on average, ${hours(projectHours.median)} in the middle case, 1 in 10 over ${projectHours.slow.toFixed(0)}`, `    ${about}; ${percent(idleShare)} of that time the next bot could go on and did not know it.`);
    }
    lines.push("", `Hand-offs with a time limit, when the next bot sits on ${percent(HABITS.missed)} of them (assumed: as often as it misses an answer today) and a person finds those a day later:`);
    for (const limit of LIMITS) {
      const { projectHours, earlyShare } = handoffsOf("handoff", { shown, seed: Number(options.seed), sat: HABITS.missed, limit });
      lines.push(`  ${limit === Infinity ? "no limit" : `after ${limit} ${limit === 1 ? "hour" : "hours"}`}: ${projectHours.mean.toFixed(1)} hours on average, 1 in 10 over ${projectHours.slow.toFixed(0)}; the manager is handed ${(earlyShare * 100).toFixed(1)}% of hand-offs too early`);
    }
    const { open, approvedShare, sinceApprovalHours } = found.today;
    lines.push("", "As things stand, beside the real pull requests of Dec 24 and 25, 2026:",
      `  Still open after 1, 2, 4, 8, 12, 24, 36 hours: ${Object.values(open).map(percent).join(", ")} (real: ${Object.values(LIVE.open).map(percent).join(", ")}; fitted)`,
      `  Open drafts already approved: ${percent(approvedShare)} (real: ${percent(LIVE.approvedShare)}; not fitted)`,
      `  Approved and waiting for: ${sinceApprovalHours.toFixed(1)} hours in the middle case (real: ${LIVE.sinceApprovalHours}; not fitted)`,
      "", "What a bot's own work list shows, asked of the gateway's code:",
      ...Object.entries({ holding: "a project it holds", blocked: "one it holds and marked blocked", passed: "one it passed on", received: "one passed to it" }).map(([key, words]) => `  ${words}: ${shown[key].shown}${shown[key].wakes ? ", and wakes it" : ", and doesn't wake it"}`));
    console.log(lines.join("\n"));
  }
}
