/**
 * The `access.md` of a "Download as folders" archive (`functions/exportAccess.ts`), read from the workspace's object:
 * a setting changed there is in it though Convex's own rows never heard of it, a member is told of nothing they cannot
 * open and of no names, and an object that cannot answer fails the download.
 *
 * Sabotage: list every row without `visible` and "a member" fails; answer an empty list for an object that is away and
 * the last case fails. Every value is fake.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { workspaceAccess } from "../../mcp/src/workspaceStore/accessRows.js";
import { workspaceMembers } from "../../mcp/src/workspaceStore/members.js";
import { memberRowGrants } from "../../mcp/src/workspaceStore/rowNames.js";
import { sharedFolders, type Person } from "./sharedFolders.helpers";

vi.setConfig({ testTimeout: 90_000 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

interface Held {
  sql: Parameters<typeof workspaceAccess>[0];
  rows: Parameters<typeof memberRowGrants>[2];
  access?: ReturnType<typeof workspaceAccess>;
  members?: ReturnType<typeof workspaceMembers>;
}

/** The shared folders, their object holding its own access rows as a real one does. */
async function folders() {
  const f = await sharedFolders();
  const held = f.stores.get(`workspace:${f.workspaceId}`) as Held;
  held.access = workspaceAccess(held.sql);
  held.members = workspaceMembers(held.sql, { rowGrants: memberRowGrants(held.sql, held.access, held.rows) as never });
  const member = (who: Person, role: string) => ({ userId: String(f.people[who]), personalWorkspaceId: `${who}-home`, role, groups: [], groupIds: [], at: 1 });
  held.members.put("members", [member("owner", "owner"), member("ann", "editor"), member("ben", "editor"), member("cal", "editor")]);
  await f.t.run(async (ctx) => {
    await ctx.db.insert("workspaceObjectOutbox", { workspaceId: f.workspaceId, nodeIds: [], all: true, access: true, at: Date.now() });
  });
  await f.settle();
  return f;
}

const listOf = async (f: Awaited<ReturnType<typeof sharedFolders>>, who: Person, folder = "") =>
  (await f.as(who).action(api.functions.exportAccess.exportAccess, { workspaceId: f.workspaceId, folder })).access.split("\n").filter((line: string) => line.startsWith("- "));

describe("access.md", () => {
  test("an owner's names who each row is shared with, and one folder's archive holds that folder's alone", async () => {
    const f = await folders();
    const lines = await listOf(f, "owner");
    expect(lines).toContain("- open/ — team");
    expect(lines).toContain("- held/ — private");
    expect(lines).toContain("- outside/ — private, plus guest@example.invalid (view)");
    expect(await listOf(f, "owner", "open")).toEqual(["- open/ — team", expect.stringMatching(/^- open\/for-ann\.md — private, plus .+ \(edit\)$/)]);
  });

  test("a member is told of what they can open, and of no names", async () => {
    const f = await folders();
    const ben = await listOf(f, "ben");
    expect(ben).toContain("- open/ — team");
    expect(ben).toContain("- pair/ — private, plus 2 named people or groups");
    expect(ben.join("\n")).not.toMatch(/held|just|owners|for-ann|guest/);
    // A folder that is closed to Ann, for the one note in it she was given.
    expect((await listOf(f, "ann")).join("\n")).toMatch(/held\/ — private\n- held\/box\/for-ann\.md — private, plus 1 named person or group/);
  });

  test("an object that is away fails the download, never a list from Convex's rows", async () => {
    const f = await folders();
    vi.stubEnv("STORAGE_MOVER_ORIGIN", "");
    await expect(listOf(f, "owner")).rejects.toThrow("Could not read who can see what");
  });
});
