/**
 * The grants dry run (`functions/lib/grants/grantsParity.ts`, `workspaceObjectAccessParity.dryRun` with `grants`;
 * SUPA-93 step 2): for every person an object-home workspace's access set names, on every row naming them, Convex's
 * guest view against the object's. Proves: a pair both refuse, or both open alike, is equal; a pair only one side
 * opens, or that differs in path, kind, names or edit, is a difference named by kind; a pair the object declines is
 * skipped, never equal; a workspace with any difference is counted as differing; a person named by account and by
 * address is one person; an address nobody holds asks the object nothing; a workspace whose object refuses is counted
 * failed; a stopped copy is skipped as `skipped:copy-stale` without asking the object; and the rules comparison does
 * not run in this mode.
 *
 * Sabotage, each confirmed to fail here: `comparePair` answering `equal` when the object declines (the not-served
 * test fails), dropping the names comparison (the names case fails), counting a `skipped:` word as equal in
 * `dryRun` (the not-served test fails), and dropping the `copyStale` skip in `compareGrants` (both stopped-copy tests
 * fail: the stubbed one and the end-to-end dry run).
 */

import { describe, expect, test } from "vitest";
import { getFunctionName } from "convex/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { compareGrants, comparePair, granteesOf, grantsWord, type GrantCounts } from "../functions/lib/grants/grantsParity";
import { createUser, seedTreeRows } from "./fixtures.helpers";
import { putOnObject, stopTreeCopy } from "./treeCopyStop.helpers";
import { noteIdAt, setHome, world } from "./workspaceObjectWorld.helpers";

const VIEW = { path: "plans/a.md", kind: "file" as const, names: ["@#n1"], canEdit: false };
const SEEN = { served: true as const, view: { path: "plans/a.md", kind: "file", noteId: "n1", names: ["@#n1"], mayEdit: false } };

const counts = (part: Partial<GrantCounts>): GrantCounts => ({
  equal: 0,
  skipped: 0,
  "convex-only": 0,
  "object-only": 0,
  path: 0,
  kind: 0,
  names: 0,
  edit: 0,
  nobody: 0,
  reviewer: 0,
  open: 0,
  ...part,
});

describe("one grant compared", () => {
  test("both refusing, or both opening alike, is equal", () => {
    expect(comparePair(null, { served: true, view: null })).toBe("equal");
    expect(comparePair(VIEW, SEEN)).toBe("equal");
    // Names in another order are the same names.
    expect(comparePair({ ...VIEW, names: ["@#n2", "@#n1"] }, { served: true, view: { ...SEEN.view, names: ["@#n1", "@#n2"] } })).toBe("equal");
  });

  test("an object that declines is skipped, never equal", () => {
    expect(comparePair(null, { served: false })).toBe("skipped");
    expect(comparePair(VIEW, { served: false })).toBe("skipped");
  });

  test("a difference is named by kind", () => {
    expect(comparePair(VIEW, { served: true, view: null })).toBe("convex-only");
    expect(comparePair(null, SEEN)).toBe("object-only");
    expect(comparePair(VIEW, { served: true, view: { ...SEEN.view, path: "plans/b.md" } })).toBe("path");
    expect(comparePair(VIEW, { served: true, view: { ...SEEN.view, kind: "folder" } })).toBe("kind");
    expect(comparePair(VIEW, { served: true, view: { ...SEEN.view, names: ["@#n1", "@#n1!edit"] } })).toBe("names");
    expect(comparePair(VIEW, { served: true, view: { ...SEEN.view, mayEdit: true } })).toBe("edit");
  });

  test("a stopped copy is skipped without reading Convex's grant or asking the object", async () => {
    const asked: string[] = [];
    const ctx = {
      runQuery: async (ref: unknown) => {
        const name = getFunctionName(ref as never);
        asked.push(name);
        if (name === getFunctionName(internal.functions.jobPaths.carry)) return { stopped: true };
        throw new Error(`unexpected query ${name}`);
      },
    } as unknown as ActionCtx;
    const access = {
      rows: [{ token: "n1", kind: "file" as const, path: "plans/a.md", grantees: [{ kind: "user" as const, id: "u1", role: "view" as const }] }],
    };
    expect(await compareGrants(ctx, "workspace-made-up" as Id<"workspaces">, access)).toBe("skipped:copy-stale");
    expect(asked).toEqual(["functions/jobPaths:carry"]);
  });

  test("the workspace word: differences win over skips, skips over equal, and no grant at all is none", () => {
    expect(grantsWord(counts({}))).toBe("none");
    expect(grantsWord(counts({ equal: 3, reviewer: 1, open: 2 }))).toBe("equal 4 open:2");
    expect(grantsWord(counts({ equal: 3, skipped: 2 }))).toBe("skipped:not-served:2");
    expect(grantsWord(counts({ equal: 3, skipped: 2, names: 1, "convex-only": 2 }))).toBe("differs convex-only:2 names:1");
    expect(grantsWord(counts({ equal: 3 }), true)).toBe("skipped:too-many");
  });

  test("every person a row names by account or address, with each row's token; groups and links are not outsiders", () => {
    const found = granteesOf({
      rows: [
        { token: "n1", kind: "file", path: "a.md", grantees: [{ kind: "user", id: "u1", role: "view" }, { kind: "group", id: "g1", role: "view" } as never] },
        { token: "n2", kind: "file", path: "b.md", grantees: [{ kind: "user", id: "u1", role: "edit" }, { kind: "email", id: "x@example.test", role: "view" }] },
      ],
    });
    expect([...found.keys()].sort()).toEqual(["email:x@example.test", "user:u1"]);
    expect([...found.get("user:u1")!.tokens].sort()).toEqual(["n1", "n2"]);
  });
});

/** An outsider named on one note in an object-home workspace, by account and by their confirmed address. */
async function withOutsider() {
  const w = await world();
  const outsider = await createUser(w.t, "grants-parity-outsider@example.com");
  await seedTreeRows(w.t, w.workspaceId, ["plans/a.md"]);
  const noteId = (await noteIdAt(w.t, w.workspaceId, "plans/a.md")) as string;
  await w.t.run(async (ctx) => {
    const node = await ctx.db
      .query("nodes")
      .withIndex("by_workspace_path", (q) => q.eq("workspaceId", w.workspaceId).eq("path", "plans/a.md"))
      .first();
    const nodeId = node!._id;
    await ctx.db.insert("nodeAccess", { workspaceId: w.workspaceId, nodeId, granteeKind: "user", granteeUserId: outsider, role: "view", grantedBy: w.owner, at: 1, source: "owner" });
    await ctx.db.insert("nodeAccess", { workspaceId: w.workspaceId, nodeId, granteeKind: "email", granteeEmail: "grants-parity-outsider@example.com", role: "view", grantedBy: w.owner, at: 1, source: "owner" });
    // An address no account holds reaches nobody, on either side.
    await ctx.db.insert("nodeAccess", { workspaceId: w.workspaceId, nodeId, granteeKind: "email", granteeEmail: "nobody-holds-this@example.test", role: "view", grantedBy: w.owner, at: 1, source: "owner" });
  });
  await setHome(w.t, w.workspaceId, "object");
  return { ...w, outsider, noteId };
}

describe("the grants dry run over object-home workspaces", () => {
  test("a workspace with no outsider grant is counted equal as none, and the rules are not compared", async () => {
    const { t, workspaceId, ops } = await world();
    await seedTreeRows(t, workspaceId, ["plans/a.md"]);
    await setHome(t, workspaceId, "object");

    const result = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, { grants: true });

    expect(result).toMatchObject({ checked: 1, equal: 1, differs: 0, skipped: 0, failed: 0 });
    expect(result.rows).toEqual([expect.objectContaining({ workspaceId: String(workspaceId), grants: "none", member: "unchecked" })]);
    expect(ops()).not.toContain("ws.access.check");
    expect(ops()).not.toContain("ws.grants.view");
  });

  test("an object that does not judge the grant yet is counted skipped, asked once per person and row", async () => {
    // The world's object keeps no members or access set, so it answers `served: false`.
    const { t, ops } = await withOutsider();

    const result = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, { grants: true });

    expect(result).toMatchObject({ checked: 1, equal: 0, differs: 0, skipped: 1, failed: 0 });
    expect(result.rows[0].grants).toBe("skipped:not-served:1");
    // The account and the address are one person on one row; the address nobody holds asks nothing.
    expect(ops().filter((op) => op === "ws.grants.view")).toHaveLength(1);
  });

  test("an object that refuses the grant view is counted failed, by the error's name only", async () => {
    const { t, fail } = await withOutsider();
    fail(["ws.grants.view"]);

    const result = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, { grants: true });

    expect(result).toMatchObject({ checked: 1, failed: 1 });
    expect(result.rows[0]).toMatchObject({ grants: "unchecked", error: expect.any(String) });
    expect(result.rows[0].error).not.toContain("plans");
  });

  test("a stopped copy is skipped as copy-stale without asking the object for a grant view", async () => {
    const { t, workspaceId, ops } = await withOutsider();
    await putOnObject(t, workspaceId);
    await stopTreeCopy(t);

    const result = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, { grants: true });

    expect(result).toMatchObject({ checked: 1, equal: 0, differs: 0, skipped: 1, failed: 0 });
    expect(result.rows).toEqual([expect.objectContaining({ workspaceId: String(workspaceId), grants: "skipped:copy-stale", member: "unchecked" })]);
    expect(ops()).not.toContain("ws.grants.view");
  });

  test("the grants run takes no resync", async () => {
    const { t } = await world();
    await expect(t.action(internal.functions.workspaceObjectAccessParity.dryRun, { grants: true, resync: true })).rejects.toThrow();
  });
});

describe("the grants run names a reader by grantee, never by a token", () => {
  test("by account and by the one account an address answers to, with the same facts; nobody for an unknown one", async () => {
    const { t, workspaceId, outsider } = await withOutsider();
    const byAccount = await t.query(internal.functions.grantReader.readerOf, { grantee: { kind: "user", id: outsider }, workspaceId });
    const byAddress = await t.query(internal.functions.grantReader.readerOf, { grantee: { kind: "email", id: "grants-parity-outsider@example.com" }, workspaceId });
    expect(byAccount).toMatchObject({ userId: outsider, blocks: false, blocked: [], reviewer: false, workspace: true });
    expect(byAccount?.emails).toContain("grants-parity-outsider@example.com");
    expect(byAddress).toEqual(byAccount);
    expect(await t.query(internal.functions.grantReader.readerOf, { grantee: { kind: "email", id: "nobody-holds-this@example.test" }, workspaceId })).toBeNull();
    expect(await t.query(internal.functions.grantReader.readerOf, { grantee: { kind: "user", id: "not-an-id" }, workspaceId })).toBeNull();
  });

  test("no grantee, or a token beside one, is refused", async () => {
    const { t, workspaceId, outsider } = await withOutsider();
    await expect(t.query(internal.functions.grantReader.readerOf, { workspaceId } as never)).rejects.toThrow();
    await expect(
      t.query(internal.functions.grantReader.readerOf, { hashedAccessToken: "x", grantee: { kind: "user", id: outsider }, workspaceId } as never),
    ).rejects.toThrow();
  });
});
