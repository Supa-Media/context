/**
 * Old copies hidden, never deleted for the person (owner, 2026-10-21;
 * `functions/oldCopies.ts`, `lib/oldCopies/`). Runs the real functions
 * through `convex-test` over a keyed personal workspace (`oldCopies.helpers.ts`).
 *
 * Sabotage, each confirmed to fail a case here:
 *  - drop the owner check in `listForExport` and a member is told the hidden names;
 *  - drop the `held` check in `readOldCopyTexts` and a name outside the folder is read;
 */

import { describe, expect, test } from "vitest";
import { api, internal } from "../../_generated/api";
import { OLD_COPIES_ROOT } from "../../functions/lib/fileOps/store";
import { readOldCopyTexts } from "../../functions/lib/oldCopies/hiding";
import { eraseWorkspaceTrash } from "../../functions/lib/trash/erase";
import { liveAt } from "../nodes/keyedFixture.helpers";
import { COPIES, OWN, SEEDED, copiesFixture, hideAll } from "./oldCopies.helpers";

const ALL_COPIES = [...COPIES.days, ...COPIES.contacts, ...COPIES.files];
const hidden = (path: string) => `${OLD_COPIES_ROOT}/${path}`;

describe("the hidden copies", () => {

  test("the page counts what was hidden, and says the days it spans", async () => {
    const f = await copiesFixture();
    await hideAll(f);

    expect(await f.owner.query(api.functions.oldCopies.summary, { workspaceId: f.ws })).toMatchObject({
      state: "hidden",
      days: 4,
      contacts: 1,
      files: 1,
      firstDay: "2026-09-01",
      lastDay: "2026-10-20",
    });
    expect(await f.member.query(api.functions.oldCopies.summary, { workspaceId: f.ws })).toBeNull();
  });

  test("Keep them hidden is the owner's answer: the row goes and the copies stay", async () => {
    const f = await copiesFixture();
    await hideAll(f);
    await expect(f.member.mutation(api.functions.oldCopies.keepCopies, { workspaceId: f.ws })).rejects.toThrow();
    await f.owner.mutation(api.functions.oldCopies.keepCopies, { workspaceId: f.ws });

    expect(await f.owner.query(api.functions.oldCopies.summary, { workspaceId: f.ws })).toBeNull();
    for (const path of ALL_COPIES) expect(await liveAt(f, hidden(path))).toBe(true);
    expect(await f.owner.action(api.functions.oldCopies.listForExport, { workspaceId: f.ws })).toHaveLength(5);
  });
});

describe("Download as folders keeps them", () => {
  test("the owner is given every hidden note's name and text", async () => {
    const f = await copiesFixture();
    await hideAll(f);

    const paths = await f.owner.action(api.functions.oldCopies.listForExport, { workspaceId: f.ws });
    expect([...(paths ?? [])].sort()).toEqual([...COPIES.days, ...COPIES.contacts].sort());
    const read = await readOldCopyTexts(f.ctx, f.ws, f.store, paths ?? []);
    for (const result of read) {
      expect(result).toEqual({ path: result.path, outcome: "read", note: { text: SEEDED[result.path] } });
    }
  });

  test("a member is told nothing", async () => {
    const f = await copiesFixture();
    await hideAll(f);
    expect(await f.member.action(api.functions.oldCopies.listForExport, { workspaceId: f.ws })).toEqual([]);
    await expect(f.member.action(api.functions.oldCopies.readForExport, { workspaceId: f.ws, paths: [COPIES.days[0]] })).rejects.toThrow();
  });

  test("only names the folder holds are read: a live note, a climb out and a non-note are not", async () => {
    const f = await copiesFixture();
    await hideAll(f);
    const read = await readOldCopyTexts(f.ctx, f.ws, f.store, [
      OWN[0],
      `../${OWN[0]}`,
      "../../1-projects/keep.md",
      COPIES.files[0],
    ]);
    expect(read.map((result) => result.outcome)).toEqual(["error", "error", "error", "error"]);
  });
});

describe("deleting them is the owner's own step", () => {

  test("a member cannot delete them", async () => {
    const f = await copiesFixture();
    await hideAll(f);
    await expect(f.member.mutation(api.functions.oldCopies.deleteCopies, { workspaceId: f.ws })).rejects.toThrow();
    for (const path of ALL_COPIES) expect(await liveAt(f, hidden(path))).toBe(true);
  });

  test("no timer deletes them: the trash's daily emptying leaves them where they are", async () => {
    const f = await copiesFixture();
    await hideAll(f);
    expect(await f.t.mutation(internal.functions.trash.claimErasure, { workspaceId: f.ws })).toBeNull();
    await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store);
    for (const path of ALL_COPIES) expect(await liveAt(f, hidden(path))).toBe(true);
  });
});
