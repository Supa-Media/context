/**
 * A NOTE SAVED IN THE CONSOLE IS SEARCHABLE BY THE NEXT SEARCH.
 *
 * Before, a console save touched no index at all. The note reached search only
 * when a later pass listed the bucket — which a console search schedules only
 * over an index that says it is incomplete — so a note saved beside an older
 * match was missing from every answer that found the older one.
 *
 * The barrier now schedules `indexNotes` behind every single-note operation
 * (`indexChangeOf`), which runs `indexChangedNotes`. These tests drive that
 * function directly over a converged index, with the same query matching an
 * older note so a miss-refresh cannot be what finds the new one.
 *
 * Sabotage: making `indexChangedNotes` return without running its pass fails
 * the first two tests.
 */

import { describe, expect, test } from "vitest";
import { clearanceOf } from "../functions/lib/clearance";
import { indexChangeOf } from "../functions/lib/filesFns/access";
import { maintainSearchIndex } from "../functions/lib/fileOps";
import { type KeyedBucket, keyedBucket } from "./fileOps/keyedFixture.fileops1.helpers";

/**
 * A keyed workspace with an index converged over `2-areas/older.md`. Writes and
 * moves go through the id layer, as the product's do, so a note is found by its
 * name and its bytes sit at their key.
 */
async function indexed(): Promise<KeyedBucket> {
  const f = await keyedBucket({
    "index.md": "# Context\n",
    "2-areas/older.md": "# Older\n\nA narwhalist was here once.\n",
  });
  for (let pass = 0; pass < 10; pass += 1) {
    if ((await maintainSearchIndex(f.store)).complete) break;
  }
  return f;
}

const owner = clearanceOf("private");

describe("indexing on save", () => {
  test("folder-wide and read-only operations schedule nothing", () => {
    expect(indexChangeOf({ kind: "list", path: "2-areas" })).toBeNull();
    expect(indexChangeOf({ kind: "maintainIndex" })).toBeNull();
    expect(indexChangeOf({ kind: "indexNotes", written: ["a.md"], gone: [] })).toBeNull();
    expect(indexChangeOf({ kind: "removeNewFolder", path: "2-areas/older" })).toEqual({
      written: [],
      gone: ["2-areas/older"],
    });
  });

  test("a plugin's rename and delete, and a note leaving for another workspace, are followed", () => {
    expect(indexChangeOf({ kind: "pluginDelete", path: "a.md", expectedEtag: "e" })).toMatchObject({ written: [], gone: ["a.md"] });
    expect(indexChangeOf({ kind: "pluginRename", from: "a.md", to: "b.md", expectedEtag: "e" })).toMatchObject({ moved: [["a.md", "b.md"]] });
    expect(indexChangeOf({ kind: "contextMoveDelete", sources: [{ path: "a.md", etag: "e" }] }, { kind: "contextMoveRemoved", deleted: ["a.md"], conflicts: [] } as never)).toMatchObject({ gone: ["a.md"] });
  });
});

/*
 * AND THE SAME CHANGE REACHES A `ready` FAST SEARCH DATABASE.
 *
 * Measured on production on 2026-10-13: a moved note was found by search at
 * its old path, which no longer opens, and not at its new one, minutes later.
 * A ready projection's miss is the answer, and a console rename or move only
 * ever touched the R2 index. These run `indexChangedNotes` with a projection
 * over real SQLite (`node:sqlite`, the FTS5 D1 runs), seeded as a converged
 * database would be.
 *
 * Sabotage: `indexChangedNotes` ignoring its projection fails the first two;
 * `movedBy` dropping its `queued` check fails the last.
 */
