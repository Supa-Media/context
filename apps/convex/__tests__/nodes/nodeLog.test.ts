/**
 * The tree's change log (`lib/nodes/log.ts`), which the note facts catch up from (`lib/nodes/facts.ts`): one row per
 * change, in commit order.
 *
 * Sabotage: take `Date.now()` alone in `nextSeq` and two rows of one change share a `seq`; log every row seen and the
 * first case counts six.
 */

import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { seqAt } from "../../functions/lib/nodes/log";
import schema from "../../schema";
import { modules } from "../../test.setup";
import { applyTreeObservation, seedTreeRows } from "../fixtures.helpers";

type T = ReturnType<typeof convexTest>;

async function fixture(): Promise<{ t: T; ws: Id<"workspaces"> }> {
  const t = convexTest(schema, modules);
  const ws = await t.run(async (ctx) => {
    const now = Date.now();
    const ownerId = await ctx.db.insert("users", { email: "owner@example.test", emailVerificationTime: now } as never);
    return await ctx.db.insert("workspaces", { slug: "acme", displayName: "Acme", createdBy: ownerId, kind: "shared", structureTemplate: "para", createdAt: now, updatedAt: now });
  });
  await seedTreeRows(t, ws, []);
  return { t, ws };
}

const observe = async (t: T, workspaceId: Id<"workspaces">, at: number, paths: string[], gone: string[] = [], etag = "e") =>
  await applyTreeObservation(t, { workspaceId, at, rows: paths.map((path) => ({ path, etag })), gone });

const logRows = async (t: T) => await t.run(async (ctx) => await ctx.db.query("nodeLog").collect());

test("every new file, new version and departure is one row; re-seeing a file is none", async () => {
  const { t, ws } = await fixture();
  await observe(t, ws, 10, ["1-projects/plan.md", "2-areas/mine.md"]);
  await observe(t, ws, 40, ["1-projects/plan.md"]);
  expect(await logRows(t)).toHaveLength(2);
  await observe(t, ws, 50, ["1-projects/plan.md"], [], "v2");
  await observe(t, ws, 60, [], ["2-areas/mine.md"]);
  expect((await logRows(t)).slice(2).map((row) => [row.path, row.gone])).toEqual([["1-projects/plan.md", false], ["2-areas/mine.md", true]]);
});

test("seq rises in commit order and never falls below the clock", async () => {
  const { t, ws } = await fixture();
  const before = seqAt(Date.now());
  await observe(t, ws, 40, ["a.md", "b.md"]);
  const seqs = (await logRows(t)).map((row) => row.seq);
  expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
  expect(new Set(seqs).size).toBe(2);
  expect(seqs[1]).toBeGreaterThanOrEqual(before);
});
