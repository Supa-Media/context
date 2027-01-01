import { describe, expect, test } from "@jest/globals";
import { countParts, healthCounts, indexRows, matchesFind, meaningCell, needsAttention, tierLabel } from "../features/admin/searchIndexes";
import type { MeaningIndexRow } from "../features/admin/meaningIndexes";

/**
 * The admin Search tab's Indexes view, as data. The rules worth a red test:
 * stuck rows come first, an owner's off never reads as needing attention, and
 * a failure says why.
 */

const meaning = (fields: Partial<Omit<MeaningIndexRow, "workspaceId">> & { workspaceId?: string } = {}): MeaningIndexRow =>
  ({
    workspaceId: "w1",
    slug: "maya",
    kind: "personal",
    enabled: true,
    status: "ready",
    errorCode: null,
    errorCause: null,
    notesIndexed: 100,
    notesPending: 0,
    priorities: null,
    updatedAt: 1_000,
    archived: false,
    ...fields,
  }) as MeaningIndexRow;

describe("one row per workspace", () => {
  test("an archived workspace reads Archived, last, and never needs attention", () => {
    const rows = indexRows([
      meaning({ workspaceId: "w9", slug: "old-account", status: "backfilling", notesIndexed: 0, notesPending: null, archived: true }),
      meaning({ workspaceId: "w2", slug: "supa", status: "failed" }),
    ]);
    expect(rows.map((row) => row.slug)).toEqual(["supa", "old-account"]);
    expect(rows[1]).toMatchObject({ archived: true, meaning: { health: "off", label: "Archived", problem: null, progress: null } });
    expect(rows.map(needsAttention)).toEqual([true, false]);
    expect(countParts(healthCounts(rows))).toContainEqual({ health: "off", text: "1 off or archived" });
  });

  test("a row keeps when its index last changed", () => {
    expect(indexRows([meaning()])[0]!.changedAt).toBe(1_000);
  });

  test("stuck first, then working, then ready, each by name", () => {
    const rows = indexRows([
      meaning({ workspaceId: "a", slug: "alpha" }),
      meaning({ workspaceId: "b", slug: "beta", status: "backfilling", notesPending: 5 }),
      meaning({ workspaceId: "c", slug: "gamma", status: "failed", errorCode: "RATE_LIMITED" }),
    ]);
    expect(rows.map((row) => row.slug)).toEqual(["gamma", "beta", "alpha"]);
    expect(rows.filter(needsAttention).map((row) => row.slug)).toEqual(["gamma", "beta"]);
  });

  test("an owner's off is not something to fix", () => {
    const [row] = indexRows([meaning({ enabled: false, status: "off" })]);
    expect(row!.meaning.label).toBe("Off by owner");
    expect(needsAttention(row!)).toBe(false);
  });
});

describe("the index in words", () => {
  test("search by meaning shows how far it got, with a bar only while there is more", () => {
    expect(meaningCell(meaning({ status: "backfilling", notesIndexed: 312, notesPending: 930 }))).toMatchObject({
      label: "Indexing",
      figure: "312 of 1,242",
      progress: { done: 312, total: 1242 },
    });
    expect(meaningCell(meaning()).progress).toBeNull();
    expect(meaningCell(meaning({ status: "failed", errorCode: "REFUSED", errorCause: "http_400" })).problem).toBe(
      "Cloudflare refused a request (http_400)",
    );
  });

  test("summary counts say only what is there", () => {
    const rows = indexRows([
      meaning({ workspaceId: "a", slug: "a" }),
      meaning({ workspaceId: "b", slug: "b", status: "failed" }),
    ]);
    expect(countParts(healthCounts(rows))).toEqual([
      { health: "ok", text: "1 ready" },
      { health: "stuck", text: "1 failed" },
    ]);
  });

  test("find matches with or without the @, and tiers are named from T0", () => {
    expect(matchesFind({ slug: "maya" }, "@MA")).toBe(true);
    expect(matchesFind({ slug: "maya" }, "sam")).toBe(false);
    expect(matchesFind({ slug: null }, "")).toBe(true);
    expect([1, 2, 3].map(tierLabel)).toEqual(["T0 Main", "T1 Inbox", "T2 Archive"]);
  });
});
