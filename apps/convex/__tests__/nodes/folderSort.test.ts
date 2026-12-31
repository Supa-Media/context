import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { keyedFixture, rowOf } from "./keyedFixture.helpers";
import { withSession } from "../session.helpers";
import { listFolderAs } from "../listing.helpers";

// What a listing says of a folder's Sort setting and of custom order (owner, 2026-11-04;
// setting them is `arrangeInObject.test.ts`;
// `docs/decisions/app-and-console/folder-sort.md`).

type Entry = { kind: string; name: string; path: string; order?: number; createdAt?: number; sort?: string };

async function listing(f: Awaited<ReturnType<typeof keyedFixture>>, path: string, who = f.owner) {
  const answer = await listFolderAs(who, { workspaceId: f.ws, path });
  expect(answer).not.toBeNull();
  return answer as { sort?: string; entries: Entry[] };
}

async function editor(f: Awaited<ReturnType<typeof keyedFixture>>) {
  const id = await f.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email: "editor@example.test", emailVerificationTime: Date.now() } as never);
    await ctx.db.insert("workspaceMembers", { workspaceId: f.ws, userId, role: "editor", joinedAt: Date.now() });
    return userId;
  });
  return withSession(f.t, id);
}

/** A folder's setting, on its row. */
async function sortBy(f: Awaited<ReturnType<typeof keyedFixture>>, folder: string, sort: string): Promise<void> {
  const id = (await rowOf(f, folder))._id as Id<"nodes">;
  await f.t.run(async (ctx) => await ctx.db.patch(id, { sort }));
}

describe("folder Sort setting", () => {
  test("a folder's setting is on its row, listed on it, and drawn by the folders beneath it", async () => {
    const f = await keyedFixture();
    await sortBy(f, "1-projects", "edited-desc");
    const root = await listing(f, "");
    expect(root.entries.find((entry) => entry.path === "1-projects")?.sort).toBe("edited-desc");
    expect((await listing(f, "1-projects")).sort).toBe("edited-desc");
    // `launch` has none of its own, so it draws by the nearest folder above it.
    expect((await listing(f, "1-projects/launch")).sort).toBe("edited-desc");

    // Custom order is what was dragged in that one folder: it is never passed down.
    await sortBy(f, "1-projects/launch", "custom");
    expect((await listing(f, "1-projects/launch")).sort).toBe("custom");
    expect((await listing(f, "1-projects/launch/sub")).sort).toBe("edited-desc");
  });

  test("every row says when it was made", async () => {
    const f = await keyedFixture();
    const entries = (await listing(f, "1-projects")).entries;
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) expect(typeof entry.createdAt).toBe("number");
  });

  test("the top level's setting is the workspace's, read by its members only", async () => {
    const f = await keyedFixture();
    expect(await f.member.query(api.functions.folderSort.workspaceSort, { workspaceId: f.ws })).toBeNull();
    await f.owner.action(api.functions.folderSort.set, { workspaceId: f.ws, folder: "", sort: "name-desc" });
    expect(await f.member.query(api.functions.folderSort.workspaceSort, { workspaceId: f.ws })).toBe("name-desc");
    const stranger = await f.t.run(async (ctx) => await ctx.db.insert("users", { email: "x@example.test", emailVerificationTime: 1 } as never));
    expect(await withSession(f.t, stranger).query(api.functions.folderSort.workspaceSort, { workspaceId: f.ws })).toBeNull();
    // Cleared with null: back to the order with no setting.
    await f.owner.action(api.functions.folderSort.set, { workspaceId: f.ws, folder: "", sort: null });
    expect(await f.owner.query(api.functions.folderSort.workspaceSort, { workspaceId: f.ws })).toBeNull();
  });

  test("a listing of a hidden folder says nothing of its setting", async () => {
    const f = await keyedFixture();
    await sortBy(f, "1-projects/secret", "custom");
    const writer = await editor(f);
    const hidden = await listing(f, "1-projects/secret", writer);
    expect(hidden.sort).toBeUndefined();
    expect(hidden.entries).toEqual([]);
  });
});

describe("notes in custom order", () => {
  test("the listing carries the order on the rows of notes and folders", async () => {
    const f = await keyedFixture();
    for (const [order, path] of ["1-projects/keep.md", "1-projects/launch"].entries()) {
      const id = (await rowOf(f, path))._id as Id<"nodes">;
      await f.t.run(async (ctx) => await ctx.db.patch(id, { order: order * 10 }));
    }
    const entries = (await listing(f, "1-projects")).entries;
    expect(entries.find((entry) => entry.path === "1-projects/keep.md")?.order).toBe(0);
    expect(entries.find((entry) => entry.path === "1-projects/launch")?.order).toBe(10);
  });
});
