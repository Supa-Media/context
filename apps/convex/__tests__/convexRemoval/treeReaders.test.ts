/**
 * Nothing in the product reads the rows Convex kept of a workspace's names and access (they stopped on 2026-12-26), so
 * they can be emptied. The three files named here are the count, the emptying itself and, until after 2027-01-03, a page's
 * cover.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { PINNED_CONTEXT_SLUG } from "@context/shared";
import { describe, expect, test, vi } from "vitest";
import { homeRoutineFiles } from "../../functions/lib/routines/homes";
import { internal } from "../../_generated/api";
import { createUser, createWorkspace, setupTest } from "../fixtures.helpers";

const ROOT = join(__dirname, "../..");
const sources = (under = "functions"): string[] =>
  readdirSync(join(ROOT, under), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(`${under}/${entry.name}`) : entry.name.endsWith(".ts") ? [`${under}/${entry.name}`] : [],
  );
const OLD = ["nodes", "nodeAccess", "nodeAccessState", "nodeAccessVersions", "nodeTrees", "nodeLog", "nodeTreeEdits", "nodePrivacy"];
const STILL = ["functions/lib/shares/pageCover.ts", "functions/nodesPurge.ts", "functions/workspaceObjectsMoveRows.ts"];

describe("the old tree rows", () => {
  test("no product file asks for them, and none writes them", () => {
    const asks = sources().filter((file) => {
      const text = readFileSync(join(ROOT, file), "utf8");
      return OLD.some((table) => new RegExp(`\\b(?:query|insert)\\(\\s*["']${table}["']`).test(text));
    });
    expect(asks.filter((file) => !STILL.includes(file))).toEqual([]);
  });

  test("the files that read them are gone, and only tests keep a copy", () => {
    const gone = ["accessBackfill", "accessRows", "pendingAccess", "paths"].map((name) => `functions/lib/nodes/${name}.ts`);
    expect(gone.filter((file) => existsSync(join(ROOT, file)))).toEqual([]);
    expect(sources().filter((file) => /from\s+["'][^"']*(?:standIn|__tests__)\//.test(readFileSync(join(ROOT, file), "utf8")))).toEqual([]);
  });

  test("a workspace's object is never sent rows of them as it opens", () => {
    expect(readFileSync(join(ROOT, "functions/workspaceObjectPush.ts"), "utf8")).not.toMatch(/export const page\b/);
    expect(readFileSync(join(ROOT, "functions/workspaceObjectsMove.ts"), "utf8")).not.toMatch(/workspaceObjectPush\.page/);
  });
});

test("when nobody says what the chat homes hold, no home routine counts as gone", async () => {
  vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid");
  const t = setupTest();
  const staff = await createUser(t, "staff@example.invalid");
  const workspaceId = await createWorkspace(t, staff, PINNED_CONTEXT_SLUG, { kind: "shared" });
  // `complete: true` here would tell the clean-up that every home's routines were deleted.
  expect(await t.run(async (ctx) => await homeRoutineFiles(ctx as never, workspaceId))).toEqual({ files: [], complete: false });
  expect(await t.run(async (ctx) => await homeRoutineFiles(ctx as never, workspaceId, []))).toEqual({ files: [], complete: true });
  vi.unstubAllEnvs();
});

test("a new workspace's object opens with no setting but the sealed chat homes, whatever old rows say", async () => {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "acme", { kind: "shared" });
  await t.run(async (ctx) => {
    await ctx.db.insert("nodes", { workspaceId, noteId: "0190aaaabbbbccccdddd", path: "old.md", name: "old.md", kind: "file", access: { base: "team" }, observedAt: 1 } as never);
  });
  // The same answer whatever they say: the old rows are emptied next.
  const first = (await t.query(internal.functions.nodesPrivacy.accessSet, { workspaceId })) as { access: Record<string, unknown>; rules: Record<string, { notes: unknown[] }> };
  expect(first.access).toMatchObject({ version: 0, rows: [], pending: [], moving: 0, granters: true, dated: true });
  expect(first.rules.member.notes).toEqual([]);
  expect(first.rules.guest.notes).toEqual([]);
});
