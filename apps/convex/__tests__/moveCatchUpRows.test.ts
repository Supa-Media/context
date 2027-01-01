/**
 * Keeping a late version of a file after a storage move, in the workspace's real object
 * (`functions/lib/moveCatchUpRows.ts`; the rules around it are `moveCatchUp.test.ts`).
 *
 * Sabotage, each confirmed to fail a case here: give the copy its row without closing it first, or adopt it with no
 * tier (a private file's late version is the team's), or take `besideOf` at the note id alone (a file whose bytes are
 * at another key now gets a copy), or close the name only while nothing waits there (a pass cut short is never made
 * good).
 */

import { afterEach, expect, test, vi } from "vitest";
import type { ActionCtx } from "../_generated/server";
import { loadPrivacyState } from "../functions/lib/fileOps";
import { catchUpRows } from "../functions/lib/moveCatchUpRows";
import { NO_BUCKET, servedNodesStore } from "../functions/lib/nodes/manifestStore";
import { idKeyFor } from "../functions/lib/nodes/noteIds";
import { canSee } from "../functions/lib/privacy";
import { holdsAll, objectHomeWorkspace } from "./objectHomeWorkspace.helpers";
import { setFolder } from "./workspaceObjectWorld.helpers";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const PHOTO_ID = "0190a000-0000-7000-8000-0000000000c1";
const PHOTO = idKeyFor(PHOTO_ID, "1-projects/photo.png");
const COPY_ID = "0190a000-0000-7000-8000-0000000000c2";
const COPY = { original: PHOTO, path: "1-projects/photo (saved during the move).png", noteId: COPY_ID, key: idKeyFor(COPY_ID, "a.png"), etag: "e-copy", size: 4 };

test("a late version is a file of its own beside the first, open to the owner alone", async () => {
  const w = await objectHomeWorkspace();
  await setFolder(w.t, w.workspaceId, w.owner, "1-projects", "team");
  await holdsAll(w);
  const held = w.stores.get(`workspace:${w.workspaceId}`)!;
  held.rows.put([{ id: "o_photo", path: "1-projects/photo.png", kind: "file", noteId: PHOTO_ID, storageKey: PHOTO, etag: "e-photo", at: Date.now() }]);
  const ctx = { runQuery: w.t.query, runMutation: w.t.mutation } as unknown as ActionCtx;
  const rows = catchUpRows(ctx, w.workspaceId);

  const before = (await rows.besideOf(PHOTO))!;
  expect(before.path).toBe("1-projects/photo.png");
  expect(before.slots).toHaveLength(20);
  expect(before.slots.every((slot) => slot.free)).toBe(true);
  expect(await rows.besideOf(idKeyFor(PHOTO_ID, "a.jpg"))).toBeNull();
  expect(await rows.besideOf(COPY.key)).toBeNull();

  // A pass that closed the name and then lost the object leaves it for the next one to take.
  w.fail(["ws.write.adopt"]);
  await expect(rows.adopt(COPY)).rejects.toThrow();
  w.fail([]);
  expect((await rows.besideOf(PHOTO))!.slots[0]).toEqual({ free: true });
  expect(await rows.adopt(COPY)).toBe(true);
  const privacy = await loadPrivacyState((await servedNodesStore(ctx, w.workspaceId, NO_BUCKET))!);
  const team = (path: string) => canSee(path, "team", privacy.rules, privacy.overrides);
  // The folder is the team's, and the first file with it: only the copy is closed.
  expect([team("1-projects/photo.png"), team(COPY.path)]).toEqual([true, false]);
  expect((await rows.besideOf(PHOTO))!.slots.slice(0, 2)).toEqual([{ free: false, key: COPY.key }, { free: true }]);
  // The name is taken now, so another version has to ask for the next one.
  expect(await rows.adopt({ ...COPY, noteId: PHOTO_ID.replace("c1", "c3"), key: idKeyFor(PHOTO_ID.replace("c1", "c3"), "a.png") })).toBe(false);
});
