/**
 * The access dry run (`functions/workspaceObjectAccessParity.ts`) against real workspace objects, through the same
 * door and object the push tests use (`workspaceObjectWorld.helpers.ts`). It changes nothing: it asks each object-home
 * workspace to render its rules from the access set Convex sends and compare.
 *
 * Sabotage, to confirm these fail: count a workspace whose call threw as equal, or stop the page at the first failure.
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { heldDetail } from "../functions/workspaceObjectAccessParity";
import type { Id } from "../_generated/dataModel";
import { workspaceAccess } from "../../mcp/src/workspaceStore/accessRows.js";
import { workspaceRows } from "../../mcp/src/workspaceStore/rows.js";
import { workspaceMarks } from "../../mcp/src/workspaceStore/marks.js";
import { texObjects } from "../../mcp/src/texStore/objects.js";
import { createWorkspace, createUser, seedTreeRows } from "./fixtures.helpers";
import { drain, durableSql, outbox, setFolder, setHome, world } from "./workspaceObjectWorld.helpers";

/**
 * The object the door opens for a workspace, with the access rows the dry run asks (`ws.access.check` answers only
 * from a store that keeps them). The push harness (`workspaceObjectWorld.helpers.ts`) opens stores without them.
 */
function objectWithAccess(stores: Map<string, unknown>, workspaceId: Id<"workspaces">) {
  const sql = durableSql();
  stores.set(`workspace:${workspaceId}`, {
    rows: workspaceRows(sql),
    objects: texObjects(sql),
    marks: workspaceMarks(sql),
    access: workspaceAccess(sql),
    transact: (work: () => unknown) => sql.transact(work),
  });
}

type HeldStore = { access: ReturnType<typeof workspaceAccess>; transact: (work: () => unknown) => unknown };

/**
 * Hold Convex's own access set in the object, as a push does (`ws.apply` with `access`), so the dry run's held-set
 * comparison has rows to render. `change` alters the held copy only: a held set Convex's rules no longer match.
 */
async function holdConvexSet(
  t: Awaited<ReturnType<typeof world>>["t"],
  stores: Map<string, unknown>,
  workspaceId: Id<"workspaces">,
  change: (set: { version: number; rows: { base: string | null }[] }) => void = () => {},
) {
  const set = structuredClone(await t.query(internal.functions.nodesPrivacy.accessSet, { workspaceId })) as {
    version: number;
    rows: { base: string | null }[];
  };
  change(set);
  const store = stores.get(`workspace:${workspaceId}`) as HeldStore;
  store.transact(() => store.access.put(set));
}

describe("the workspace object's access dry run", () => {
  test("an object-home workspace whose object renders the same rules is counted equal", async () => {
    const { t, owner, workspaceId, stores } = await world();
    objectWithAccess(stores, workspaceId);
    await seedTreeRows(t, workspaceId, ["plans/a.md"]);
    await setFolder(t, workspaceId, owner, "plans", "team");
    await setHome(t, workspaceId, "object");
    await holdConvexSet(t, stores, workspaceId);

    const result = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, {});

    expect(result).toMatchObject({ checked: 1, equal: 1, differs: 0, skipped: 0, failed: 0, next: null });
    expect(result.rows).toEqual([
      expect.objectContaining({
        workspaceId: String(workspaceId),
        member: "equal",
        guest: "equal",
        setup: "equal",
        chat: "equal",
        chatView: "equal",
        held: "equal",
      }),
    ]);
  });

  test("an object whose held set renders other rules than Convex's is counted as differing, by audience", async () => {
    const { t, owner, workspaceId, stores } = await world();
    objectWithAccess(stores, workspaceId);
    await seedTreeRows(t, workspaceId, ["plans/a.md"]);
    await setFolder(t, workspaceId, owner, "plans", "team");
    await setHome(t, workspaceId, "object");
    // The held copy says the team folder is private: what the binding would judge by is not what Convex renders.
    await holdConvexSet(t, stores, workspaceId, (set) => {
      for (const row of set.rows) if (row.base === "team") row.base = "private";
    });

    const result = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, {});

    expect(result).toMatchObject({ checked: 1, equal: 0, differs: 1, failed: 0 });
    expect(result.rows[0]).toMatchObject({ member: "equal", guest: "equal" });
    expect(result.rows[0].held).toMatch(/^differs .*member/);
    // Pushed, never minted here: a push at a later version can level it.
    expect(result.rows[0].heldDetail).toMatch(/^minted:none rows:(\d+)\/\1 pending:0\/0 member f:/);
  });

  test("a held set the object minted itself at Convex's version says so, and resync pushes Convex's set above it", async () => {
    const { t, owner, workspaceId, stores } = await world();
    objectWithAccess(stores, workspaceId);
    await seedTreeRows(t, workspaceId, ["plans/a.md"]);
    await setFolder(t, workspaceId, owner, "plans", "team");
    await setHome(t, workspaceId, "object");
    await holdConvexSet(t, stores, workspaceId);
    // The object's own access write at Convex's current version, whose Convex side came out otherwise.
    const store = stores.get(`workspace:${workspaceId}`) as unknown as HeldStore;
    const held = store.access.set() as { version: number; rows: { token: string; kind: string; path: string; base: string | null; grantees: unknown[] }[] };
    const row = held.rows.find((entry) => entry.base === "team");
    if (row === undefined) throw new Error("the fixture holds a team row");
    store.transact(() => store.access.writeRecord({ ...row, base: "private" }, held.version));

    const result = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, { resync: true });

    expect(result).toMatchObject({ checked: 1, differs: 1, failed: 0 });
    expect(result.rows[0].held).toMatch(/^differs .*member/);
    expect(result.rows[0].heldDetail).toMatch(/^minted:same /);
    // Convex's set went one version up before the push, so the object takes it over its own: equal once it lands.
    expect(result.resynced).toBe(1);
    await drain(t, workspaceId);
    const after = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, {});
    expect(after).toMatchObject({ checked: 1, equal: 1, differs: 0, skipped: 0, failed: 0 });
    expect(after.rows[0]).toMatchObject({ held: "equal" });
  });

  test("heldDetail is only given for a differing held set", () => {
    const convex = { version: 4, rows: 2, pending: 0 };
    expect(heldDetail({ version: 4, audiences: {} }, "equal", convex)).toBeUndefined();
    expect(heldDetail(undefined, "absent", convex)).toBeUndefined();
    const differ = { missing: 0, extra: 1, differs: 2 };
    const same = { missing: 0, extra: 0, differs: 0 };
    expect(
      heldDetail(
        { version: 4, minted: 3, rows: 3, pending: 1, audiences: { member: { equal: false, folders: differ, notes: same }, setup: { equal: true } } },
        "differs member",
        convex,
      ),
    ).toBe("minted:older rows:3/2 pending:1/0 member f:0/1/2 n:0/0/0");
  });

  test("an object that holds no set yet is counted skipped, never equal", async () => {
    const { t, owner, workspaceId, stores } = await world();
    objectWithAccess(stores, workspaceId);
    await seedTreeRows(t, workspaceId, ["plans/a.md"]);
    await setFolder(t, workspaceId, owner, "plans", "team");
    await setHome(t, workspaceId, "object");

    const result = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, {});

    expect(result).toMatchObject({ checked: 1, equal: 0, differs: 0, skipped: 1, failed: 0 });
    expect(result.rows[0]).toMatchObject({ member: "equal", held: "skipped:none" });
  });

  test("a held set at another version says which way, and only an older one is pushed again", async () => {
    for (const [shift, word] of [
      [-1, "skipped:version-older"],
      [1, "skipped:version-newer"],
    ] as const) {
      const { t, owner, workspaceId, stores } = await world();
      objectWithAccess(stores, workspaceId);
      await seedTreeRows(t, workspaceId, ["plans/a.md"]);
      await setFolder(t, workspaceId, owner, "plans", "team");
      await setHome(t, workspaceId, "object");
      await holdConvexSet(t, stores, workspaceId, (set) => {
        set.version += shift;
      });
      await t.run(async (ctx) => {
        for (const entry of await ctx.db.query("workspaceObjectOutbox").collect()) await ctx.db.delete(entry._id);
      });

      const result = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, { resync: true });

      expect(result).toMatchObject({ checked: 1, equal: 0, differs: 0, skipped: 1, failed: 0 });
      expect(result.rows[0]).toMatchObject({ member: "equal", held: word });
      expect(result.resynced).toBe(shift < 0 ? 1 : 0);
      expect(await outbox(t, workspaceId)).toHaveLength(shift < 0 ? 1 : 0);
    }
  });

  test("resync queues the ordinary access push for an object holding no set, and the next run is equal", async () => {
    const { t, owner, workspaceId, stores } = await world();
    objectWithAccess(stores, workspaceId);
    await seedTreeRows(t, workspaceId, ["plans/a.md"]);
    await setFolder(t, workspaceId, owner, "plans", "team");
    await setHome(t, workspaceId, "object");
    // The workspace's last access change was pushed before objects kept the set: nothing is waiting for it.
    await t.run(async (ctx) => {
      for (const entry of await ctx.db.query("workspaceObjectOutbox").collect()) await ctx.db.delete(entry._id);
    });

    const plain = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, {});
    expect(plain.rows[0]).toMatchObject({ held: "skipped:none" });
    expect(plain.resynced).toBe(0);
    expect(await outbox(t, workspaceId)).toHaveLength(0);

    const resynced = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, { resync: true });
    expect(resynced).toMatchObject({ skipped: 1, resynced: 1 });
    expect(await outbox(t, workspaceId)).toHaveLength(1);

    await drain(t, workspaceId);
    const after = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, {});
    expect(after).toMatchObject({ checked: 1, equal: 1, differs: 0, skipped: 0, failed: 0 });
    expect(after.rows[0]).toMatchObject({ held: "equal" });
  });

  test("a workspace whose object throws is counted failed by its error's name, and the next one is still checked", async () => {
    const { t, owner, workspaceId, onCall, stores } = await world();
    objectWithAccess(stores, workspaceId);
    await seedTreeRows(t, workspaceId, ["plans/a.md"]);
    await setFolder(t, workspaceId, owner, "plans", "team");
    await setHome(t, workspaceId, "object");
    const second = await createWorkspace(t, owner, "object-parity-second", { kind: "shared" });
    objectWithAccess(stores, second);
    await setHome(t, second, "object");
    await holdConvexSet(t, stores, workspaceId);
    await holdConvexSet(t, stores, second);

    // The first access check the object is asked to make throws; every later one answers.
    let refused = false;
    onCall(async (op) => {
      if (op === "ws.access.check" && !refused) {
        refused = true;
        throw new Error(`the object refused ${op} for a path`);
      }
    });

    const result = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, {});

    expect(result).toMatchObject({ checked: 2, failed: 1, equal: 1, differs: 0, next: null });
    const failed = result.rows.filter((row) => row.error !== undefined);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ member: "unchecked", guest: "unchecked", error: "ObjectUnreachable" });
    // The error's message, which can name a path, never reaches the answer.
    expect(JSON.stringify(result)).not.toContain("refused");
    expect(result.rows.some((row) => row.workspaceId === String(second) && row.member === "equal")).toBe(true);
  });

  test("a workspace still on the bucket is not listed at all", async () => {
    const { t, owner, workspaceId } = await world();
    await seedTreeRows(t, workspaceId, ["plans/a.md"]);
    await setFolder(t, workspaceId, owner, "plans", "team");
    const other = await createUser(t, "object-parity-bucket@example.com");
    await createWorkspace(t, other, "object-parity-bucket", { kind: "shared" });

    const result = await t.action(internal.functions.workspaceObjectAccessParity.dryRun, {});

    expect(result.checked).toBe(0);
    expect(result.rows).toEqual([]);
    expect(result.next).toBeNull();
  });
});
