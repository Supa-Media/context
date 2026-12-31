/**
 * The built-in `accounts` grantee, the share dialog's All Context users (`lib/nodes/rowAccess.ts`;
 * `docs/decisions/privacy-and-sharing/all-context-users.md`). It is the one exception to "`team` never means public",
 * so it is honoured in the pinned workspace and nowhere else:
 *
 *  - outside it, every write that names it is refused (a named list, `setAccessRow`),
 *    and a grant that got into the table anyway grants nothing on read (`withAccountsHonoured`);
 *  - inside it, it is view only.
 *
 * Sabotage (run by hand, each must fail a test here):
 *  - let `wantedOf` resolve `accounts` in any workspace (`setAccess.ts`): "refused outside the pinned workspace"
 *    fails twice;
 *  - make `withAccountsHonoured` return the rows as they are: "a grant written straight into the table" fails;
 *  - drop the role check in `wantedOf`: "view only" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { accessRowsOf } from "../../functions/lib/nodes/accessRows";
import { refreshSnapshot } from "../../functions/lib/nodes/accessBackfill";
import { setAccessRow } from "../../functions/lib/nodes/setAccess";
import {
  createUser,
  createWorkspace,
  setupTest,
  type TestConvex,
} from "../fixtures.helpers";
import { parentRows } from "./treeRows.helpers";
import { nodeAt as treeNodeAt } from "../../functions/lib/nodes/paths";
import { setList } from "../rowAccess.helpers";

afterEach(() => {
  vi.unstubAllEnvs();
});

const NOTE = "guides/start.md";

async function world() {
  vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid");
  const t = setupTest();
  const staff = await createUser(t, "staff@example.invalid");
  await createWorkspace(t, staff, "staff-personal");
  const pinned = await createWorkspace(t, staff, PINNED_CONTEXT_SLUG, { kind: "shared", displayName: "Context" });
  const acme = await createWorkspace(t, staff, "acme", { kind: "shared", displayName: "Acme" });
  await t.run(async (ctx) => {
    await ctx.db.insert("nodeMigration", { paused: false, accessSource: "rows", updatedAt: 1 });
    for (const workspaceId of [pinned, acme]) {
      for (const path of ["guides", NOTE]) {
        await ctx.db.insert("nodes", {
          workspaceId,
          path,
          name: path.slice(path.lastIndexOf("/") + 1),
          kind: path.endsWith(".md") ? "file" : "folder",
          observedAt: 1,
        });
      }
      await parentRows(ctx, workspaceId);
    }
  });
  return { t, staff, pinned, acme };
}
type World = Awaited<ReturnType<typeof world>>;

function save(w: World, workspaceId: Id<"workspaces">, grantees: Array<Record<string, unknown>>) {
  return setList(w.t, {
    workspaceId,
    path: NOTE,
    grantees: grantees as never,
    base: "team",
  });
}

async function stateOf(t: TestConvex, workspaceId: Id<"workspaces">) {
  return await t.run(async (ctx) => {
    const row = await treeNodeAt(ctx.db, workspaceId, NOTE);
    const grants = await ctx.db
      .query("nodeAccess")
      .withIndex("by_node", (q) => q.eq("nodeId", row!._id))
      .collect();
    return {
      access: row?.access,
      grants: grants
        .map((grant) => `${grant.granteeKind}:${grant.role}`)
        .sort(),
    };
  });
}

async function flipSwitch(t: TestConvex) {
  await t.run(async (ctx) => {
    const row = await ctx.db.query("nodeMigration").first();
    await ctx.db.patch(row!._id, { pinnedAccountsAt: 1 });
  });
}

describe("refused outside the pinned workspace", () => {
  test("a named list", async () => {
    const w = await world();
    expect(await save(w, w.acme, [{ accounts: true, role: "view" }])).toEqual({ ok: false, code: "NOT_FOUND" });
    expect((await stateOf(w.t, w.acme)).grants).toEqual([]);
  });

  test("setAccessRow", async () => {
    const w = await world();
    const answer = await w.t.run(async (ctx) =>
      await setAccessRow(ctx as unknown as MutationCtx, {
        workspaceId: w.acme,
        path: NOTE,
        base: "team",
        grantees: [{ kind: "accounts", role: "view" }],
        actor: { userId: w.staff, role: "owner" },
      }),
    );
    expect(answer).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
});

describe("granting nothing outside the pinned workspace", () => {
  test("a grant written straight into the table is dropped on read, and kept in the pinned workspace", async () => {
    const w = await world();
    for (const workspaceId of [w.acme, w.pinned]) {
      await w.t.run(async (ctx) => {
        const row = await treeNodeAt(ctx.db, workspaceId, NOTE);
        await ctx.db.patch(row!._id, { access: { base: "private" } });
        await ctx.db.insert("nodeAccess", { workspaceId, nodeId: row!._id, granteeKind: "accounts", role: "view", at: 1, source: "owner" });
        await refreshSnapshot(ctx as unknown as MutationCtx, workspaceId);
      });
    }
    const kinds = (workspaceId: Id<"workspaces">) =>
      w.t.run(async (ctx) => (await accessRowsOf(ctx, workspaceId)).flatMap((row) => row.grantees.map((grantee) => grantee.kind)));
    expect(await kinds(w.acme)).toEqual([]);
    expect(await kinds(w.pinned)).toEqual(["accounts"]);
  });
});

describe("in the pinned workspace", () => {
  test("view only", async () => {
    const w = await world();
    expect(await save(w, w.pinned, [{ accounts: true, role: "edit" }])).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await save(w, w.pinned, [{ accounts: true, role: "view" }])).toMatchObject({ ok: true });
    expect(await stateOf(w.t, w.pinned)).toEqual({ access: { base: "team" }, grants: ["accounts:view"] });
  });
});

describe("one rule for a tier in the pinned workspace, from the gateway", () => {
  for (const folder of ["team", "private"] as const) {
    for (const migrated of [false, true]) {
      test(`in a ${folder} folder, ${migrated ? "after" : "before"} the migration`, async () => {
        for (const to of ["team", "private"] as const) {
          const w = await world();
          await w.t.run(async (ctx) => {
            const row = await treeNodeAt(ctx.db, w.pinned, "guides");
            await ctx.db.patch(row!._id, { access: { base: folder } });
            await refreshSnapshot(ctx as unknown as MutationCtx, w.pinned);
          });
          if (migrated) await flipSwitch(w.t);
          expect(await save(w, w.pinned, [{ accounts: true, role: "view" }, { email: "pat@example.invalid", role: "view" }])).toMatchObject({ ok: true });
          const actor = { userId: w.staff, role: "owner" as const };
          const answer = await w.t.mutation(internal.functions.nodesAccess.setAccess, { workspaceId: w.pinned, path: NOTE, base: to === folder ? "inherit" : to, tier: to, actor });
          expect(answer).toMatchObject({ ok: true });
          const state = await stateOf(w.t, w.pinned);
          expect(state.grants).not.toContain("accounts:view");
          expect(state.grants).toContain("email:view");
          // Until the pin's readers read as guests they read `team`, so Members there is private plus its members.
          expect(state.grants.includes("members:view")).toBe(to === "team" && !migrated);
          if (to === "team" && !migrated) expect(state.access).toEqual({ base: "private" });
        }
      });
    }
  }
});
