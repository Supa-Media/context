/**
 * The workspace object's side of a storage move's catch-up (`moveCatchUp.ts`).
 *
 * A late version of a file that differs from the new bucket's is kept beside it. A file's bytes live at its id key and
 * its name is a row in the workspace's object, so keeping a version means a new file: its own id and key, and a row
 * named `<name> (saved during the move).ext` in the same folder. A copy with no row is a file nobody can open, which
 * would lose the late edit after all.
 *
 * The copy is the owner's alone: closed before its row exists, and taken by the object only as private, so a private
 * file's late version is never readable by anyone else, not even for a moment. They share it if they want to.
 */

import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { besideNames, noteIdOfKey, type CatchUpRows } from "./moveCatchUp";
import { objectPathOf } from "./nodes/objectFacts";
import { consoleWorkspaceClient } from "./workspaceObjects/door";

type Found = { rows?: { found?: boolean; key?: string | null }[]; behind?: boolean };
const rowsOf = (answer: unknown, asked: number) => {
  const { rows, behind } = (answer ?? {}) as Found;
  if (behind === true || !Array.isArray(rows) || rows.length !== asked) throw new Error("ROWS_NOT_SERVED");
  return rows;
};

/** What the passes ask of the workspace's object. Anything it can't answer throws: the next pass tries that file again. */
export function catchUpRows(ctx: ActionCtx, workspaceId: Id<"workspaces">): CatchUpRows {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "catch_up" });
  const object = () => {
    if (client === null) throw new Error("OBJECT_UNREACHABLE");
    return client;
  };
  return {
    async besideOf(key) {
      const noteId = noteIdOfKey(key);
      if (noteId === null) return null;
      const path = await objectPathOf(ctx, workspaceId, noteId, "file");
      if (path === null) return null;
      const names = besideNames(path);
      const [file, ...held] = rowsOf(await object().rows.indexKeys({ paths: [path, ...names] }), names.length + 1);
      if (file?.found !== true || file.key !== key) return null;
      return { path, slots: held.map((row) => (row.found === true ? { free: false, key: row.key ?? null } : { free: true })) };
    },
    async adopt({ path, noteId, key, etag, size }) {
      // Refused where a file has the name; said again, when a pass stopped between the two, it is the same answer.
      const closed = (await object().write.access({ path, kind: "file", base: "private", newOnly: true, actor: { role: "owner" } })) as { ok?: boolean };
      if (closed.ok !== true) return false;
      const made = (await object().write.adopt({ path, noteId, key, etag, size, at: Date.now(), tier: "private" })) as { adopted?: boolean };
      return made.adopted === true;
    },
  };
}
