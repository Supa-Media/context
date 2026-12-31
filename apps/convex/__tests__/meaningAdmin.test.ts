/**
 * The admin console's search-by-meaning panel: what staff see, and Restart.
 *
 * "Make sure I can restart indexing from admin tab" (the owner, 2026-10-07),
 * after the first rollout left every workspace larger than one pass `failed`
 * with a code nobody could read and a six-hour wait before the sweep tried
 * again.
 *
 * Sabotage record (temporary local edits, reverted):
 *   `restartMeaningIndex` restarting an owner's off           → "an owner's off is never restarted" fails
 *   the restart patching `enabledAt` (a new generation)       → "a failed row goes back through the provisioner…" fails
 *   `restartStuckMeaningIndexes` reading statuses one by one  → "restart everything stuck…" fails (provisioner twice)
 *   `requireAdmin` dropped from `meaningIndexReport`          → "only staff…" fails
 *   `cleanPriorities` returning its input                     → "counts per indexing priority…" fails
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { asUser, createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";

const ADMIN = "staff@example.invalid";
const deployments: TestConvex[] = [];

// Exercise explicit legacy rebuilds independently of the production default.
beforeEach(() => { vi.stubEnv("CONVEX_VECTORIZE_REBUILD", "on"); });
afterEach(() => { vi.unstubAllEnvs(); });

afterEach(async () => {
  for (const t of deployments.splice(0)) {
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
        if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
      }
    });
  }
  delete process.env[ADMIN_EMAILS_ENV_VAR];
});

async function world() {
  process.env[ADMIN_EMAILS_ENV_VAR] = ADMIN;
  const t = setupTest();
  deployments.push(t);
  const staff = await createUser(t, ADMIN);
  const ada = await createUser(t, "ada@example.invalid");
  const adaWs = await createWorkspace(t, ada, "ada", { kind: "personal" });
  return { t, staff, ada, adaWs };
}

async function seedRow(
  t: TestConvex,
  workspaceId: Id<"workspaces">,
  fields: Partial<Doc<"meaningIndexes">> = {},
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("meaningIndexes", {
      workspaceId,
      enabled: true,
      enabledAt: 1_700_000_000_000,
      status: "failed",
      indexName: `context-meaning-${workspaceId}`,
      errorCode: "REFUSED",
      errorCause: "http_400",
      error: "Cloudflare refused the meaning index request.",
      notesIndexed: 40,
      notesPending: 700,
      createdAt: 1,
      updatedAt: 1,
      ...fields,
    });
  });
}

describe("the indexing panel", () => {
  test("shows each workspace's status, our code and cause, and counts, failed first", async () => {
    const { t, staff, adaWs } = await world();
    const bo = await createUser(t, "bo@example.invalid");
    const boWs = await createWorkspace(t, bo, "bo", { kind: "personal" });
    await seedRow(t, boWs, { status: "ready", errorCode: undefined, errorCause: undefined, notesPending: 0 });
    await seedRow(t, adaWs);
    const report = await asUser(t, staff).query(api.functions.meaningAdmin.meaningIndexReport, {});
    expect(report.truncated).toBe(false);
    expect(report.rows.map((row) => [row.slug, row.status])).toEqual([
      ["ada", "failed"],
      ["bo", "ready"],
    ]);
    expect(report.rows[0]).toMatchObject({
      errorCode: "REFUSED",
      errorCause: "http_400",
      notesIndexed: 40,
      notesPending: 700,
      kind: "personal",
    });
    // Our words only: the operator sentence and the index name stay on the row.
    expect(Object.keys(report.rows[0]).sort()).toEqual(
      ["archived", "enabled", "errorCause", "errorCode", "fastSearch", "kind", "notesIndexed", "notesPending", "priorities", "slug", "status", "updatedAt", "workspaceId"].sort(),
    );
  });

});

