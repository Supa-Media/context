/**
 * The cron that keeps small data current (`functions/nodesMigration.ts`): a
 * settled workspace costs no account checks, and an archived one is left alone.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import schema from "../../schema";
import { modules } from "../../test.setup";
import { ADMIN_EMAILS_ENV_VAR } from "../../functions/lib/admin";
import * as archived from "../../functions/lib/archivedWorkspaces";
import { seedTreeRows } from "../fixtures.helpers";

const ADMIN = "staff@example.test";
let previous: string | undefined;

beforeEach(() => {
  previous = process.env[ADMIN_EMAILS_ENV_VAR];
  process.env[ADMIN_EMAILS_ENV_VAR] = ADMIN;
});

afterEach(() => {
  if (previous === undefined) delete process.env[ADMIN_EMAILS_ENV_VAR];
  else process.env[ADMIN_EMAILS_ENV_VAR] = previous;
});

type T = ReturnType<typeof convexTest>;

async function user(t: T, email: string): Promise<Id<"users">> {
  return await t.run(async (ctx) => await ctx.db.insert("users", { email, emailVerificationTime: Date.now() } as never));
}

/** A workspace with a storage binding, as the cron finds them. */
async function boundWorkspace(t: T, slug: string): Promise<Id<"workspaces">> {
  const createdBy = await user(t, `${slug}@example.test`);
  return await t.run(async (ctx) => {
    const now = Date.now();
    const workspaceId = await ctx.db.insert("workspaces", {
      slug,
      displayName: `Workspace ${slug}`,
      createdBy,
      kind: "shared",
      structureTemplate: "para",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("storageBindings", {
      workspaceId,
      provider: "r2",
      bucket: `bucket-${slug}`,
      endpoint: "https://storage.example.test",
      region: "auto",
      accessKeyId: "fake",
      encryptedSecretAccessKey: "fake",
      capabilities: { conditionalWrite: true },
      status: "connected",
      boundBy: createdBy,
      createdAt: now,
      updatedAt: now,
    } as never);
    return workspaceId;
  });
}

describe("the small data cron", () => {
  test("a settled object needs no account checks", async () => {
    const t = convexTest(schema, modules);
    const workspaceId = await boundWorkspace(t, "settled");
    await t.run(async (ctx) => {
      await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: 1 });
      await ctx.db.insert("smallDataState", {
        workspaceId, importedAt: 1, looksCarriedAt: 1, iconsVersion: 2, iconsExported: 1, forwardingVersion: 1, forwardingExported: 1,
      });
    });
    const accounts = vi.spyOn(archived, "workspaceArchived");
    try {
      await t.mutation(internal.functions.nodesMigration.keepCurrent, {});
      expect(accounts).not.toHaveBeenCalled();
    } finally {
      accounts.mockRestore();
    }
  });

  test("only the live workspace with an expired lease gets a retry", async () => {
    const t = convexTest(schema, modules);
    const retry = await boundWorkspace(t, "retry");
    const busy = await boundWorkspace(t, "busy");
    const gone = await boundWorkspace(t, "gone");
    const admin = await user(t, ADMIN);
    await seedTreeRows(t, retry, [{ path: "a.md", etag: "e1" }]);
    await t.run(async (ctx) => {
      const creator = (await ctx.db.get(gone))!.createdBy;
      await ctx.db.insert("archivedAccounts", { userId: creator, archivedBy: admin, archivedAt: Date.now() });
      for (const workspaceId of [busy, retry]) {
        await ctx.db.insert("smallDataState", {
          workspaceId, importedAt: 1, iconsVersion: 2, iconsExported: 2, forwardingVersion: 2, forwardingExported: 1,
          syncAt: workspaceId === busy ? Date.now() : 1,
        });
      }
    });
    await t.mutation(internal.functions.nodesMigration.keepCurrent, {});
    await t.mutation(internal.functions.nodesMigration.keepCurrent, {});
    const jobs = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect())
      .map(job => job.args[0] as { workspaceId?: string; operation?: { kind?: string } })
      .filter(args => args?.operation?.kind === "nodesSmallData"));
    expect(jobs).toMatchObject([{ workspaceId: retry, operation: { kind: "nodesSmallData" } }]);
  });
});
