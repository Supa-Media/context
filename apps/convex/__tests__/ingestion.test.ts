/**
 * Ingestion settings: authorization, validation, seeding, and the audit trail.
 *
 * The policy *rules* are proved in `ingestionPolicy.test.ts` against the pure
 * evaluator. This file is about the control plane around them: who may read,
 * who may write, what a hostile argument does, what the row looks like the
 * instant a workspace is created, and what the audit row does and does not say.
 *
 * Every value here is obviously fake. This repository is public.
 */

import { describe, expect, test } from "vitest";
import type { Id } from "../_generated/dataModel";
import { senderIsAllowed } from "../functions/lib/ingestion";
import { type TestConvex, createUser, createWorkspace, setupTest } from "./fixtures.helpers";

const OWNER_EMAIL = "owner@example.test";

async function scenario(): Promise<{
  t: TestConvex;
  ownerId: Id<"users">;
  workspaceId: Id<"workspaces">;
}> {
  const t = setupTest();
  const ownerId = await createUser(t, OWNER_EMAIL);
  const workspaceId = await createWorkspace(t, ownerId, "fixture-person-1");
  return { t, ownerId, workspaceId };
}

/** The stored policy, as the gateway's capture answer reads it. */
function get(t: TestConvex, workspaceId: Id<"workspaces">) {
  return t.run((ctx) =>
    ctx.db
      .query("ingestionSettings")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique(),
  );
}

/* -------------------------------------------------------------------------- */

describe("the seeded default", () => {
  test("a new workspace starts closed except for the owner's account email", async () => {
    const { t, ownerId, workspaceId } = await scenario();

    const settings = await get(t, workspaceId);

    expect(settings).toMatchObject({
      targetFolder: "inbox/",
      allowedSenders: [OWNER_EMAIL],
      allowedDomains: [],
      allowAnySender: false,
    });
  });

  test("the seeded policy accepts the owner and refuses everyone else", async () => {
    const { t, ownerId, workspaceId } = await scenario();
    const settings = await get(t, workspaceId);
    expect(settings).not.toBeNull();

    expect(senderIsAllowed(OWNER_EMAIL, settings!)).toBe(true);
    // The whole point of the default: an address that is merely *plausible*
    // gets nothing, and neither does anything on the owner's own domain.
    for (const from of [
      "attacker@evil.test",
      "someone-else@example.test",
      "owner@evil.example.test",
      "owner@notexample.test",
    ]) {
      expect(senderIsAllowed(from, settings!)).toBe(false);
    }
  });

  test("the seeded address is normalized, not stored as typed", async () => {
    const t = setupTest();
    const ownerId = await createUser(t, "Owner+Signup@Example.TEST");
    const workspaceId = await createWorkspace(t, ownerId, "fixture-person-1");

    const settings = await get(t, workspaceId);
    expect(settings?.allowedSenders).toEqual(["owner+signup@example.test"]);
  });

  test("an account with no usable email seeds an empty list, not an open one", async () => {
    const t = setupTest();
    const ownerId = await t.run((ctx) =>
      ctx.db.insert("users", { createdAt: Date.now() }),
    );
    const workspaceId = await createWorkspace(t, ownerId, "fixture-person-1");

    const settings = await get(t, workspaceId);
    expect(settings?.allowedSenders).toEqual([]);
    expect(settings?.allowAnySender).toBe(false);
    expect(senderIsAllowed("anyone@anywhere.test", settings!)).toBe(false);
  });

  test("seeding is part of the creation transaction, not a follow-up", async () => {
    // If the seed were scheduled or deferred, a workspace would be addressable
    // before it had a policy. Nothing is queued, and the row is already there.
    const { t, workspaceId } = await scenario();
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs).toEqual([]);

    const rows = await t.run((ctx) =>
      ctx.db
        .query("ingestionSettings")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .collect(),
    );
    expect(rows).toHaveLength(1);
  });

});

/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */

