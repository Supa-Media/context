/**
 * What a project's row says on the Projects page's Leads and Areas, and the order its columns put the rows in. Pure: the
 * table and the phone's row draw it.
 */

import type { ReactNode } from "react";
import type { Sorted, StatusTone } from "@context/sdk/screens";
import { assigneeOf, type FolderItem } from "@context/sdk/folder";
import type { stepTime } from "./projectActivity";
import { healthOf } from "./projectFilters";
import type { ProjectItem } from "./projectItem";

export interface WorkRow {
  activity?: string;
  timing?: ReturnType<typeof stepTime>;
  item: ProjectItem;
  name: string;
  position?: string;
  face?: ReactNode;
  status: { tone: StatusTone; words: string } | null;
  picked: boolean;
  onPress: () => void;
}

/** What a project's status says on its row: only what is out of the ordinary, since most are being worked on. A blocked one says why, as on the Board. */
export function unusualStatus(item: FolderItem): WorkRow["status"] {
  const word = item.status.trim().toLowerCase();
  if (word === "verifying") return { tone: "waiting", words: "Verifying" };
  return word === "blocked" || word === "stalled" ? { tone: "blocked", words: healthOf({ ...item, status: "stalled" }, 0).label } : null;
}

/** A row's facts, and `label`, the whole of it in words for a screen reader. */
export function factsOf({ item, name, position, status, activity = "Unknown", timing }: WorkRow) {
  const { properties: p, projectWork: work } = item;
  const estimate = String(p.size || p.estimate || "").trim();
  const size = /^(?:\d+\s*[x×]\s*)?(?:XS|S|M|L|XL|XXL)\b/i.exec(estimate)?.[0]?.toUpperCase();
  const d = work?.diagnosis;
  const measured =
    d && d.percent !== null && d.remaining !== null && d.total ? { part: d.total - d.remaining, total: d.total, percent: d.percent } : null;
  const percent = measured ? (measured.percent === 0 && measured.part > 0 ? "<1" : measured.percent) + "%" : null;
  const progress = measured ? percent + " verified · " + measured.part + " of " + measured.total + " estimated min" : "Progress unavailable";
  const stage = work?.stage || (/^(done|finished|closed|completed)$/i.test(item.status) ? "Finished" : "Unavailable");
  const assignee = assigneeOf(p);
  const assigned = assignee ? "Assignee " + assignee : "Not assigned";
  const owner = String(p.owner ?? "").trim();
  const label = [
    name,
    status?.words,
    "Stage · " + stage,
    "Activity " + activity,
    timing ? "Elapsed versus scope " + timing.step + " " + timing.label + (timing.over ? " over twice estimate" : "") : "",
    (size ? "Size " + size : "Size unset") + " · " + progress,
    position ? assigned + " · " + position : assigned,
    "Owner " + (owner || "unset"),
  ]
    .filter(Boolean)
    .join(", ");
  return { path: item.path, activity, timing, size, measured, percent, stage, assignee, owner, label };
}

export type WorkFacts = ReturnType<typeof factsOf>;
const sizes = ["XS", "S", "M", "L", "XL", "XXL"];
/** What a column sorts by; null where the row has nothing to say in it. */
function sortValue(row: WorkRow, s: WorkFacts, key: string) {
  switch (key) {
    case "activity":
      return s.activity === "Unknown" ? null : s.activity;
    case "time":
      return s.timing?.ratio ?? null;
    case "progress":
      return s.measured ? s.measured.part / s.measured.total : null;
    case "size":
      return s.size
        ? sizes.includes(s.size)
          ? sizes.indexOf(s.size)
          : sizes.length * (1 + parseInt(s.size, 10)) + sizes.indexOf(s.size.replace(/^\d+\s*[X×]\s*/, ""))
        : null;
    case "stage":
      return s.stage === "Unavailable" ? null : s.stage;
    case "assignee":
      return s.assignee ?? null;
    case "owner":
      return s.owner || null;
    default:
      return row.name;
  }
}

/** The rows of one priority, in the order asked for. Unknown values stay last in both directions. */
export function inOrder(rows: readonly WorkRow[], sorted: Sorted | null) {
  const entries = rows.map((row) => ({ row, facts: factsOf(row) }));
  if (sorted)
    entries.sort((a, b) => {
      const left = sortValue(a.row, a.facts, sorted.key),
        right = sortValue(b.row, b.facts, sorted.key);
      if (left === null || right === null) return Number(left === null) - Number(right === null);
      const delta =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" });
      return sorted.dir === "asc" ? delta : -delta;
    });
  return entries;
}
