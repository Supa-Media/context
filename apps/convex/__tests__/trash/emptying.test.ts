/**
 * The daily emptying's two halves here (`functions/trash.ts`, `lib/trash/erase.ts`; decided by the owner, 2026-10-17):
 * who is handed on, and what the bucket half removes. What is due and its rows are the object's
 * (`objectEmptying.test.ts`; `apps/mcp/test/trashListRoute.test.mjs`).
 *
 * Sabotage, each confirmed to fail a case here:
 *  - drop the history erase and the trashed note's editing history stays in the bucket;
 *  - drop `finishErasure` and an erasure is retried forever.
 */

import { readDocument } from "@context/collaboration";
import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import type { FileStore } from "../../functions/lib/fileOps";
import { eraseWorkspaceTrash } from "../../functions/lib/trash/erase";
import type { Fixture } from "../nodes/moveFixture.helpers";
import { keyedFixture, rowOf } from "../nodes/keyedFixture.helpers";
import { clearScheduled, putOnObject } from "../treeCopyStop.helpers";

const FOLDER = ".context/trash/2026-10-14T05-00-00-000Z";
const historyKeys = (f: Fixture) => Object.keys(f.store.snapshot()).filter((key) => key.startsWith(".context/collaboration/"));
const erasures = (f: Fixture) => f.t.run(async (ctx) => await ctx.db.query("trashErasures").collect());

/** The object's word: one due folder holding this note, then nothing. */
function objectWith(storageKey: string) {
  const due = [FOLDER];
  return {
    trash: { due: async () => ({ served: true, folder: due[0] ?? null }) },
    write: { erase: async () => (due.pop(), { ok: true, count: 1, more: false, files: [{ storageKey }] }) },
  };
}

describe("emptying the trash after 30 days", () => {
  test("a note's bytes and its editing history go, and nobody else's; a bucket that fails is finished by the next pass", async () => {
    const f = await keyedFixture();
    const note = await rowOf(f, "1-projects/keep.md");
    // Its editing history is filed by its id, as a keyed store files it.
    const byId = Object.assign(Object.create(f.store), { noteIdAt: async () => note.noteId }) as FileStore;
    const { documentId } = await readDocument(byId, "1-projects/keep.md");
    const history = () => historyKeys(f).filter((name) => name.includes(documentId) && !name.includes("/heads/"));
    expect(history()).not.toEqual([]);
    const others = Object.keys(f.store.snapshot()).filter((key) => key.startsWith("notes/") && key !== note.storageKey);

    const failed = await eraseWorkspaceTrash(f.ctx, f.ws, async () => {
      throw Object.assign(new Error("down"), { code: "STORAGE_UNAVAILABLE" });
    }, async () => objectWith(note.storageKey!));
    expect(failed).toEqual({ claimed: 1, finished: 0, failed: 1 });
    expect(await erasures(f)).toMatchObject([{ keys: [note.storageKey], attempts: 1, error: "STORAGE_UNAVAILABLE" }]);
    expect(f.store.snapshot()[note.storageKey!]).toBeDefined();

    expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store)).toEqual({ claimed: 0, finished: 1, failed: 0 });
    expect(f.store.snapshot()[note.storageKey!]).toBeUndefined();
    expect(history()).toEqual([]);
    expect(Object.keys(f.store.snapshot()).filter((key) => key.startsWith("notes/"))).toEqual(others);
    expect(await erasures(f)).toEqual([]);
  });

  test("the daily pass hands on every workspace on its object, which says what is due", async () => {
    const f = await keyedFixture();
    const pending = async () =>
      (await f.t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).filter(
        (job) => job.name.includes("trashEmptying") && job.state.kind === "pending",
      );
    await clearScheduled(f.t);
    await putOnObject(f.t, f.ws);
    await f.t.mutation(internal.functions.trash.emptyDue, {});
    expect(await pending()).toMatchObject([{ args: [{ workspaceId: f.ws }] }]);
  });
});
