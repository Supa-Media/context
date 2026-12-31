/**
 * What the control plane still does for a note in the trash (`functions/trashedNotes.ts`): asks the workspace object,
 * reads the text at the key it names, and answers installed apps' old query.
 *
 * Who may see one, and where it went, is the object's (`apps/mcp/test/trashListRoute.test.mjs`); the two together over
 * a real object: `objectMoves.test.ts`.
 *
 * Sabotage (checked): treat an unserved answer as "never trashed" and the silent object's case fails; drop
 * `needsNoRules` and the old query tells a member; drop the trash name check and another note's name is accepted.
 */

import { describe, expect, test } from "vitest";
import { api, internal } from "../../_generated/api";
import { readTrashedText } from "../../functions/lib/fileOps/trashedReading";
import { trashRows, whereTrashed } from "../rowEdits.helpers";
import { keyedFixture, rowOf } from "./keyedFixture.helpers";
import { fixture, type Fixture } from "./moveFixture.helpers";

const NOTE = "1-projects/launch/brief.md";
const TRASH = `.context/trash/2026-10-14T05-00-00-000Z/${NOTE}`;

test("the text is read at the note's own key, and only by a trash name that is this note's", async () => {
  const f = await keyedFixture();
  const path = "1-projects/keep.md";
  const trash = await trashRows(f.t, f.ws, path);
  const key = (await rowOf(f, trash)).storageKey!;
  expect(key).toMatch(/^notes\/.+\.md$/);
  expect((await readTrashedText(f.store, { path, trash, key })).text).toBe(`bytes of ${path}\n`);
  for (const other of [TRASH, path, `.context/trash/${path}`]) {
    await expect(readTrashedText(f.store, { path, trash: other, key })).rejects.toMatchObject({ code: "FILE_NOT_FOUND" });
  }
});

test("an object that does not answer is not a note that was never trashed", async () => {
  const f = await keyedFixture();
  // No storage yet: nothing was ever trashed.
  expect(await whereTrashed(f.owner, f.ws, NOTE)).toBeNull();
  await f.t.run(async (ctx) => await ctx.db.insert("workspaceObjectHomes", { workspaceId: f.ws, home: "object", since: 0 }));
  await expect(whereTrashed(f.owner, f.ws, NOTE)).rejects.toMatchObject({ data: { code: "CONFLICT" } });
});

describe("an installed app from before asks the query", () => {
  test("its owner is answered, and a member is told nothing", async () => {
    const f = await fixture("s3");
    await f.t.mutation(internal.functions.audit.recordEvent, {
      workspaceId: f.ws,
      actorUserId: f.ownerId,
      action: "file.archive",
      paths: [NOTE, TRASH],
      details: { files: 1, recoverable: true, trash: true },
    });
    const old = (who: Fixture["owner"]) => who.query(api.functions.trashedNotes.trashedNote, { workspaceId: f.ws, path: NOTE });
    expect(await old(f.owner)).toMatchObject({ trash: TRASH, byYou: true });
    expect(await old(f.member)).toBeNull();
  });
});
