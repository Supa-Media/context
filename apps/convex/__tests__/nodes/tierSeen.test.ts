/**
 * A `team` asked for through the gateway's store lands only while the path reads as that store read it
 * (`lib/nodes/setAccess.ts` `saw`, `apps/mcp/src/store/privacyAuthority.js` `sawTeam`), where Convex decides. The
 * store is the real one, over the rules Convex renders and the mutation the gateway's route runs. Made-up names.
 */

import { describe, expect, test } from "vitest";
import { convexTest } from "convex-test";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import schema from "../../schema";
import { modules } from "../../test.setup";
import { addMember, createWorkspace } from "../fixtures.helpers";
import { parentRows } from "./treeRows.helpers";
import { effectiveVisibility } from "../../functions/lib/privacy";
import { scanAccessRows } from "../../functions/lib/nodes/accessRows";
import { renderAccess } from "../../functions/lib/nodes/rowAccess";
import { renderedRules } from "../../functions/lib/nodes/renderedRules";
import { storePrivacyAuthority } from "../../functions/lib/nodes/storeAuthority";
import { withPrivacyAuthority } from "../../../mcp/src/store/privacyAuthority.js";

const FOLDER = "1-projects";
const PLAN = "1-projects/plan.md";
const OTHER = "1-projects/other.md";
type Tier = "private" | "team";
type Base = Tier | "inherit";
interface Start {
  folder: Tier;
  base: Base;
  named: boolean;
}

async function world({ folder, base, named }: Start) {
  const t = convexTest(schema, modules);
  const person = (email: string) => t.run(async (ctx) => await ctx.db.insert("users", { email, emailVerificationTime: Date.now() } as never));
  const [oz, kola, ada] = [await person("oz@example.test"), await person("kola@example.test"), await person("ada@example.test")];
  const ws = await createWorkspace(t, oz, "acme", { kind: "shared", displayName: "Acme" });
  await addMember(t, ws, kola, "editor", oz);
  await t.run(async (ctx) => {
    await ctx.db.insert("nodeMigration", { paused: false, accessSource: "rows", updatedAt: 1 });
    for (const path of [FOLDER, PLAN, OTHER]) {
      await ctx.db.insert("nodes", { workspaceId: ws, path, name: path.slice(path.lastIndexOf("/") + 1), kind: path.endsWith(".md") ? "file" : "folder", observedAt: 1 });
    }
    await parentRows(ctx, ws);
  });
  const actors = { owner: { userId: oz, role: "owner" as const }, editor: { userId: kola, role: "editor" as const } };
  const set = (args: { path: string; base: Base; tier?: Tier; kind?: "folder"; grantees?: { kind: "user"; userId: Id<"users">; role: "view" }[]; saw?: "team" }, role: "owner" | "editor" = "owner") =>
    t.mutation(internal.functions.nodesAccess.setAccess, { workspaceId: ws, ...args, actor: actors[role] });
  expect(await set({ path: FOLDER, base: folder, kind: "folder" })).toMatchObject({ ok: true });
  if (base !== "inherit" || named) expect(await set({ path: PLAN, base, ...(named ? { grantees: [{ kind: "user" as const, userId: ada, role: "view" as const }] } : {}) })).toMatchObject({ ok: true });
  const now = async () =>
    await t.run(async (ctx) => {
      const rows = await scanAccessRows(ctx, ws);
      const { rules, overrides } = renderAccess(rows, "member");
      return { reads: effectiveVisibility(PLAN, rules, overrides), list: rows.find((row) => row.path === PLAN)?.grantees.length ?? 0 };
    });
  /** The gateway's store as one request holds it: the rules as they are now, and Convex's own write. */
  const store = async (role: "owner" | "editor") => {
    const rules = renderedRules(await t.query(internal.functions.nodesPrivacy.authority, { workspaceId: ws, audience: "member" }));
    return withPrivacyAuthority({} as never, { rules, setAccess: async (change: never) => await set(change, role) } as never) as unknown as {
      rowAccess: { setTier(path: string, tier: Tier): Promise<{ ok: boolean; code?: string }> };
    };
  };
  return { t, ws, set, now, store };
}

const CASES: [string, Start][] = [
  ["a team folder, nobody named", { folder: "team", base: "inherit", named: false }],
  ["a team folder, somebody named", { folder: "team", base: "team", named: true }],
  ["a private folder, nobody named", { folder: "private", base: "team", named: false }],
  ["a private folder, somebody named", { folder: "private", base: "team", named: true }],
];

describe("a tier lands where the path reads as it was read", () => {
  for (const role of ["editor", "owner"] as const) {
    for (const [label, start] of CASES) {
      test(`the note's own setting stands: ${label}, ${role}`, async () => {
        const w = await world(start);
        const before = await w.now();
        expect(before.reads).toBe("team");
        const store = await w.store(role);
        expect(await w.set({ path: PLAN, base: "private", tier: "private" })).toMatchObject({ ok: true });
        const answer = await store.rowAccess.setTier(PLAN, "team");
        const after = await w.now();
        expect(after.reads).not.toBe("team");
        expect(after.list).toBe(before.list);
        expect(answer).toMatchObject({ ok: false, code: "CONFLICT" });
      });
    }

    test(`the folder's setting stands, ${role}`, async () => {
      const w = await world({ folder: "team", base: "inherit", named: false });
      const store = await w.store(role);
      expect(await w.set({ path: FOLDER, base: "private", tier: "private", kind: "folder" })).toMatchObject({ ok: true });
      expect(await store.rowAccess.setTier(PLAN, "team")).toMatchObject({ ok: false, code: "CONFLICT" });
      expect((await w.now()).reads).toBe("private");
    });
  }

  test("another note's setting changes nothing for this one", async () => {
    for (const [, start] of CASES) {
      const w = await world(start);
      const store = await w.store("owner");
      expect(await w.set({ path: OTHER, base: "private", tier: "private" })).toMatchObject({ ok: true });
      expect(await store.rowAccess.setTier(PLAN, "team")).toMatchObject({ ok: true });
      expect((await w.now()).reads).toBe("team");
    }
  });

  test("a note read as private is opened when the person asks for it", async () => {
    const w = await world({ folder: "private", base: "inherit", named: false });
    expect(await (await w.store("editor")).rowAccess.setTier(PLAN, "team")).toMatchObject({ ok: true });
    expect((await w.now()).reads).toBe("team");
  });

  test("a path with no row yet is judged by what waits for it", async () => {
    const w = await world({ folder: "team", base: "inherit", named: false });
    const path = "1-projects/new.md";
    expect(await w.set({ path, base: "private" })).toMatchObject({ ok: true });
    expect(await w.set({ path, base: "inherit", tier: "team", saw: "team" })).toEqual({ ok: false, code: "CONFLICT" });
    expect(await w.set({ path, base: "inherit" })).toMatchObject({ ok: true });
    expect(await w.set({ path, base: "team", tier: "team", saw: "team" })).toMatchObject({ ok: true });
  });

  test("a file operation's store sends it too", async () => {
    const w = await world({ folder: "private", base: "team", named: false });
    await w.t.action(async (ctx) => {
      const store = withPrivacyAuthority({} as never, (await storePrivacyAuthority(ctx as never, w.ws)) as never) as unknown as { rowAccess: { setTier(path: string, tier: Tier): Promise<unknown> } };
      await w.set({ path: PLAN, base: "private", tier: "private" });
      expect(await store.rowAccess.setTier(PLAN, "team")).toEqual({ ok: false, code: "CONFLICT" });
    });
  });
});
