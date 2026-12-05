/**
 * The Projects List's drag rules (`folderPage/projects/rankMoves.ts`): where a
 * dropped project lands in the ranks, what a drop means (a rank, a field
 * change, or a refusal), and the writes that carry the ranks out.
 */

import { describe, expect, test } from "@jest/globals";
import { dropOutcome, rankPlans, rankUndoPlan, renumber, type RankRow, type RankStamp } from "../features/console/files/folderPage/projects/rankMoves";
import { planGroupDrop } from "../features/console/files/folderPage/projects/dropPlans";
import { laneBands } from "../features/console/files/folderPage/projects/laneBands";
import { folderItems } from "../features/console/files/folderPage/model";

/** A project row; `priority` is what its note says, absent for an unranked one. */
const row = (name: string, priority?: string): RankRow => ({
  path: `projects/${name}`,
  target: `projects/${name}/about.md`,
  creates: false,
  properties: priority === undefined ? {} : { priority },
});

const changed = (changes: ReturnType<typeof renumber>) => changes.map((each) => [each.path.slice(9), each.from, each.to]);

/** Who ranks, and when (2026-12-05, noon, local): what every rank write stamps. */
const NOW = new Date(2026, 11, 5, 12).getTime();
const STAMP: RankStamp = { by: "@ada", now: NOW };
const UTC_NOW = new Date(NOW).toISOString();

/** The changes a plan writes to its note, as `[key, value]` pairs (the first step's). */
function written(planned: ReturnType<typeof rankPlans>[number]): [string, string | null][] {
  if (!planned.ok || planned.plan.steps[0]?.kind !== "set") throw new Error("not a set");
  return [...planned.plan.steps[0].changes] as [string, string | null][];
}

describe("renumber", () => {
  test("a project moved to the top shifts the ones it passes down by one", () => {
    const rows = [row("a", "1"), row("b", "2"), row("c", "3"), row("d")];
    expect(changed(renumber(rows, "projects/c", "projects/a", false))).toEqual([
      ["c", 3, 1],
      ["a", 1, 2],
      ["b", 2, 3],
    ]);
  });

  test("an unranked project dropped between ranks takes a rank and the ones below move down", () => {
    const rows = [row("a", "1"), row("b", "2"), row("c", "3"), row("d")];
    expect(changed(renumber(rows, "projects/d", "projects/b", false))).toEqual([
      ["d", null, 2],
      ["b", 2, 3],
      ["c", 3, 4],
    ]);
  });

  test("dropped past the last row, it takes the last rank", () => {
    const rows = [row("a", "1"), row("b", "2"), row("c", "3")];
    expect(changed(renumber(rows, "projects/a", null, false))).toEqual([
      ["b", 2, 1],
      ["c", 3, 2],
      ["a", 1, 3],
    ]);
  });

  test("gaps close: the ranks come out 1..N", () => {
    const rows = [row("a", "1"), row("b", "5"), row("c", "9")];
    expect(changed(renumber(rows, "projects/a", "projects/c", false))).toEqual([
      ["b", 5, 1],
      ["a", 1, 2],
      ["c", 9, 3],
    ]);
  });

  test("moved to unranked, the ones below close up and it loses its rank", () => {
    const rows = [row("a", "1"), row("b", "2"), row("c", "3")];
    expect(changed(renumber(rows, "projects/b", null, true))).toEqual([
      ["c", 3, 2],
      ["b", 2, null],
    ]);
  });

  test("already in place, nothing changes", () => {
    const rows = [row("a", "1"), row("b", "2"), row("c")];
    expect(renumber(rows, "projects/b", "projects/c", false)).toEqual([]);
    expect(renumber(rows, "projects/b", "projects/b", false)).toEqual([]);
    expect(renumber(rows, "projects/c", null, true)).toEqual([]);
  });

  test("a path not in the list changes nothing", () => {
    expect(renumber([row("a", "1")], "projects/zz", null, false)).toEqual([]);
  });

  test("each change carries what the write needs", () => {
    const [change] = renumber([row("a", "1"), row("b", "2")], "projects/b", "projects/a", false);
    expect(change).toMatchObject({ path: "projects/b", target: "projects/b/about.md", creates: false, from: 2, to: 1 });
  });
});

describe("dropOutcome", () => {
  const to = (overrides: object) => ({ field: "status" as const, dragged: { path: "projects/a", value: "In progress" }, group: "In progress", before: null, onHeader: false, groupEmpty: false, ...overrides });

  test("inside its own group, a drop on a row re-ranks it before that row", () => {
    expect(dropOutcome(to({ before: "projects/b" }))).toEqual({ kind: "rank", before: "projects/b" });
  });

  test("a drop on another group's header writes the field", () => {
    expect(dropOutcome(to({ group: "Done", onHeader: true, before: null }))).toEqual({ kind: "field", field: "status", value: "Done" });
  });

  test("a drop into an empty group writes the field", () => {
    expect(dropOutcome(to({ group: "Done", groupEmpty: true }))).toEqual({ kind: "field", field: "status", value: "Done" });
  });

  test("a drop on a row of another non-empty group is refused, with the way to move it", () => {
    expect(dropOutcome(to({ group: "Done", before: "projects/x" }))).toEqual({
      kind: "refuse",
      note: "Drop it on the group's header to move it",
    });
  });

  test("the field is named for the owner and area groups too", () => {
    expect(dropOutcome({ field: "owner", dragged: { path: "projects/a", value: "@ada" }, group: "@bo", before: null, onHeader: true, groupEmpty: false })).toEqual({
      kind: "field",
      field: "owner",
      value: "@bo",
    });
  });
});

describe("rankPlans", () => {
  test("each change is a write of its priority, undone to what it held", () => {
    const plans = rankPlans(renumber([row("a", "1"), row("b", "2")], "projects/b", "projects/a", false), STAMP);
    expect(plans.every((planned) => planned.ok)).toBe(true);
    const first = plans[0];
    expect(first?.ok && first.plan.steps[0]).toMatchObject({ kind: "set", path: "projects/b/about.md", changes: [["priority", "1"], ["ranked-by", "@ada"], ["ranked-at", UTC_NOW], ["ranked-from", "2"]], previous: [["priority", "2"], ["ranked-by", null], ["ranked-at", null], ["ranked-from", null]] });
  });

  test("clearing a rank clears priority, still stamps, and keeps the rank it had as ranked-from", () => {
    const [planned] = rankPlans(renumber([row("a", "1")], "projects/a", null, true), STAMP);
    expect(written(planned!)).toEqual([
      ["priority", null],
      ["ranked-by", "@ada"],
      ["ranked-at", UTC_NOW],
      ["ranked-from", "1"],
    ]);
  });

  test("every changed note gets its own stamp: the rank it had as ranked-from, and none for a note that had no rank", () => {
    // c takes rank 2 (it had none), b moves from 2 to 3.
    const plans = rankPlans(renumber([row("a", "1"), row("b", "2"), row("c")], "projects/c", "projects/b", false), STAMP);
    expect(plans.map((planned) => written(planned))).toEqual([
      [
        ["priority", "2"],
        ["ranked-by", "@ada"],
        ["ranked-at", UTC_NOW],
      ],
      [
        ["priority", "3"],
        ["ranked-by", "@ada"],
        ["ranked-at", UTC_NOW],
        ["ranked-from", "2"],
      ],
    ]);
  });

  test("with no viewer known, an earlier ranked-by is cleared rather than written empty", () => {
    const rows = [{ ...row("a", "1"), properties: { priority: "1", "ranked-by": "Lint Bot" } }, row("b", "2")];
    // b takes rank 1 and a moves to 2: a is the second change, and its earlier stamp is cleared.
    const [, planned] = rankPlans(renumber(rows, "projects/b", "projects/a", false), { by: null, now: NOW });
    expect(written(planned!)).toContainEqual(["ranked-by", null]);
  });
});

describe("rankUndoPlan", () => {
  const stamped = (priority: string, from: string | null): RankRow => ({
    path: "projects/b",
    target: "projects/b/about.md",
    creates: false,
    properties: { priority, "ranked-by": "Lint Bot", "ranked-at": new Date(NOW - 86_400_000).toISOString(), ...(from === null ? {} : { "ranked-from": from }) },
  });

  test("writes priority back to ranked-from, and stamps the viewer with the bot's value as ranked-from", () => {
    expect(written(rankUndoPlan(stamped("3", "5"), STAMP))).toEqual([
      ["priority", "5"],
      ["ranked-by", "@ada"],
      ["ranked-at", UTC_NOW],
      ["ranked-from", "3"],
    ]);
  });

  test("with no ranked-from, the undo clears the rank", () => {
    expect(written(rankUndoPlan(stamped("3", null), STAMP))).toContainEqual(["priority", null]);
  });
});

/** Lanes (step 9): one lane per owner, and what a drop on a lane means. */
describe("lanes", () => {
  const FOLDER = "projects/shop";
  const DAY = 24 * 60 * 60 * 1000;
  const NOW = new Date(2026, 11, 5, 12).getTime();
  const note = (name: string, properties: Record<string, string | string[]>, updatedAt: number) => ({
    path: `${FOLDER}/${name}`,
    properties,
    updatedAt,
    heading: name,
  });
  const NOTES = [
    note("alpha.md", { status: "in progress", owner: "@ada", priority: "2" }, NOW - DAY),
    note("bravo.md", { status: "to do", owner: "@ada", priority: "1" }, NOW - 2 * DAY),
    note("charlie.md", { status: "to do", owner: "Lint Bot" }, NOW - DAY),
    note("delta.md", { status: "finished" }, NOW - 3 * DAY),
  ];
  const ENTRIES = NOTES.map((each) => ({ kind: "file" as const, path: each.path, name: each.path.split("/").pop()!, visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false }));
  const ITEMS = folderItems(FOLDER, ENTRIES, NOTES).items;
  const named = (laneItems: readonly { path: string }[]) => laneItems.map((each) => each.path.slice(FOLDER.length + 1));

  test("one lane per owner, biggest first, nobody's last, the labels given, cards in rank order", () => {
    const lanes = laneBands(ITEMS, (owner) => (owner === "Lint Bot" ? "Lint Bot" : owner));
    expect(lanes).toHaveLength(1);
    expect(lanes[0]!.columns.map((column) => [column.value, column.label, named(column.items)])).toEqual([
      ["@ada", "@ada", ["bravo.md", "alpha.md"]],
      ["Lint Bot", "Lint Bot", ["charlie.md"]],
      ["", "No owner", ["delta.md"]],
    ]);
  });

  test("nothing in, no lanes", () => {
    expect(laneBands([], (owner) => owner)).toEqual([]);
  });

  test("a drop on another lane's header changes the owner", () => {
    const plan = planGroupDrop({ by: "owner", items: ITEMS, dragged: `${FOLDER}/delta.md`, group: "Lint Bot", before: null, onHeader: true, groupEmpty: false, write: "Lint Bot", noteWord: "column", stamp: STAMP });
    expect(plan).toMatchObject({ kind: "field", key: "owner", value: "Lint Bot" });
  });

  test("a card dropped among its own lane's cards re-ranks; among another lane's, it is refused", () => {
    const own = planGroupDrop({ by: "owner", items: ITEMS, dragged: `${FOLDER}/alpha.md`, group: "@ada", before: `${FOLDER}/bravo.md`, onHeader: false, groupEmpty: false, write: "@ada", noteWord: "column", stamp: STAMP });
    expect(own.kind).toBe("write");
    const other = planGroupDrop({ by: "owner", items: ITEMS, dragged: `${FOLDER}/charlie.md`, group: "@ada", before: `${FOLDER}/alpha.md`, onHeader: false, groupEmpty: false, write: "@ada", noteWord: "column", stamp: STAMP });
    expect(other).toEqual({ kind: "refuse", note: "Drop it on the column's header to move it" });
  });
});
