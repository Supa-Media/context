import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { growthFunnelOf, waitlistGrowthFunnelOf, type GrowthFacts, type GrowthFloors } from "../functions/lib/adminFns/censusGrowth";
import { CENSUS_CEILING } from "../functions/lib/census";
import { activeOutsideGrants, isOutsideClient } from "../functions/lib/outsideGrants";
import { asUser, createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";

/**
 * "Connected an AI client" on the console's Growth page counts AI apps people connected, never Context's own grants
 * (`functions/lib/outsideGrants.ts`, SUPA-347), and a step whose read filled says so. Every person here is made up.
 */

const STAFF = "staff@context.invalid";
const NOW = Date.now();

async function grant(t: TestConvex, workspaceId: Id<"workspaces">, userId: Id<"users">, clientId: string, status: "active" | "revoked" = "active", copies = 1) {
  await t.run(async (ctx) => {
    for (let i = 0; i < copies; i += 1) {
      await ctx.db.insert("oauthGrants", {
        workspaceId,
        userId,
        clientId,
        scopes: ["context:read"],
        hashedRefreshToken: `hash-${clientId}-${String(userId)}-${status}-${i}`,
        status,
        lastUsedAt: NOW,
        createdAt: NOW,
      });
    }
  });
}

async function world() {
  const t = setupTest();
  const staff = await createUser(t, STAFF);
  const ada = await createUser(t, "ada@example.invalid");
  const adaSpace = await createWorkspace(t, ada, "ada", { kind: "personal" });
  const ben = await createUser(t, "ben@example.invalid");
  const benSpace = await createWorkspace(t, ben, "ben", { kind: "personal" });
  const as = asUser(t, staff);
  const census = async () => await as.query(api.functions.admin.censusReport, { days: 7 });
  const connected = async () => (await census()).growthFunnel.find((row) => row.step === "connected-a-client");
  return { t, as, ada, adaSpace, ben, benSpace, census, connected };
}

describe("who connected an AI client", () => {
  beforeEach(() => vi.stubEnv(ADMIN_EMAILS_ENV_VAR, STAFF));
  afterEach(() => vi.unstubAllEnvs());

  test("opening the app or texting Tex is not connecting an AI client", async () => {
    const w = await world();
    for (const clientId of ["context_console", "context_texts", "context_bot_runner_abc"]) await grant(w.t, w.adaSpace, w.ada, clientId);
    expect((await w.connected())?.count).toBe(0);
    await grant(w.t, w.benSpace, w.ben, "cid-claude", "revoked");
    expect((await w.connected())?.count).toBe(0);
    await grant(w.t, w.adaSpace, w.ada, "cid-claude");
    expect((await w.connected())?.count).toBe(1);
    // The old console's funnel reads the same fact.
    expect((await w.census()).funnel.find((row) => row.step === "connected-a-client")?.count).toBe(1);
  });

  test("a connection made after a full page of Context's own grants is still counted", async () => {
    const w = await world();
    await grant(w.t, w.adaSpace, w.ada, "context_console", "active", CENSUS_CEILING + 1);
    await grant(w.t, w.benSpace, w.ben, "cid-claude");
    expect(await w.connected()).toEqual({ step: "connected-a-client", count: 1, isFloor: false });
  });

  test("ids on both sides of the prefix are read, and only the prefix itself is Context's", async () => {
    const w = await world();
    const outside = ["Claude", "abc", "context", "context-app", "contextual", "zed"];
    for (const clientId of [...outside, "context_console", "context_"]) await grant(w.t, w.adaSpace, w.ada, clientId);
    const page = await w.t.run(async (ctx) => await activeOutsideGrants(ctx));
    expect(page.rows.map((row) => row.clientId).sort()).toEqual([...outside].sort());
    expect(outside.every(isOutsideClient)).toBe(true);
    expect(["context_console", "context_"].some(isOutsideClient)).toBe(false);
  });

  test("a side that fills makes the read a floor; one exactly full does not", async () => {
    const w = await world();
    await grant(w.t, w.adaSpace, w.ada, "abc", "active", 2);
    await grant(w.t, w.benSpace, w.ben, "zed", "active", 2);
    const floorAt = async (ceiling: number) => await w.t.run(async (ctx) => (await activeOutsideGrants(ctx, ceiling)).isFloor);
    expect(await floorAt(2)).toBe(false);
    expect(await floorAt(1)).toBe(true);
    await grant(w.t, w.benSpace, w.ben, "zed-2");
    expect(await floorAt(2)).toBe(true);
  });

  test("a census whose texting read filled marks that step and no other", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      for (let i = 0; i <= CENSUS_CEILING; i += 1) await ctx.db.insert("phoneLinks", { userId: w.ada, phone: `+1212555${String(i).padStart(4, "0")}`, linkedAt: NOW });
    });
    const census = await w.census();
    expect(census.growthFunnel.filter((row) => row.isFloor).map((row) => row.step)).toEqual(["texted-tex"]);
    expect(census.waitlist.growthFunnel.filter((row) => row.isFloor).map((row) => row.step)).toEqual(["texted-tex"]);
  });

  test("the people list says which clients are Context's own, for Growth's \"No AI client\"", async () => {
    const w = await world();
    await grant(w.t, w.adaSpace, w.ada, "context_console");
    await grant(w.t, w.adaSpace, w.ada, "cid-claude");
    const usage = await w.as.query(api.functions.consolePeople.peopleUsage, {});
    const clients = usage.clients.find((row) => row.userId === w.ada)?.clients ?? [];
    expect(clients.map((c) => [c.name, c.own]).sort()).toEqual([["cid-claude", false], ["context_console", true]]);
  });
});

describe("which steps are floors", () => {
  const facts: GrowthFacts[] = [];
  const none: GrowthFloors = { accounts: false, texting: false, clients: false, shared: false, letIn: false };
  const everyone = (f: Partial<GrowthFloors>) => growthFunnelOf(facts, { ...none, ...f }).filter((r) => r.isFloor).map((r) => r.step);
  const waitlist = (f: Partial<GrowthFloors>) => waitlistGrowthFunnelOf(0, facts, { ...none, ...f }).filter((r) => r.isFloor).map((r) => r.step);

  test("each read marks its own step; the accounts read marks them all", () => {
    expect(everyone({})).toEqual([]);
    expect(everyone({ clients: true })).toEqual(["connected-a-client"]);
    expect(everyone({ shared: true })).toEqual(["in-a-shared-workspace"]);
    expect(everyone({ accounts: true })).toEqual(["signed-up", "texted-tex", "connected-a-client", "in-a-shared-workspace"]);
    expect(waitlist({ accounts: true })).toEqual(["signed-up", "texted-tex", "connected-a-client"]);
    expect(waitlist({ letIn: true })).toEqual(["let-in", "signed-up", "texted-tex", "connected-a-client"]);
  });
});
