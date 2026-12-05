/**
 * Nobody but the person, and Tex acting for them, writes in their Tex folder (Architect, 2026-11-30): an edit grant on
 * the Tex folder or anything inside it is refused where the control plane writes a row's list (`setAccessRow`,
 * `packages/shared/src/texFolderEdit.cjs`). A read grant there stays the owner's choice, and a shared workspace's
 * `tex/` folder is nobody's Tex folder. A team base there is refused too, since a personal workspace's editors write
 * what is open to the team; the person's own history file, read only, is the one exception (owner, 2026-11-04).
 *
 * Sabotage: `texFolderEditRefused` answering false makes "an edit grant ... is refused" fail.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { setAccessRow } from "../functions/lib/nodes/setAccess";
import { nodeAt } from "../functions/lib/nodes/paths";
import { api } from "../_generated/api";
import { addMember, asUser, createUser, createWorkspace, seedTreeRows, setupTest, type TestConvex } from "./fixtures.helpers";
import { DAILY, DAILY_TEXT, routineFixture, signal } from "./routines.helpers";
import { drain, setHome, world } from "./workspaceObjectWorld.helpers";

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

describe("edit grants made before the guard", () => {
  test("are counted on a dry run, then taken away with read grants kept; nothing outside the Tex folder is touched", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const other = await createUser(t, "other@example.com");
    const reader = await createUser(t, "reader@example.com");
    const ws = await createWorkspace(t, owner, "texedit-sweep", { kind: "personal" });
    await seedTreeRows(t, ws, ["tex/", "tex/heartbeat.md", "projects/", "projects/plan.md"]);
    // As if made before the guard: straight into the table, an edit and a read grant on a Tex note, and an edit grant elsewhere.
    await t.run(async (ctx) => {
      const heartbeat = await nodeAt(ctx.db, ws, "tex/heartbeat.md");
      const plan = await nodeAt(ctx.db, ws, "projects/plan.md");
      for (const [node, userId, role] of [[heartbeat!, other, "edit"], [heartbeat!, reader, "view"], [plan!, other, "edit"]] as const) {
        await ctx.db.insert("nodeAccess", { workspaceId: ws, nodeId: node._id, granteeKind: "user", granteeUserId: userId, role, source: "owner", at: 1 });
      }
      await ctx.db.patch(heartbeat!._id, { access: { base: "private" } });
      // A team base on the Tex folder itself, and an edit grant on the root folder above it.
      const tex = await nodeAt(ctx.db, ws, "tex");
      await ctx.db.patch(tex!._id, { access: { base: "team" } });
    });
    const count = () => t.query(internal.functions.texFolderEditGrants.sweep, {});
    expect(await count()).toMatchObject({ found: 1, teamBases: 1, teamOther: 1, above: 0, done: true });
    // Revoking edit grants leaves team bases alone; those are narrowed on their own, with the object told first.
    expect(await t.action(internal.functions.texFolderEditRevoke.revoke, {})).toMatchObject({ workspaces: 1, revoked: 1, failed: 0, done: true });
    expect(await count()).toMatchObject({ found: 0, teamBases: 1 });
    expect(await t.run(async (ctx) => (await nodeAt(ctx.db, ws, "tex"))?.access?.base)).toBe("team");
    expect(await t.action(internal.functions.texFolderTeamNarrow.narrow, {})).toMatchObject({ narrowed: 1, failed: 0 });
    expect(await count()).toMatchObject({ found: 0, teamBases: 0 });
    expect(await t.run(async (ctx) => (await nodeAt(ctx.db, ws, "tex"))?.access?.base)).toBe("private");
    // A second run finds nothing to take away.
    expect(await t.action(internal.functions.texFolderEditRevoke.revoke, {})).toMatchObject({ workspaces: 0, revoked: 0 });
    const roles = await t.run(async (ctx) => (await ctx.db.query("nodeAccess").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).collect()).map((grant) => `${grant.granteeUserId === reader ? "reader" : "other"}:${grant.role}`).sort());
    expect(roles).toEqual(["other:edit", "reader:view"]);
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

describe("an edit grant above the Tex folder", () => {
  test("is counted by personal workspace, and left alone", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const other = await createUser(t, "other@example.com");
    const ws = await createWorkspace(t, owner, "texedit-above", { kind: "personal" });
    await seedTreeRows(t, ws, ["areas/", "areas/tex/", "areas/tex/heartbeat.md"]);
    await t.run(async (ctx) => {
      const folder = await nodeAt(ctx.db, ws, "areas/tex");
      await ctx.db.patch(folder!._id, { role: "tex" });
      const areas = await nodeAt(ctx.db, ws, "areas");
      await ctx.db.insert("nodeAccess", { workspaceId: ws, nodeId: areas!._id, granteeKind: "user", granteeUserId: other, role: "edit", source: "owner", at: 1 });
    });
    expect(await t.query(internal.functions.texFolderEditGrants.sweep, {})).toMatchObject({ found: 0, above: 1 });
    expect(await t.action(internal.functions.texFolderEditRevoke.revoke, {})).toMatchObject({ workspaces: 0, revoked: 0 });
    expect(await t.run(async (ctx) => (await ctx.db.query("nodeAccess").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).collect()).length)).toBe(1);
  });
});

describe("team bases described for a privacy call", () => {
  test("the sweep says where each sits and who can write or read it, never the rest of its path", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const editor = await createUser(t, "editor@example.com");
    const member = await createUser(t, "member@example.com");
    const ws = await createWorkspace(t, owner, "texedit-detail", { kind: "personal" });
    await addMember(t, ws, editor, "editor", owner);
    await addMember(t, ws, member, "member", owner);
    await seedTreeRows(t, ws, ["tex/", "tex/instructions.md", "tex/routines/", "tex/routines/call-mom.md"]);
    await t.run(async (ctx) => {
      for (const path of ["tex", "tex/instructions.md", "tex/routines/call-mom.md"]) {
        const row = await nodeAt(ctx.db, ws, path);
        await ctx.db.patch(row!._id, { access: { base: "team" } });
      }
    });
    const dry = await t.query(internal.functions.texFolderEditGrants.sweep, {});
    expect(dry).toMatchObject({ teamBases: 3, teamOther: 2 });
    const people = { writers: 1, readers: 1 };
    expect(dry.teamDetail).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ at: "(the Tex folder)", depth: 0, kind: "folder", ...people, coversInstructions: true, coversLedger: true }),
        expect.objectContaining({ at: "instructions.md", depth: 1, kind: "file", ...people, coversInstructions: true, coversLedger: false }),
        expect.objectContaining({ at: "other", depth: 2, kind: "file", ...people, coversInstructions: false, coversLedger: false }),
      ]),
    );
    // Each carries a trace: the notes home, the object's last write, and the last audit events on its path, no path.
    for (const detail of dry.teamDetail) expect(detail.trace).toMatchObject({ home: "bucket", objectAtAgoSec: null, recent: expect.any(Array), placed: "same" });
    expect(JSON.stringify(dry.teamDetail)).not.toContain("call-mom");
  });

  test("a team base on a person's own file or folder is labelled 'other', and its name never appears in the answer", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const member = await createUser(t, "member@example.com");
    const ws = await createWorkspace(t, owner, "texedit-names", { kind: "personal" });
    await addMember(t, ws, member, "member", owner);
    await seedTreeRows(t, ws, ["tex/", "tex/call-mom.md", "tex/my-trip/", "tex/my-trip/notes.md"]);
    await t.run(async (ctx) => {
      for (const path of ["tex/call-mom.md", "tex/my-trip/notes.md"]) {
        const row = await nodeAt(ctx.db, ws, path);
        await ctx.db.patch(row!._id, { access: { base: "team" } });
      }
    });
    const dry = await t.query(internal.functions.texFolderEditGrants.sweep, {});
    expect(dry).toMatchObject({ teamBases: 2, teamOther: 2 });
    expect(dry.teamDetail).toEqual([
      expect.objectContaining({ at: "other", depth: 1, kind: "file" }),
      expect.objectContaining({ at: "other", depth: 2, kind: "file" }),
    ]);
    const answer = JSON.stringify(dry);
    for (const name of ["call-mom", "my-trip", "notes"]) expect(answer).not.toContain(name);
  });
});

describe("team bases set private with the object told first", () => {
  test("the marked narrowing sets every Tex-folder team base private and leaves other team bases alone", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const ws = await createWorkspace(t, owner, "texedit-narrow", { kind: "personal" });
    await seedTreeRows(t, ws, ["tex/", "tex/transcripts/", "tex/transcripts/one.md", "projects/", "projects/plan.md"]);
    await t.run(async (ctx) => {
      for (const path of ["tex/transcripts/one.md", "tex", "projects/plan.md"]) {
        const row = await nodeAt(ctx.db, ws, path);
        await ctx.db.patch(row!._id, { access: { base: "team" } });
      }
    });
    expect(await t.action(internal.functions.texFolderTeamNarrow.narrow, {})).toMatchObject({ workspaces: 1, narrowed: 2, failed: 0, done: true });
    expect(await t.query(internal.functions.texFolderEditGrants.sweep, {})).toMatchObject({ teamBases: 0 });
    expect(await t.run(async (ctx) => (await nodeAt(ctx.db, ws, "projects/plan.md"))?.access?.base)).toBe("team");
    // A second run finds nothing to do.
    expect(await t.action(internal.functions.texFolderTeamNarrow.narrow, {})).toMatchObject({ workspaces: 0, narrowed: 0 });
  });
});

describe("tracing who put a team base back", () => {
  test("names the last access writes on the path by action, client and age, never the path", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const ws = await createWorkspace(t, owner, "texedit-trace", { kind: "personal" });
    await seedTreeRows(t, ws, ["tex/", "tex/transcripts/", "tex/transcripts/day.md"]);
    const now = Date.now();
    await t.run(async (ctx) => {
      const row = await nodeAt(ctx.db, ws, "tex/transcripts/day.md");
      await ctx.db.patch(row!._id, { access: { base: "team" }, objectAt: now - 30_000 });
      await ctx.db.insert("auditEvents", { workspaceId: ws, actorClientId: "some_writer", action: "access.set", paths: ["tex/transcripts/day.md"], at: now - 60_000 });
      await ctx.db.insert("auditEvents", { workspaceId: ws, actorClientId: "other_writer", action: "note.write", paths: ["projects/plan.md"], at: now - 10_000 });
    });
    const dry = await t.query(internal.functions.texFolderEditGrants.sweep, {});
    const [detail] = dry.teamDetail;
    expect(detail.trace?.home).toBe("bucket");
    expect(detail.trace?.objectAtAgoSec).toBeGreaterThanOrEqual(29);
    expect(detail.trace?.recent).toEqual([{ action: "access.set", clientId: "some_writer", agoSec: expect.any(Number) }]);
    expect(JSON.stringify(dry.teamDetail)).not.toContain("day.md");
  });
});

describe("a team base whose stored path its parents no longer spell", () => {
  test("is judged at its live path, and the marked narrowing sets the row itself private", async () => {
    // Paths built from parents, as a workspace whose readers build them (`pathsBuilt`).
    const before = process.env.CONTEXT_TREE_PATHS;
    process.env.CONTEXT_TREE_PATHS = "built";
    try {
      const t = setupTest();
      const owner = await createUser(t, "owner@example.com");
      const ws = await createWorkspace(t, owner, "texedit-stale", { kind: "personal" });
      await seedTreeRows(t, ws, ["tex/", "tex/transcripts/", "tex/transcripts/day.md"]);
      const id = await t.run(async (ctx) => {
        const row = await nodeAt(ctx.db, ws, "tex/transcripts/day.md");
        // The stored path is stale: the parents still spell day.md.
        await ctx.db.patch(row!._id, { access: { base: "team" }, path: "tex/transcripts/old.md" });
        return row!._id;
      });
      const dry = await t.query(internal.functions.texFolderEditGrants.sweep, {});
      expect(dry.teamBases).toBe(1);
      expect(await t.action(internal.functions.texFolderTeamNarrow.narrow, {})).toMatchObject({ narrowed: 1, failed: 0 });
      expect(await t.run(async (ctx) => (await ctx.db.get(id))?.access?.base)).not.toBe("team");
      expect(await t.query(internal.functions.texFolderEditGrants.sweep, {})).toMatchObject({ teamBases: 0 });
    } finally {
      if (before === undefined) delete process.env.CONTEXT_TREE_PATHS;
      else process.env.CONTEXT_TREE_PATHS = before;
    }
  });
});

describe("a team row whose stale stored path says the Tex folder but which lives elsewhere", () => {
  test("is not a Tex-folder team base, and nothing narrows it", async () => {
    const before = process.env.CONTEXT_TREE_PATHS;
    process.env.CONTEXT_TREE_PATHS = "built";
    try {
      const t = setupTest();
      const owner = await createUser(t, "owner@example.com");
      const ws = await createWorkspace(t, owner, "texedit-moved", { kind: "personal" });
      await seedTreeRows(t, ws, ["tex/", "tex/transcripts/", "projects/", "projects/kept.md"]);
      const id = await t.run(async (ctx) => {
        const row = await nodeAt(ctx.db, ws, "projects/kept.md");
        // As production held: the stored path still names the Tex folder, the parents put the row in projects/.
        await ctx.db.patch(row!._id, { access: { base: "team" }, path: "tex/transcripts/kept.md" });
        return row!._id;
      });
      expect(await t.query(internal.functions.texFolderEditGrants.sweep, {})).toMatchObject({ teamBases: 0, teamOther: 0 });
      expect(await t.action(internal.functions.texFolderTeamNarrow.narrow, {})).toMatchObject({ workspaces: 0, narrowed: 0 });
      expect(await t.run(async (ctx) => (await ctx.db.get(id))?.access?.base)).toBe("team");
    } finally {
      if (before === undefined) delete process.env.CONTEXT_TREE_PATHS;
      else process.env.CONTEXT_TREE_PATHS = before;
    }
  });
});

/** Takes the edit grants in every Tex folder away, as the workflow's real run does. */
const revokeAll = (t: TestConvex) => t.action(internal.functions.texFolderEditRevoke.revoke, {});

describe("an edit grant on a row whose stored path its parents no longer spell", () => {
  test("is taken away at the row's live path, and the row now at its old stored path is not touched", async () => {
    const before = process.env.CONTEXT_TREE_PATHS;
    process.env.CONTEXT_TREE_PATHS = "built";
    try {
      const t = setupTest();
      const owner = await createUser(t, "owner@example.test");
      const other = await createUser(t, "other@example.test");
      const reader = await createUser(t, "reader@example.test");
      const ws = await createWorkspace(t, owner, "texedit-stale-grant", { kind: "personal" });
      await seedTreeRows(t, ws, ["tex/", "tex/moved.md", "tex/kept.md"]);
      const ids = await t.run(async (ctx) => {
        const moved = await nodeAt(ctx.db, ws, "tex/moved.md");
        const kept = await nodeAt(ctx.db, ws, "tex/kept.md");
        for (const [userId, role] of [[other, "edit"], [reader, "view"]] as const) {
          await ctx.db.insert("nodeAccess", { workspaceId: ws, nodeId: moved!._id, granteeKind: "user", granteeUserId: userId, role, source: "owner", at: 1 });
        }
        // The stored path is stale and names the other note; the parents still spell moved.md.
        await ctx.db.patch(moved!._id, { access: { base: "private" }, path: "tex/kept.md" });
        await ctx.db.patch(kept!._id, { access: { base: "private" } });
        return { moved: moved!._id, kept: kept!._id };
      });
      await revokeAll(t);
      const held = await t.run(async (ctx) => (await ctx.db.query("nodeAccess").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).collect()).map((grant) => `${grant.nodeId === ids.moved ? "moved" : "kept"}:${grant.granteeUserId === reader ? "reader" : "other"}:${grant.role}`).sort());
      // The edit grant is gone and the read grant stays, on the row that held them; the note now at the stale path gets nothing.
      expect(held).toEqual(["moved:reader:view"]);
      expect(await t.query(internal.functions.texFolderEditGrants.sweep, {})).toMatchObject({ found: 0 });
    } finally {
      if (before === undefined) delete process.env.CONTEXT_TREE_PATHS;
      else process.env.CONTEXT_TREE_PATHS = before;
    }
  });
});

describe("an edit grant in the Tex folder of a workspace whose rows live in its object", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  test("is taken away with the object told first, so the object cannot carry the old list back", async () => {
    const { t, workspaceId, ops } = await world();
    const other = await createUser(t, "other@example.test");
    await t.run(async (ctx) => await ctx.db.patch(workspaceId, { kind: "personal" }));
    await seedTreeRows(t, workspaceId, ["tex/", "tex/heartbeat.md"]);
    await t.run(async (ctx) => {
      const row = await nodeAt(ctx.db, workspaceId, "tex/heartbeat.md");
      await ctx.db.insert("nodeAccess", { workspaceId, nodeId: row!._id, granteeKind: "user", granteeUserId: other, role: "edit", source: "owner", at: 1 });
      await ctx.db.patch(row!._id, { access: { base: "private" } });
    });
    await setHome(t, workspaceId, "object");
    await t.run(async (ctx) => {
      const ids = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId)).collect()).map((row) => row._id);
      await ctx.db.insert("workspaceObjectOutbox", { workspaceId, nodeIds: ids, access: true, at: Date.now() });
    });
    await drain(t, workspaceId);
    const before = ops().length;
    await revokeAll(t);
    const order = ops().slice(before);
    // The mark opens in the object before Convex takes the change, and the change reaches the object under it.
    expect(order).toContain("ws.mark.open");
    expect(order.indexOf("ws.mark.open")).toBeLessThan(order.indexOf("ws.apply"));
    expect(await t.run(async (ctx) => await ctx.db.query("workspaceObjectUnmarked").collect())).toEqual([]);
    expect(await t.run(async (ctx) => await ctx.db.query("workspaceObjectMarks").collect())).toEqual([]);
    expect(await t.run(async (ctx) => (await ctx.db.query("nodeAccess").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).collect()).length)).toBe(0);
  });
});
