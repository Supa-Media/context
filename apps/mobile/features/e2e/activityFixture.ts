import type { ActivityEntry } from "../console/activity/activity";
import type { ConsoleData } from "../console/types";

/**
 * `?at=activity`: the list of what changed, with new lines above "Earlier", a
 * day on both sides of it, a long name, a folder's move that opens nothing, and
 * enough lines to scroll.
 */
export function activityLines(data: ConsoleData): ConsoleData {
  if (data.activity === undefined) return data;
  const now = Date.now();
  const line = (hours: number, more: Partial<ActivityEntry> = {}): ActivityEntry => ({
    at: new Date(now - hours * 3_600_000).toISOString(),
    kind: "added",
    paths: ["1-projects/context-lc.md"],
    n: 1,
    vis: "team",
    by: "@ana",
    via: null,
    note: null,
    ...more,
  });
  const entries = [
    line(0.1, { kind: "revised", note: "screenshots of the editor bugs from the call" }),
    line(0.2, { paths: ["1-projects/2026_Q4_board_budget_final_version_reviewed_by_the_whole_studio.md"], by: "@maximiliana-featherstonehaugh" }),
    line(0.4, { kind: "moved", paths: ["1-projects/old-site", "4-archive/old-site"], n: 12 }),
    line(0.6, { kind: "revised" }),
    line(30, { kind: "revised" }),
    line(31),
    line(200, { kind: "revised" }),
    line(201),
    line(202, { kind: "revised" }),
  ];
  return { ...data, activity: { ...data.activity, entries, seenAt: now - 0.3 * 3_600_000, unseen: 2 } };
}
