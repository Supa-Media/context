/**
 * A bot's run on Cloudflare (`functions/botRunGrants.ts`, SUPA-208): the gateway asks, behind its own secret, for a
 * short-lived grant bound to one bot of one person in one workspace, and ends it when the run reports. Every value
 * here is fake.
 *
 * ## Sabotage record
 *
 * Sharing one client id across a person's bots (dropping the bot from `botRunnerClientId`) failed "two bots of one
 * person". Letting a plain member through `runSeat` failed "a plain member ... is refused".
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { hashToken } from "../functions/lib/crypto";
import { addMember, createUser, createWorkspace, gatewayPost, setupTest, type TestConvex } from "./fixtures.helpers";

const HOUR = 60 * 60 * 1000;

async function json(response: Response): Promise<Record<string, any>> {
  return JSON.parse(await response.text()) as Record<string, any>;
}

/** Nora owns `@nora` and the shared `supa`; Ana edits there, Kim is a plain member, Out is in neither. */
async function world() {
  const t = setupTest();
  const nora = await createUser(t, "nora@example.invalid");
  const ana = await createUser(t, "ana@example.invalid");
  const kim = await createUser(t, "kim@example.invalid");
  const out = await createUser(t, "out@example.invalid");
  await createWorkspace(t, nora, "nora", { kind: "personal" });
  await createWorkspace(t, ana, "ana", { kind: "personal" });
  await createWorkspace(t, kim, "kim", { kind: "personal" });
  await createWorkspace(t, out, "out", { kind: "personal" });
  const supa = await createWorkspace(t, nora, "supa", { kind: "shared" });
  await addMember(t, supa, ana, "editor");
  await addMember(t, supa, kim, "member");
  return { t, nora, ana, kim, out, supa };
}

async function mint(t: TestConvex, body: Record<string, unknown>, secret?: string) {
  return await gatewayPost(t, "/gateway/bots/run-grant", body, secret === undefined ? {} : { secret });
}

async function sessionFor(t: TestConvex, accessToken: string) {
  return await t.query(internal.functions.controlPlane.resolveGrantByAccessToken, { hashedAccessToken: await hashToken(accessToken) });
}

describe("a bot's run grant", () => {
  test("an owner's bot gets a grant that resolves to a live session for that workspace and person", async () => {
    const { t, nora, supa } = await world();
    const before = Date.now();
    const body = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance Bot" }));
    expect(body.grant.accessToken).toMatch(/^cat_[0-9a-f]{64}$/);
    expect(body.grant.expiresAt).toBeGreaterThanOrEqual(before + HOUR);
    expect(body.grant.expiresAt).toBeLessThanOrEqual(Date.now() + HOUR);
    const session = await sessionFor(t, body.grant.accessToken);
    expect(session).toMatchObject({
      grantId: body.grant.grantId,
      clientId: "context_bot_runner_finance",
      clientName: "Finance Bot on Cloudflare",
      actorUserId: nora,
      workspaceId: supa,
      role: "owner",
      scopes: ["context:read", "context:write"],
    });
    // Only the hash is stored.
    const rows = await t.run((ctx) => ctx.db.query("oauthGrants").collect());
    expect(JSON.stringify(rows)).not.toContain(body.grant.accessToken);
  });

  test("an editor's bot gets one too, named without the @", async () => {
    const { t, ana, supa } = await world();
    const body = await json(await mint(t, { workspaceId: supa, owner: "ana", bot: "ops-2", botName: "Ops" }));
    expect(await sessionFor(t, body.grant.accessToken)).toMatchObject({ actorUserId: ana, workspaceId: supa, role: "editor" });
  });

  test("a plain member, a non-member and an unknown handle are refused with the same null", async () => {
    const { t, supa } = await world();
    for (const owner of ["@kim", "@out", "@nobody-here", "out@example.invalid"]) {
      const response = await mint(t, { workspaceId: supa, owner, bot: "finance", botName: "Finance" });
      // An address is not a handle: malformed, not a null.
      if (owner.includes("@example")) {
        expect(response.status).toBe(400);
        continue;
      }
      expect(response.status).toBe(200);
      expect(await json(response)).toEqual({ grant: null });
    }
    // An unknown or malformed workspace id.
    expect(await json(await mint(t, { workspaceId: "not-a-workspace", owner: "@nora", bot: "finance", botName: "Finance" }))).toEqual({ grant: null });
    expect(await t.run((ctx) => ctx.db.query("oauthGrants").collect())).toEqual([]);
  });

  test("a bad bot name or display name is a 400 and mints nothing", async () => {
    const { t, supa } = await world();
    const ok = { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" };
    for (const change of [
      { bot: "Finance" },
      { bot: "-finance" },
      { bot: "a".repeat(41) },
      { bot: "fin/ance" },
      { bot: 7 },
      { botName: "x".repeat(65) },
      { botName: "   " },
      { botName: "Fin\nance" },
      { owner: "" },
    ]) {
      expect((await mint(t, { ...ok, ...change })).status).toBe(400);
    }
    expect(await t.run((ctx) => ctx.db.query("oauthGrants").collect())).toEqual([]);
  });

  test("a wrong or missing gateway secret is a 401 and mints nothing", async () => {
    const { t, supa } = await world();
    const body = { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" };
    expect((await mint(t, body, "wrong-secret-0000000000")).status).toBe(401);
    expect((await gatewayPost(t, "/gateway/bots/run-grant", body, { secret: null })).status).toBe(401);
    expect((await gatewayPost(t, "/gateway/bots/run-end", { workspaceId: supa, owner: "@nora", bot: "finance" }, { secret: "wrong-secret-0000000000" })).status).toBe(401);
    expect(await t.run((ctx) => ctx.db.query("oauthGrants").collect())).toEqual([]);
  });

  test("two bots of one person hold two grants, and minting the second leaves the first live", async () => {
    const { t, supa } = await world();
    const first = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" }));
    const second = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "ops", botName: "Ops" }));
    expect(second.grant.grantId).not.toBe(first.grant.grantId);
    expect(await sessionFor(t, first.grant.accessToken)).toMatchObject({ grantId: first.grant.grantId, clientId: "context_bot_runner_finance" });
    expect(await sessionFor(t, second.grant.accessToken)).toMatchObject({ grantId: second.grant.grantId, clientId: "context_bot_runner_ops" });
    // The same bot's next run replaces its own token on the same row.
    const again = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" }));
    expect(again.grant.grantId).toBe(first.grant.grantId);
    expect(await sessionFor(t, first.grant.accessToken)).toBeNull();
    expect(await sessionFor(t, again.grant.accessToken)).toMatchObject({ grantId: first.grant.grantId });
    expect(await sessionFor(t, second.grant.accessToken)).not.toBeNull();
  });

  test("run-end expires that bot's grant now and no other", async () => {
    const { t, supa } = await world();
    const finance = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "finance", botName: "Finance" }));
    const ops = await json(await mint(t, { workspaceId: supa, owner: "@nora", bot: "ops", botName: "Ops" }));
    const end = (bot: string, owner = "@nora", workspaceId: string = supa) => gatewayPost(t, "/gateway/bots/run-end", { workspaceId, owner, bot });
    expect(await json(await end("finance"))).toEqual({ status: "ended" });
    expect(await sessionFor(t, finance.grant.accessToken)).toBeNull();
    expect(await sessionFor(t, ops.grant.accessToken)).not.toBeNull();
    expect(await json(await end("finance"))).toEqual({ status: "none" });
    expect(await json(await end("finance", "@nobody-here"))).toEqual({ status: "unknown" });
    expect(await json(await end("finance", "@nora", "not-a-workspace"))).toEqual({ status: "unknown" });
    expect((await end("Bad Bot")).status).toBe(400);
  });

  test("a person removed from the workspace loses the run's grant at once", async () => {
    const { t, ana, supa } = await world();
    const body = await json(await mint(t, { workspaceId: supa, owner: "@ana", bot: "ops", botName: "Ops" }));
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace_user", (q) => q.eq("workspaceId", supa).eq("userId", ana))
        .unique();
      await ctx.db.delete(row!._id);
    });
    expect(await sessionFor(t, body.grant.accessToken)).toBeNull();
  });
});
