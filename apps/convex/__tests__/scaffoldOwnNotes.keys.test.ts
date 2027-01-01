/** The notes Context writes itself, which its first layout leaves out (`lib/scaffold/ownNotes.ts`): the activity log and Tex's, and nothing of the person's. */

import { describe, expect, test } from "vitest";
import type { Id } from "../_generated/dataModel";
import { createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";
import type { ActionCtx } from "../_generated/server";
import { productNoteKeys } from "../functions/lib/scaffold/ownNotes";
import { bridge } from "./nodes/moveFixture.helpers";
import { rowsLayoutHooks } from "./standIn/consoleLayer.helpers";

async function seedRow(t: TestConvex, workspaceId: Id<"workspaces">, path: string, storageKey?: string) {
  await t.run((ctx) =>
    ctx.db.insert("nodes", {
      workspaceId,
      path,
      name: path.slice(path.lastIndexOf("/") + 1),
      kind: path.endsWith(".md") ? "file" : "folder",
      observedAt: 1,
      ...(storageKey === undefined ? {} : { storageKey, noteId: storageKey.slice("notes/".length, -".md".length), etag: "e" }),
    }),
  );
}

describe("the notes Context writes itself", () => {
  test("are the activity log and Tex's notes, by key", async () => {
    const t = setupTest();
    const workspaceId = await createWorkspace(t, await createUser(t, "own-keys@example.invalid"), "own-keys");
    await seedRow(t, workspaceId, "activity.md", "notes/a.md");
    await seedRow(t, workspaceId, "tex", undefined);
    await seedRow(t, workspaceId, "tex/about.md", "notes/b.md");
    await seedRow(t, workspaceId, "texts.md", "notes/c.md");
    await seedRow(t, workspaceId, "inbox/mine.md", "notes/d.md");
    const ctx = bridge(t as never) as ActionCtx;
    const keys = await productNoteKeys(ctx, workspaceId, rowsLayoutHooks(ctx, workspaceId).lookupRead);
    expect([...keys].sort()).toEqual(["activity.md", "notes/a.md", "notes/b.md"]);
  });
});
