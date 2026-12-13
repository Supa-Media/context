/**
 * A share dialog's write is judged against the row it read (`expectedRow`), not the whole workspace's access version
 * (Steve Jobs, t_c1t8, 2026-12-13). Proves, in `setAccessRow`:
 *  (a) a change to another note's row is no CONFLICT for this row (the staff-share bug);
 *  (b) a removal on the same row made elsewhere is a CONFLICT, so a stale dialog cannot add that person back;
 *  (c) a caller that sends only `expectedVersion` is judged as before;
 *  and a role change alone changes the fingerprint; and, through the dialog's own calls (`shareList` then
 *  `setGrantees`), the list hands out the row's fingerprint, which `setGrantees` passes through as `expectedRow`.
 *
 * Sabotage, confirmed to fail here: drop the `expectedRow` compare in setAccess.ts ((b) fails); drop
 * `args.expectedRow === undefined &&` from the version check ((a) fails); leave the role out of
 * `accessRowText` (the role test fails); drop `expectedRow` from `setGranteesHandler`'s `setAccessRow` call, or the
 * `row` from `shareListHandler` (the dialog test fails).
 */
import { seedTreeRows, addMember, asUser, createWorkspace } from "./fixtures.helpers";
import { api } from "../_generated/api";
import { expect, test } from "vitest";
import { convexTest } from "convex-test";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import schema from "../schema";
import { modules } from "../test.setup";
import { rowFingerprint, setAccessRow } from "../functions/lib/nodes/setAccess";
import { nodeAt } from "../functions/lib/nodes/paths";
import { accessRowFingerprint } from "@context/shared/src/accessRowFingerprint.cjs";

const PLAN = "1-projects/plan.md";
const OTHER = "1-projects/other.md";

async function world() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const verified = (email: string) => t.run((ctx) => ctx.db.insert("users", { email, emailVerificationTime: now } as never));
  const owner = await verified("owner@example.test");
  const bob = await verified("bob@example.test");
  const ws = await createWorkspace(t, owner, "acme", { kind: "shared", displayName: "Acme" });
  await addMember(t, ws, bob, "member", owner);
  await t.run((ctx) => ctx.db.insert("nodeMigration", { paused: false, accessSource: "rows", updatedAt: 1 }));
  await seedTreeRows(t, ws, ["1-projects/", PLAN, OTHER]);
  const actor = { userId: owner, role: "owner" as const };
  const set = (args: { path: string; grantees?: { kind: "user"; userId: Id<"users">; role: "view" | "edit" }[]; expectedRow?: string; expectedVersion?: number }) =>
    t.run((ctx) => setAccessRow(ctx as unknown as MutationCtx, { workspaceId: ws, base: "private", actor, ...args } as never));
  const fingerprint = (path: string) =>
    t.run(async (ctx) => {
      const row = await nodeAt(ctx.db, ws, path);
      const grants = await ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", row!._id)).collect();
      return rowFingerprint(row!, grants);
    });
  const version = () => t.run(async (ctx) => (await ctx.db.query("nodeAccessState").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).unique())?.version ?? 0);
  return { t, ws, owner, bob, set, fingerprint, version };
}

test("(a) a change to another note's row is no CONFLICT for this row", async () => {
  const { bob, set, fingerprint } = await world();
  expect(await set({ path: PLAN, grantees: [{ kind: "user", userId: bob, role: "view" }] })).toMatchObject({ ok: true });
  const read = await fingerprint(PLAN);
  expect(await set({ path: OTHER, grantees: [{ kind: "user", userId: bob, role: "view" }] })).toMatchObject({ ok: true });
  expect(await set({ path: PLAN, grantees: [], expectedRow: read })).toMatchObject({ ok: true });
  expect(await fingerprint(PLAN)).toBe(accessRowFingerprint("private", []));
});

test("(b) a removal on the same row made elsewhere is a CONFLICT, and the stale dialog does not add the person back", async () => {
  const { bob, set, fingerprint } = await world();
  await set({ path: PLAN, grantees: [{ kind: "user", userId: bob, role: "view" }] });
  const stale = await fingerprint(PLAN);
  expect(await set({ path: PLAN, grantees: [] })).toMatchObject({ ok: true });
  const removed = await fingerprint(PLAN);
  expect(await set({ path: PLAN, grantees: [{ kind: "user", userId: bob, role: "view" }], expectedRow: stale })).toEqual({ ok: false, code: "CONFLICT" });
  expect(await fingerprint(PLAN)).toBe(removed);
});

test("(c) a caller that sends only expectedVersion is judged against the workspace version, as before", async () => {
  const { bob, set, version } = await world();
  const held = await version();
  expect(await set({ path: OTHER, grantees: [{ kind: "user", userId: bob, role: "view" }] })).toMatchObject({ ok: true });
  expect(await set({ path: PLAN, grantees: [], expectedVersion: held })).toEqual({ ok: false, code: "CONFLICT" });
  expect(await set({ path: PLAN, grantees: [], expectedVersion: await version() })).toMatchObject({ ok: true });
});

test("a role change alone changes the row's fingerprint", async () => {
  const { bob, set, fingerprint } = await world();
  await set({ path: PLAN, grantees: [{ kind: "user", userId: bob, role: "view" }] });
  const asView = await fingerprint(PLAN);
  await set({ path: PLAN, grantees: [{ kind: "user", userId: bob, role: "edit" }] });
  expect(await fingerprint(PLAN)).not.toBe(asView);
});

test("a path with no row yet is compared too: a pending base set elsewhere is a CONFLICT for a stale dialog", async () => {
  const { set } = await world();
  const NEW = "1-projects/new.md";
  const empty = accessRowFingerprint(null, []);
  expect(await set({ path: NEW, expectedRow: empty })).toMatchObject({ ok: true });
  const team = (expectedRow: string) => set({ path: NEW, expectedRow, base: "team" } as never);
  expect(await team(empty)).toEqual({ ok: false, code: "CONFLICT" });
  expect(await team(accessRowFingerprint("private", []))).toMatchObject({ ok: true });
});

test("the dialog's calls: shareList hands out the row's fingerprint, and setGrantees judges by it", async () => {
  const { t, ws, owner, bob, set, fingerprint } = await world();
  const read = () => asUser(t, owner).query(api.functions.nodesAccess.shareList, { workspaceId: ws, path: PLAN });
  const write = (expectedRow: string, expectedVersion: number) =>
    asUser(t, owner).mutation(api.functions.nodesAccess.setGrantees, { workspaceId: ws, path: PLAN, base: "private", grantees: [{ userId: bob, role: "view" }], expectedVersion, expectedRow });
  // A row following its folder hands out its own (empty) setting, which is what a write compares.
  const first = await read();
  expect(first?.row).toBe(await fingerprint(PLAN));
  // Another note changes: the version moves, but this row's fingerprint does not, so the dialog's write lands.
  await set({ path: OTHER, grantees: [{ kind: "user", userId: bob, role: "view" }] });
  expect(await write(first!.row!, first!.version)).toMatchObject({ ok: true });
  const granted = await read();
  expect(granted?.row).toBe(await fingerprint(PLAN));
  expect(granted?.row).not.toBe(first?.row);
  // Bob is removed elsewhere: the dialog still holding the granted list cannot add him back.
  await set({ path: PLAN, grantees: [] });
  const removed = await fingerprint(PLAN);
  expect(await write(granted!.row!, (await read())!.version)).toEqual({ ok: false, code: "CONFLICT" });
  expect(await fingerprint(PLAN)).toBe(removed);
});
