/**
 * A capability that was probed, never stored, and therefore never had.
 *
 * `storageBindings.capabilities` held one boolean until 2026-09-12, when
 * `conditionalCreate` and `conditionalDelete` were added as optional fields.
 * Nothing went back for the rows that already existed, and the gateway reads
 * `declared && probed` (`store/factory.js`) — it cannot tell "probed false"
 * from "never asked", so it fails closed on both. That is the right rule and
 * it is not what changed here. What it meant in production is the subject of
 * this file: every binding older than that date reported no conditional
 * delete, `moveSafetyRefusal` turned every move into a refusal naming the
 * storage provider, and the bucket underneath was R2, which has supported all
 * of it the whole time.
 *
 * Nothing re-asked. There was no storage job in `crons.ts`, and
 * `reverifyStorage` needs an owner to press a button for a fault they cannot
 * see. `serverSideCopy` was worse: probed since an earlier change and absent from the
 * schema entirely, so no amount of re-verifying would ever have filled it in.
 *
 * What is proved here:
 *
 *  1. a legacy row is found and re-probed, and the fields arrive;
 *  2. a row that already carries every field is not re-probed — the sweep
 *     terminates instead of re-listing somebody's bucket on every run;
 *  3. a row that is not `connected` is left to its owner;
 *  4. the batch is bounded, and the filter runs before the bound, so a
 *     deployment whose first rows are already repaired still reaches the rest;
 *  5. the hourly scan is retired — the mutation is a manual backfill, and
 *     nothing in `crons.ts` or any function schedules it again.
 *
 * Every value here is obviously fake. This repository is public.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  type TestConvex,
  FAKE_STORAGE,
  createUser,
  createWorkspace,
  drainScheduled,
  gatewayPost,
  seedStorageBinding,
  setupTest,
} from "./fixtures.helpers";
import { hashToken } from "../functions/lib/crypto";
import { memoryS3 } from "./storeStub.helpers";
import { CAPABILITY_SWEEP_BATCH } from "../functions/storage";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Exactly what a row written before 2026-09-12 carries, and nothing more. */
const LEGACY_CAPABILITIES = { conditionalWrite: true };

/** What a row written after this change carries once it has been probed. */
const PROBED_CAPABILITIES = {
  conditionalWrite: true,
  conditionalCreate: true,
  conditionalDelete: true,
  serverSideCopy: true,
};

/**
 * A deployment holding `bindings` workspaces, one owner each.
 *
 * One owner per workspace rather than one owner for all of them: creating
 * contexts is rate limited per user (`WORKSPACE_CREATE_LIMIT`), and a test
 * that needs more than a batch of them would otherwise be measuring that
 * limit instead of the sweep.
 */
async function deployment(bindings: number) {
  const t: TestConvex = setupTest();
  const backend = memoryS3(FAKE_STORAGE.bucket);
  vi.stubGlobal("fetch", backend.fetchImpl);
  const owners: Id<"users">[] = [];
  const workspaceIds: Id<"workspaces">[] = [];
  for (let index = 0; index < bindings; index += 1) {
    const owner = await createUser(t, `owner-${index}@example.invalid`);
    owners.push(owner);
    workspaceIds.push(await createWorkspace(t, owner, `atlas-${index}`));
  }
  return { t, owner: owners[0], owners, backend, workspaceIds };
}

function sweep(t: TestConvex) {
  return t.mutation(internal.functions.storage.sweepUnprobedCapabilities, {});
}

function capabilitiesOf(t: TestConvex, workspaceId: Id<"workspaces">) {
  return t.run(async (ctx) => {
    const row = await ctx.db
      .query("storageBindings")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    return row?.capabilities;
  });
}

describe("a binding older than the capability fields", () => {
  /**
   * The repair, and the customer-visible fault it answers. A managed R2
   * workspace on the paid plan could not archive or move a note, and the
   * refusal blamed the storage provider.
   */
  test("is re-probed, and the missing fields arrive", async () => {
    const { t, owner, workspaceIds } = await deployment(1);
    await seedStorageBinding(t, {
      workspaceId: workspaceIds[0],
      boundBy: owner,
      status: "connected",
      capabilities: LEGACY_CAPABILITIES,
    });

    // The fault, stated as the gateway sees it: the field is not `false`, it
    // is absent, and `store/factory.js` has no way to tell those apart.
    expect(await capabilitiesOf(t, workspaceIds[0])).toEqual(
      LEGACY_CAPABILITIES,
    );

    expect(await sweep(t)).toEqual({ queued: 1 });
    await drainScheduled(t);

    expect(await capabilitiesOf(t, workspaceIds[0])).toEqual(
      PROBED_CAPABILITIES,
    );
  });

  /**
   * Non-vacuity for the test above. Without the sweep the row stays legacy
   * forever — nothing else in the deployment ever asks.
   */
  test("stays broken if nothing sweeps", async () => {
    const { t, owner, workspaceIds } = await deployment(1);
    await seedStorageBinding(t, {
      workspaceId: workspaceIds[0],
      boundBy: owner,
      status: "connected",
      capabilities: LEGACY_CAPABILITIES,
    });

    await drainScheduled(t);

    expect(await capabilitiesOf(t, workspaceIds[0])).toEqual(
      LEGACY_CAPABILITIES,
    );
  });
});

describe("a probe nobody asked for is still on the record", () => {
  /**
   * `verifyStorageBinding` audits nothing of its own — `reverifyStorage` is
   * what records a probe somebody requested. Without a row here the owner
   * would find probe objects appearing and disappearing under `.context/` in
   * a bucket they are told they own, and nothing in their trail accounting
   * for it. The actor is absent because there is not one, which is the honest
   * record of a system action rather than a missing one.
   */
  test("the sweep audits the workspace it re-probes, with no actor", async () => {
    const { t, owner, workspaceIds } = await deployment(1);
    await seedStorageBinding(t, {
      workspaceId: workspaceIds[0],
      boundBy: owner,
      status: "connected",
      capabilities: LEGACY_CAPABILITIES,
    });

    await sweep(t);

    const events = await t.run(async (ctx) =>
      await ctx.db
        .query("auditEvents")
        .filter((q) =>
          q.eq(q.field("action"), "storage.capability_reprobe_queued"),
        )
        .collect(),
    );
    expect(events).toHaveLength(1);
    expect(events[0].workspaceId).toEqual(workspaceIds[0]);
    expect(events[0].actorUserId).toBeUndefined();
    expect(events[0].details).toEqual({ fromStatus: "connected" });
  });

  test("a sweep that queues nothing audits nothing", async () => {
    const { t, owner, workspaceIds } = await deployment(1);
    await seedStorageBinding(t, {
      workspaceId: workspaceIds[0],
      boundBy: owner,
      status: "connected",
      capabilities: PROBED_CAPABILITIES,
    });

    await sweep(t);

    const events = await t.run(async (ctx) =>
      await ctx.db
        .query("auditEvents")
        .filter((q) =>
          q.eq(q.field("action"), "storage.capability_reprobe_queued"),
        )
        .collect(),
    );
    expect(events).toHaveLength(0);
  });
});

describe("the sweep terminates", () => {
  test("a fully probed binding is not re-probed", async () => {
    const { t, owner, workspaceIds } = await deployment(1);
    await seedStorageBinding(t, {
      workspaceId: workspaceIds[0],
      boundBy: owner,
      status: "connected",
      capabilities: PROBED_CAPABILITIES,
    });

    expect(await sweep(t)).toEqual({ queued: 0 });
  });

  /** Two runs, one repair: the second finds nothing left to do. */
  test("a repaired binding is not swept twice", async () => {
    const { t, owner, workspaceIds } = await deployment(1);
    await seedStorageBinding(t, {
      workspaceId: workspaceIds[0],
      boundBy: owner,
      status: "connected",
      capabilities: LEGACY_CAPABILITIES,
    });

    expect(await sweep(t)).toEqual({ queued: 1 });
    await drainScheduled(t);
    expect(await sweep(t)).toEqual({ queued: 0 });
  });

  /**
   * An `error` or `unverified` row has an owner already being told to act, and
   * re-probing a credential the provider has revoked on a clock is noise
   * against somebody else's endpoint.
   */
  test("a binding that is not connected is left to its owner", async () => {
    const { t, owner, owners, workspaceIds } = await deployment(2);
    await seedStorageBinding(t, {
      workspaceId: workspaceIds[0],
      boundBy: owner,
      status: "error",
      capabilities: LEGACY_CAPABILITIES,
    });
    await seedStorageBinding(t, {
      workspaceId: workspaceIds[1],
      boundBy: owners[1],
      status: "unverified",
      capabilities: LEGACY_CAPABILITIES,
    });

    expect(await sweep(t)).toEqual({ queued: 0 });
  });
});

describe("the batch is bounded", () => {
  /**
   * The bound is on the transaction, not on the backlog: a deployment with
   * more legacy rows than one batch drains over several runs.
   *
   * The ordering matters as much as the count. `.filter()` runs before
   * `.take()`, so a deployment whose oldest rows are already repaired does not
   * spend every run re-examining them and never reach the ones that are not —
   * which is what a bare `.take()` over the table would have done.
   */
  test("more legacy rows than one batch drain over several runs", async () => {
    const extra = 3;
    const { t, owners, workspaceIds } = await deployment(
      CAPABILITY_SWEEP_BATCH + extra,
    );
    for (const [index, workspaceId] of workspaceIds.entries()) {
      await seedStorageBinding(t, {
        workspaceId,
        boundBy: owners[index],
        status: "connected",
        capabilities: LEGACY_CAPABILITIES,
      });
    }

    expect(await sweep(t)).toEqual({ queued: CAPABILITY_SWEEP_BATCH });
    await drainScheduled(t);

    expect(await sweep(t)).toEqual({ queued: extra });
    await drainScheduled(t);

    expect(await sweep(t)).toEqual({ queued: 0 });
    for (const workspaceId of workspaceIds) {
      expect(await capabilitiesOf(t, workspaceId)).toEqual(
        PROBED_CAPABILITIES,
      );
    }
  });
});


/* -------------------------------------------------------------------------- */

describe("the repaired capabilities reach the gateway", () => {
  /**
   * The last hop, and the one the sweep above turned from dormant into an
   * outage.
   *
   * `/gateway/binding` is a second return validator with a second field list,
   * and it restated the capability object inline instead of using
   * `capabilitiesValidator`. So `serverSideCopy` — added to the schema here,
   * written by every probe, and backfilled onto every existing row by the
   * sweep this file tests — was an extra key the union refused, `v.object` is
   * exact, and `openStorageBinding` threw `ReturnsValidationError` on its own
   * answer. The gateway reads a control-plane error as no storage at all: every
   * client on every context was told `storage_unavailable`, and told to
   * reconnect, which could not have helped.
   *
   * Nothing caught it because every other gateway test seeds
   * `seedStorageBinding`'s default `{ conditionalWrite: true }` — the legacy
   * shape, which the stale validator accepted. This one seeds the shape a
   * probed row actually holds.
   */
  test("/gateway/binding answers with every probed capability", async () => {
    const accessToken = `cat_capabilities_${"0".repeat(20)}`;
    const { t, owner, workspaceIds } = await deployment(1);
    const workspaceId = workspaceIds[0];
    await seedStorageBinding(t, {
      workspaceId,
      boundBy: owner,
      status: "connected",
      capabilities: PROBED_CAPABILITIES,
    });
    await t.run(async (ctx) =>
      ctx.db.insert("oauthGrants", {
        workspaceId,
        userId: owner,
        clientId: "mcp_client_alpha",
        scopes: ["context:read"],
        hashedRefreshToken: await hashToken(`${accessToken}-refresh`),
        hashedAccessToken: await hashToken(accessToken),
        accessTokenExpiresAt: Date.now() + 3_600_000,
        status: "active" as const,
        createdAt: Date.now(),
      }),
    );
    await gatewayPost(t, "/gateway/clients/register", {
      clientId: "mcp_client_alpha",
      clientName: "Example AI Client",
      redirectUris: ["https://client.example/callback"],
      hashedClientSecret: null,
      tokenEndpointAuthMethod: "none",
    });

    const response = await gatewayPost(t, "/gateway/binding", {
      accessToken,
      expectedWorkspaceId: null,
    });
    // A 200 is half the assertion: the validator throws *after* the handler
    // returns, so the route answers 500 and the gateway sees a control-plane
    // failure rather than a binding.
    expect(response.status).toBe(200);
    const body = JSON.parse(await response.text()) as {
      binding: { capabilities?: Record<string, boolean> } | null;
    };
    expect(body.binding?.capabilities).toEqual(PROBED_CAPABILITIES);
  });
});

/* -------------------------------------------------------------------------- */

const CONVEX_ROOT = join(__dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "_generated" || name === "node_modules" || name === "__tests__") return [];
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith(".ts") ? [path] : [];
  });
}

/** The source of each `runAfter(...)` / `runAt(...)` call, with nested parentheses kept. */
function scheduledCalls(source: string): string[] {
  const calls: string[] = [];
  for (const match of source.matchAll(/\b(?:runAfter|runAt)\s*\(/g)) {
    const start = (match.index ?? 0) + match[0].length - 1;
    let depth = 0;
    let end = source.length;
    for (let i = start; i < source.length; i += 1) {
      if (source[i] === "(") depth += 1;
      else if (source[i] === ")") {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    calls.push(source.slice(start, end));
  }
  return calls;
}

describe("the hourly capability scan is retired", () => {
  /**
   * Sabotage record (2026-12-31): putting the `re-probe unprobed storage
   * capabilities` cron back in `crons.ts` fails the first check; adding a
   * `runAfter`/`runAt` schedule of `sweepUnprobedCapabilities` (directly or
   * through an assigned alias) to any Convex module fails the second.
   */
  test("crons.ts no longer schedules the sweep", () => {
    const crons = readFileSync(join(CONVEX_ROOT, "crons.ts"), "utf8");
    expect(crons).not.toMatch(/internal\.functions\.storage\.sweepUnprobedCapabilities/);
    expect(crons).not.toMatch(/crons\.\w+\(\s*["'`]re-probe unprobed storage capabilities/);
  });

  test("nothing schedules the sweep automatically", () => {
    const schedulers = sourceFiles(CONVEX_ROOT)
      .filter((path) => {
        const source = readFileSync(path, "utf8");
        return (
          scheduledCalls(source).some((call) => call.includes("sweepUnprobedCapabilities")) ||
          /\b(?:const|let|var)\s+(?:\w+|\{[^}]*\})\s*=[^;\n]*sweepUnprobedCapabilities/.test(source) ||
          /\b(?:const|let|var)\s*\{[^}]*sweepUnprobedCapabilities/.test(source)
        );
      })
      .map((path) => relative(CONVEX_ROOT, path));
    expect(schedulers).toEqual([]);
  });
});
