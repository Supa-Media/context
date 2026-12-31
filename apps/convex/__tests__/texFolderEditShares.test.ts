/**
 * Nobody but the person, and Tex acting for them, writes in their Tex folder (Architect, 2026-11-30): an edit grant on
 * the Tex folder or anything inside it is refused where the control plane writes a row's list (`setAccessRow`,
 * `packages/shared/src/texFolderEdit.cjs`). A read grant there stays the owner's choice, and a shared workspace's
 * `tex/` folder is nobody's Tex folder. A team base there is refused too, since a personal workspace's editors write
 * what is open to the team; the person's own history file, read only, is the one exception (owner, 2026-11-04).
 *
 * Sabotage: `texFolderEditRefused` answering false makes "an edit grant ... is refused" fail.
 */
import { describe, expect, test } from "vitest";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { setAccessRow } from "../functions/lib/nodes/setAccess";
import { api } from "../_generated/api";
import {
  asUser,
  createUser,
  createWorkspace,
  seedTreeRows,
  setupTest,
  type TestConvex,
} from "./fixtures.helpers";
import { DAILY, DAILY_TEXT, routineFixture, signal } from "./routines.helpers";

async function listOn(t: TestConvex, workspaceId: Id<"workspaces">, owner: Id<"users">, path: string, userId: Id<"users">, role: "view" | "edit") {
  return await t.run(async (ctx) =>
    await setAccessRow(ctx as unknown as MutationCtx, { workspaceId, path, base: "private", grantees: [{ kind: "user", userId, role }], actor: { userId: owner, role: "owner" } }),
  );
}

describe("edit grants in a person's Tex folder", () => {
  test("an edit grant on the Tex folder or inside it is refused; a read grant, and an edit grant elsewhere, are not", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const other = await createUser(t, "other@example.com");
    const ws = await createWorkspace(t, owner, "texedit-owner", { kind: "personal" });
    await seedTreeRows(t, ws, ["tex/", "tex/heartbeat.md", "tex/routines/", "tex/routines/daily.md", "texts/", "texts/a.md"]);
    for (const path of ["tex", "tex/heartbeat.md", "tex/routines", "tex/routines/daily.md"]) {
      expect(await listOn(t, ws, owner, path, other, "edit"), path).toEqual({ ok: false, code: "FORBIDDEN" });
    }
    expect((await listOn(t, ws, owner, "tex/heartbeat.md", other, "view")).ok).toBe(true);
    expect((await listOn(t, ws, owner, "texts/a.md", other, "edit")).ok).toBe(true);
  });

  test("a shared workspace's tex folder is not a person's", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const other = await createUser(t, "other@example.com");
    const ws = await createWorkspace(t, owner, "texedit-team", { kind: "shared" });
    await seedTreeRows(t, ws, ["tex/", "tex/notes.md"]);
    expect((await listOn(t, ws, owner, "tex/notes.md", other, "edit")).ok).toBe(true);
  });
});

describe("a team base in a person's Tex folder", () => {
  test("is refused through the app's own visibility actions, so a workspace editor still cannot move a note in", async () => {
    const f = await routineFixture({ slug: "texteam" });
    f.backend.seed(DAILY, DAILY_TEXT);
    f.backend.seed("tex/about-me.md", "# About me\n");
    f.backend.seed("tex/history.ledger.json", '{"tex-history-view":1}');
    await signal(f.t, { workspaceId: f.workspaceId, userId: f.owner, paths: [DAILY] });
    await asUser(f.t, f.owner).action(api.functions.files.setDirectoryVisibility, { workspaceId: f.workspaceId, path: "routines", visibility: "team" });
    await expect(asUser(f.t, f.owner).action(api.functions.files.setDirectoryVisibility, { workspaceId: f.workspaceId, path: "tex", visibility: "team" })).rejects.toThrow();
    await expect(asUser(f.t, f.owner).action(api.functions.files.setNoteVisibility, { workspaceId: f.workspaceId, path: "tex/about-me.md", visibility: "team" })).rejects.toThrow();
    // The person's own history file may still be opened on its own.
    expect((await asUser(f.t, f.owner).action(api.functions.files.setNoteVisibility, { workspaceId: f.workspaceId, path: "tex/history.ledger.json", visibility: "team" })).visibility).toBe("team");
    await expect(asUser(f.t, f.editor).action(api.functions.files.moveEntry, { workspaceId: f.workspaceId, from: DAILY, to: "tex/routines/daily/standup.md" })).rejects.toThrow();
    // The same editor moves the same note elsewhere: the refusal above is the Tex folder's, not the note's.
    await asUser(f.t, f.editor).action(api.functions.files.moveEntry, { workspaceId: f.workspaceId, from: DAILY, to: "routines/weekly/standup.md" });
  });

  test("set straight on a row, pending or not, is refused; private stays the owner's to set", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const ws = await createWorkspace(t, owner, "texteam-rows", { kind: "personal" });
    await seedTreeRows(t, ws, ["tex/", "tex/heartbeat.md"]);
    const base = (path: string, value: "team" | "private") => t.run(async (ctx) => await setAccessRow(ctx as unknown as MutationCtx, { workspaceId: ws, path, base: value, actor: { userId: owner, role: "owner" } }));
    for (const path of ["tex", "tex/heartbeat.md", "tex/instructions.md"]) expect(await base(path, "team"), path).toEqual({ ok: false, code: "FORBIDDEN" });
    expect((await base("tex/heartbeat.md", "private")).ok).toBe(true);
  });
});
