/**
 * The Search tab's Indexes view (`./IndexesView`) as data: each workspace's
 * search by meaning, reduced to a health the eye can scan, opening on what
 * needs attention (the owner, 2026-10-08). The file tree column beside it went
 * on 2027-01-01: each workspace's own object reads its tree, so there was
 * nothing left for it to report. Pure, so the rules are pinned by
 * `adminSearchIndexes.test.ts`.
 */

import type { StatusTone } from "../design/components/StatusWords";
import { meaningFailureLine, meaningStatePill, type MeaningIndexRow } from "./meaningIndexes";

type Priorities = MeaningIndexRow["priorities"];

/** `ok` is done, `working` is on its way, `stuck` wants a person, `off` is meant. */
export type IndexHealth = "ok" | "working" | "stuck" | "off";

export type IndexCell = {
  health: IndexHealth;
  /** One or two words: `Ready`, `Indexing`, `Not filled`. */
  label: string;
  /** The figure beside it: `9,412` or `340 of 1,204`; null when there is none. */
  figure: string | null;
  /** Done of total for a bar, only while there is something left. */
  progress: { done: number; total: number } | null;
  /** Why it is stuck, in words; null when it is not. */
  problem: string | null;
  /** The T0/T1/T2 split, when a pass reported one. */
  tiers: Priorities;
};

export type WorkspaceIndexes = {
  workspaceId: string;
  slug: string | null;
  meaning: IndexCell;
  /** Only archived accounts hold it: nothing runs on it, and it never needs attention. */
  archived: boolean;
  /** Newest change we know of, for the Changed column. */
  changedAt: number | null;
  /** The raw row, for its detail. */
  meaningRow: MeaningIndexRow;
};

/** How a health is drawn: its status icon. */
export function healthTone(health: IndexHealth): StatusTone {
  return health === "ok" ? "ok" : health === "working" ? "track" : health === "stuck" ? "blocked" : "quiet";
}

/**
 * A workspace only archived accounts hold (admin › People › Archive): no round
 * or Start all touches it, so its index reads Archived, not Stuck
 * (the owner, 2026-10-14).
 */
const ARCHIVED: IndexCell = { health: "off", label: "Archived", figure: null, progress: null, problem: null, tiers: null };

const format = (n: number) => n.toLocaleString("en-US");

function progressOf(indexed: number | null, pending: number | null) {
  if (indexed === null) return { figure: null, progress: null };
  if (pending === null || pending === 0) return { figure: format(indexed), progress: null };
  return { figure: `${format(indexed)} of ${format(indexed + pending)}`, progress: { done: indexed, total: indexed + pending } };
}

export function meaningCell(row: MeaningIndexRow): IndexCell {
  const { figure, progress } = progressOf(row.notesIndexed, row.notesPending);
  const base = { figure, progress, problem: meaningFailureLine(row), tiers: row.priorities };
  const label = meaningStatePill(row).label;
  if (!row.enabled) return { ...base, health: "off", label: "Off by owner", progress: null };
  switch (row.status) {
    case "ready":
      return { ...base, health: progress ? "working" : "ok", label: progress ? "Catching up" : label };
    case "backfilling":
    case "provisioning":
      return { ...base, health: "working", label };
    case "failed":
      return { ...base, health: "stuck", label };
    case "releasing":
    case "off":
      return { ...base, health: "off", label, progress: null };
  }
}

const RANK: Record<IndexHealth, number> = { stuck: 0, working: 1, ok: 2, off: 3 };

export function needsAttention(row: Pick<WorkspaceIndexes, "meaning">): boolean {
  return row.meaning.health === "stuck" || row.meaning.health === "working";
}

/** The report's rows, each workspace's cell beside it, the ones that need a person first. */
export function indexRows(meaning: readonly MeaningIndexRow[]): WorkspaceIndexes[] {
  return meaning
    .map(
      (row): WorkspaceIndexes => ({
        workspaceId: row.workspaceId,
        slug: row.slug,
        meaning: row.archived ? ARCHIVED : meaningCell(row),
        archived: row.archived,
        changedAt: row.updatedAt,
        meaningRow: row,
      }),
    )
    .sort((a, b) => RANK[a.meaning.health] - RANK[b.meaning.health] || (a.slug ?? "\uffff").localeCompare(b.slug ?? "\uffff"));
}

/** How many workspaces are in each health, for the summary card. */
export function healthCounts(rows: readonly Pick<WorkspaceIndexes, "meaning">[]): Record<IndexHealth, number> {
  const counts: Record<IndexHealth, number> = { ok: 0, working: 0, stuck: 0, off: 0 };
  for (const row of rows) counts[row.meaning.health] += 1;
  return counts;
}

/** `ready`, `indexing` and so on for the summary card; only the non-zero ones. */
export function countParts(counts: Record<IndexHealth, number>): { health: IndexHealth; text: string }[] {
  const words: Record<IndexHealth, string> = { ok: "ready", working: "indexing", stuck: "failed", off: "off or archived" };
  return (["ok", "working", "stuck", "off"] as const)
    .filter((health) => counts[health] > 0)
    .map((health) => ({ health, text: `${format(counts[health])} ${words[health]}` }));
}

/** A typed `@maya` or `maya` matches by slug, anywhere in it. */
export function matchesFind(row: Pick<WorkspaceIndexes, "slug">, find: string): boolean {
  const asked = find.trim().replace(/^@/, "").toLowerCase();
  return asked === "" || (row.slug ?? "").toLowerCase().includes(asked);
}

/** Tier names for the detail bars (T0 is priority 1; the owner, 2026-10-08). */
export function tierLabel(priority: number): string {
  const name = priority === 1 ? "Main" : priority === 2 ? "Inbox" : priority === 3 ? "Archive" : "";
  return `T${priority - 1} ${name}`.trim();
}
