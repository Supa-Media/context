// One explicit maintenance call. Count attempts, including conflicts and
// missing files. Do not interrupt a conditional write once it has started.

import { INDEX_ROWS as PROJECT_PAGE } from "../sdk/workspaceIndex.js";
export { PROJECT_PAGE };
export const PASS_CHECKS = 100;
export const PASS_MS = 20_000;
export const stopped = () => ({ served: false, error: "query_budget_exceeded" });

/** Whether `after` is where a pass may go on: left out, or one a pass answered. */
export const validAfter = after => after === undefined ||
  (typeof after === "string" && /^[1-9]\d{0,3}\.[0-9a-f]{64}$/.test(after));

export function passBudget(now, budgetMs, maxReads = 256) {
  const end = now() + Math.min(PASS_MS, budgetMs);
  let reads = Math.min(256, maxReads);
  let bytes = 4 * 1024 * 1024;
  return {
    live: () => now() < end,
    read: () => now() < end && reads-- > 0,
    fits: size => !Number.isFinite(size) || size <= bytes,
    consume: text => (bytes -= new TextEncoder().encode(text).length) >= 0,
  };
}

// A cursor selects a position only. Each pass requests the current visible
// rows again. Giving an ID must not change the digest. Moves and grants can.
export async function passOrder(workspace, projects, mode, after) {
  if (projects.length > PROJECT_PAGE) return { error: "project_list_too_large" };
  const bytes = new TextEncoder().encode(JSON.stringify([
    workspace, mode, projects.map(p => [p.path, p.created]),
  ]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  const cursor = i => i + "." + hash;
  const start = after === undefined ? 0 : Number(after.split(".")[0]);
  if (after !== undefined && (cursor(start) !== after || start >= projects.length)) return { error: "stale_cursor" };
  return { start, cursor };
}
